// Marken (Absender, Aussehen, Texte) und Postfächer, über die sie senden.
// Eine Marke sendet über ein eigenes Postfach (mailboxId) oder über den Zugang, der direkt in ihr steht.
// Absender und Server des Postfachs stehen als Kopie in der Marke, das Passwort nur einmal beim Postfach.
import type { Transport } from 'nodemailer';
import { errorInfo, fail, json, now, uuid } from '../app/common.ts';
import { blockIfLiveCopy } from '../store/live-copy.ts';
import { settingsStore, type Vault } from '../store/secrets.ts';
import { sha, type Row, type Store } from '../store/storage.ts';
import { designs, type Brand } from './format.ts';
import { shrinkLogo } from './logo.ts';
import { ARCHIVE_BCC } from './mail.ts';
import { emailTemplates, validateEmailTemplates, type Templates } from './workflow.ts';

interface Mailbox { id: string; from: string; smtp: { host: string; port: number; user: string } }
export interface Profile extends Brand, Mailbox { products: Row[]; emailTemplates: Templates; mailboxId?: string }

export function header(value: unknown, max = 250) {
  if (typeof value !== 'string' || value.length > max || /[\r\n\0]/.test(value)) fail('Bitte die einzeiligen Textfelder prüfen.');
  return value.trim();
}
export function email(value: unknown, optional = false) {
  const address = header(value || '');
  if (optional && !address) return '';
  if (!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,63}$/.test(address))
    fail('Bitte eine gültige E-Mail-Adresse angeben.');
  return address;
}
const isId = (id: string) => /^[a-zA-Z0-9-]{1,80}$/.test(id), isColor = (color: string) => /^#[a-fA-F0-9]{6}$/.test(color);

/** Prüft das Logo und verkleinert große PNG: Es steht in jedem Entwurf und jedem Protokolleintrag. */
export function validateLogo(logo: unknown = '') {
  if (!logo) return '';
  if (typeof logo !== 'string' || logo.length > 700000 || !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(logo))
    fail('Logo: bitte PNG oder JPG bis 500 KB verwenden.');
  const bytes = Buffer.from(logo.split(',')[1]!, 'base64');
  const start = logo.startsWith('data:image/png;') ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255];
  if (bytes.length > 500000 || !start.every((byte, i) => bytes[i] === byte)) fail('Ungültiges Logo.');
  return shrinkLogo(logo);
}
function validateProducts(products: Row[] = []) {
  if (!Array.isArray(products) || products.length > 50) fail('Bitte höchstens 50 Leistungsvorlagen hinterlegen.');
  const ids = new Set<string>();
  return products.map(input => {
    if (!input || typeof input !== 'object') fail('Ungültige Leistungsvorlage.');
    const product = {
      id: input.id || uuid(), name: header(input.name || '', 100), description: input.description || '', unit: header(input.unit || 'Paket', 30),
      price: input.price,
    };
    const { id, name, price } = product;
    if (typeof product.description === 'string' && !product.description.toLowerCase().includes(name.toLowerCase()))
      product.description = name + ' · ' + product.description;
    const { description } = product;
    if (!isId(id) || ids.has(id) || !name || typeof description !== 'string' || !description.trim() || description.length > 300
      || !Number.isSafeInteger(price) || price < 0 || price > 999999900) fail('Bitte Paketname, Beschreibung und gültigen Europreis prüfen.');
    ids.add(id);
    return product;
  });
}
function validateSmtp(input: Row | undefined, from: string) {
  const smtp = { host: header(input?.host || ''), port: Number(input?.port || 587), user: header(input?.user || from) };
  if ((smtp.host && !/^[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?$/.test(smtp.host)) || ![465, 587].includes(smtp.port) || !smtp.user)
    fail('SMTP: bitte Server, Login und Port 465 oder 587 angeben.');
  return smtp;
}
function validateMailbox(input: Row): Mailbox {
  const id = input.id || uuid(), from = email(input.from);
  if (!isId(id)) fail('Ungültiges Postfach.');
  const smtp = validateSmtp(input.smtp, from);
  if (!smtp.host) fail('Bitte den SMTP-Server angeben.');
  return { id, from, smtp };
}
export function validateProfile(input: Row): Profile {
  const profile = {
    id: input.id || uuid(), name: header(input.name || ''), from: email(input.from), replyTo: email(input.replyTo, true),
    phone: header(input.phone || '', 40), color: input.color || '#315f54', logoBackground: input.logoBackground || '#ffffff',
    invoiceDesign: input.invoiceDesign || 'classic', invoiceIntro: input.invoiceIntro || '', invoiceClosing: input.invoiceClosing || '',
    products: validateProducts(input.products), logo: validateLogo(input.logo),
    text: input.text || 'Hallo,\n\nanbei erhältst du deine Rechnung. Vielen Dank für deinen Auftrag!\n\nViele Grüße',
  };
  const { text, invoiceIntro, invoiceClosing } = profile, within = (value: unknown, max: number) => typeof value === 'string' && value.length <= max;
  if (!isId(profile.id) || !profile.name || !isColor(profile.color) || !isColor(profile.logoBackground) || !within(text, 5000)
    || !designs.includes(profile.invoiceDesign) || !within(invoiceIntro, 1500) || !within(invoiceClosing, 1500))
    fail('Bitte Markenname, Farbe und Nachricht prüfen.');
  let templates!: Templates;
  try { templates = validateEmailTemplates(input.emailTemplates, profile); }
  catch (e) { fail(errorInfo(e).message!); }
  return { ...profile, emailTemplates: templates, smtp: validateSmtp(input.smtp, profile.from) };
}

/** Sagt verständlich, woran die Anmeldung am Mailserver gescheitert ist. Ohne Einzelheiten des Servers. */
export function smtpProblem(e: unknown) {
  const { code = '', message = '', errno } = (e ?? {}) as { code?: string; message?: string; errno?: string }, missing = /ENOTFOUND|EAI_AGAIN/;
  let hint = 'Bitte Server, Login und Passwort prüfen.';
  if (code === 'EAUTH') hint = 'Der Mailserver hat Login oder Passwort abgelehnt.';
  else if (code === 'EDNS' || missing.test([errno, code, message].join(' ')))
    hint = 'Diesen SMTP-Server gibt es nicht oder er ist nicht erreichbar. Bitte die Schreibweise prüfen.';
  else if (['ETIMEDOUT', 'ECONNECTION', 'ESOCKET', 'ECONNREFUSED', 'ETLS'].includes(code))
    hint = 'Es kam keine sichere Verbindung zum Server zustande. Bitte Server und Port prüfen.';
  return 'SMTP-Anmeldung fehlgeschlagen. ' + hint;
}

export interface Environment { id?: string; testing: boolean }
interface Options { store: Store; environment: Environment; vault: Vault; transportFactory(options: object): Transport }
export function createProfiles({ store, environment, vault, transportFactory }: Options) {
  const settings = settingsStore(store), prefix = 'delivery/profile/', boxes = 'delivery/mailbox/';
  type Access = Mailbox & { mailboxId?: string };
  const get = (id: unknown): Profile | null => settings.get(prefix + id), getMailbox = (id: unknown): Mailbox | null => settings.get(boxes + id);
  const all = (): (Profile & { key?: string })[] => settings.list(prefix), sameText = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const asSender = (box: Mailbox): Access => ({ ...box, mailboxId: box.id });
  const accessId = (p: Access) => p.mailboxId ? 'mailbox-' + p.mailboxId : p.id, checkKey = (p: Access) => 'delivery/profile-check/' + accessId(p);
  // Passwort und Prüfergebnis gelten nur für genau diesen Absender und Server.
  const contextOf = ({ from, smtp }: Access) => sha(JSON.stringify([from, smtp.host, smtp.port, smtp.user]));
  const savePassword = (p: Access, password: unknown) => vault.set(accessId(p), JSON.stringify({ password, context: contextOf(p) }));
  async function secret(p: Access): Promise<string | null> {
    const raw = await vault.get(accessId(p));
    if (!raw) return null;
    try {
      const saved = JSON.parse(raw);
      return saved.context === contextOf(p) ? saved.password : null;
    } catch { return null; }
  }
  async function accessState(p: Access) {
    const check = settings.get(checkKey(p));
    return { passwordConfigured: !!await secret(p), smtpStatus: check?.context === contextOf(p) ? check : null };
  }
  function save({ key, ...profile }: Profile & { key?: string }) {
    settings.set(prefix + profile.id, profile);
    settings.audit('brand_profile', profile.id, 'save', profile);
  }

  async function transport(p: Access) {
    blockIfLiveCopy(store, environment, 'Der Mailversand');
    const { host, port, user } = p.smtp;
    if (!host) fail('Bitte den SMTP-Server dieses Profils ergänzen.');
    const pass = await secret(p);
    if (!pass) fail('Bitte das SMTP-Passwort dieses Profils in Klarbuch speichern.');
    return transportFactory({
      host, port, secure: port === 465, requireTLS: true, tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true }, auth: { user, pass },
      connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000, dnsTimeout: 10000,
      disableFileAccess: true, disableUrlAccess: true, logger: false, debug: false,
    });
  }
  async function verify(p: Access) {
    const connection = await transport(p), context = contextOf(p), at = now();
    try {
      await connection.verify();
      settings.set(checkKey(p), { state: 'verified', context, at });
      return json({ ok: true, message: 'SMTP-Anmeldung erfolgreich. Es wurde keine E-Mail versendet.' });
    } catch (e) {
      const error = smtpProblem(e);
      settings.set(checkKey(p), { state: 'failed', context, at, error });
      return fail(error, 502);
    } finally { connection.close?.(); }
  }

  const profiles = () => Promise.all(all().map(async ({ key, ...profile }) =>
    ({ ...profile, emailTemplates: emailTemplates(profile), ...await accessState(profile) })));
  const mailboxes = () => Promise.all(settings.list(boxes).map(async ({ key, ...box }) => ({
    ...box as Mailbox, ...await accessState(asSender(box)), brands: all().filter(p => p.mailboxId === box.id).map(({ id, name }) => ({ id, name })),
  })));

  /** Setzt Absenderdaten und Marke in eine Rechnung ein, so wie sie gerade in den Einstellungen stehen. */
  function applyBrand({ brandSnapshot, ...data }: Row) {
    if (!data.profileId) return data;
    const p = get(data.profileId) ?? fail('Bitte ein bestehendes Markenprofil wählen.'), sender = settings.get('sender') || {};
    const { id, name, from, replyTo, phone, color, logo, text } = p;
    return {
      ...data, ...Object.fromEntries(['sender', 'address', 'taxId', 'iban'].map(key => [key, sender[key] || ''])), email: from,
      brandSnapshot: {
        id, name, from, replyTo, ...(phone && { phone }), color, logoBackground: p.logoBackground || color, logo, text,
        invoiceDesign: p.invoiceDesign || 'classic', invoiceIntro: p.invoiceIntro || '', invoiceClosing: p.invoiceClosing || '',
      },
    };
  }

  async function saveMailbox(input: Row) {
    const isNew = !input.id;
    if (!isNew && !getMailbox(input.id)) fail('Dieses Postfach gibt es nicht mehr.', 404);
    const box = validateMailbox(input);
    if (settings.list(boxes).some(other => other.id !== box.id && sameText(other.from, box.from))) fail('Für diese Adresse gibt es schon ein Postfach.', 409);
    if (input.password) await savePassword(asSender(box), input.password);
    settings.set(boxes + box.id, box);
    settings.audit('mailbox', box.id, 'save', box);
    // Marken mit diesem Postfach ziehen mit. Ein neues Postfach übernimmt Marken derselben Adresse, die noch keinen Server haben.
    for (const profile of all())
      if (profile.mailboxId === box.id || (isNew && !profile.mailboxId && !profile.smtp?.host && sameText(profile.from, box.from)))
        save({ ...profile, mailboxId: box.id, from: box.from, smtp: box.smtp });
    return json({ mailbox: (await mailboxes()).find(other => other.id === box.id) });
  }
  async function deleteMailbox(box: Mailbox) {
    const used = all().filter(p => p.mailboxId === box.id).map(p => p.name), sender = asSender(box);
    if (used.length)
      fail(`Darüber ${used.length > 1 ? 'senden' : 'sendet'} noch ${used.join(', ')}. Bitte dort zuerst ein anderes Postfach wählen.`, 409);
    await vault.remove(accessId(sender));
    settings.remove(checkKey(sender));
    settings.remove(boxes + box.id);
    settings.audit('mailbox', box.id, 'delete', box);
    return json({ ok: true });
  }
  async function saveProfile(input: Row) {
    const reuse = input.reusePasswordFromProfileId;
    if (reuse !== undefined) {
      if (!environment.testing) fail('Nur in der Testumgebung verfügbar: Passwortübernahme.', 403);
      if (input.password) fail('Bitte entweder ein Passwort eingeben oder ein bestehendes Postfach als Quelle wählen.');
      input.id ||= all().find(p => sameText(p.from, String(input.from).trim()))?.id;
    }
    // Ohne Angabe bleibt das gewählte Postfach. Leer heißt: eigener Zugang dieser Marke.
    if (input.mailboxId === undefined && typeof input.id === 'string') input.mailboxId = get(input.id)?.mailboxId;
    const box = input.mailboxId ? getMailbox(input.mailboxId) ?? fail('Dieses Postfach gibt es nicht mehr.', 409) : null;
    if (box && (input.password || reuse !== undefined))
      fail(`Diese Marke sendet über das Postfach ${box.from}. Server und Passwort bitte unter Einstellungen → Postfächer ändern.`, 409);
    const profile = validateProfile({ ...input, ...(box && { from: box.from, smtp: box.smtp }) });
    if (box) profile.mailboxId = box.id;
    let { password } = input;
    if (reuse !== undefined) {
      if (typeof reuse !== 'string') fail('Ungültiges Quellprofil.');
      const source = get(reuse), { host, port } = profile.smtp;
      if (!source?.smtp.host || !sameText(source.smtp.host, host) || source.smtp.port !== port)
        fail('Das Quellprofil muss denselben SMTP-Server und Port verwenden.');
      password = await secret(source) ?? fail('Das Quellprofil hat kein erreichbares SMTP-Passwort.');
    }
    if (password && !profile.smtp.host) fail('Bitte vor dem Speichern des Passworts den SMTP-Server ergänzen.');
    if (password) await savePassword(profile, password);
    save(profile);
    return json({ profile, passwordConfigured: !!await secret(profile) });
  }

  async function route(request: Request) {
    const url = new URL(request.url), { method } = request, match = url.pathname.match(/^\/api\/local\/(mailboxes|invoice-profiles)(?:\/(.*))?$/);
    if (!match) return null;
    const mailbox = match[1] === 'mailboxes', [id, action, ...rest] = (match[2] ?? '').split('/').map(decodeURIComponent);
    if (!mailbox && url.pathname !== '/api/local/invoice-profiles' && (!id || action !== 'verify' || rest.length)) return null;
    if (method !== 'GET' && request.headers.get('Origin') !== url.origin) fail('Die Anfrage wurde nicht akzeptiert.', 403);
    if (match[2] === undefined && method === 'GET')
      return json(mailbox ? { mailboxes: await mailboxes() }
        : { profiles: await profiles(), archiveBcc: ARCHIVE_BCC, sender: settings.get('sender') || {} });
    if (match[2] === undefined && method === 'POST') return mailbox ? saveMailbox(await request.json()) : saveProfile(await request.json());
    if (!mailbox) {
      if (action !== 'verify' || method !== 'POST') fail('Unbekannte Versandfunktion.', 404);
      return verify(get(id) ?? fail('Profil nicht gefunden.', 404));
    }
    const box = !rest.length && (!action || action === 'verify') ? getMailbox(id) : null;
    if (!box) fail('Dieses Postfach gibt es nicht mehr.', 404);
    if (action === 'verify' && method === 'POST') return verify(asSender(box));
    if (!action && method === 'DELETE') return deleteMailbox(box);
    return fail('Unbekannte Postfachfunktion.', 404);
  }
  return { get, secret, profiles, transport, applyBrand, route };
}
