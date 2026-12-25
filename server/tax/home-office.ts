// Homeoffice-Tage zum Durchgehen: Vorschläge aus dem, was in Klarbuch und auf der Website passiert ist, und aus eingelesenen Listen.
// Eingetragen wird ein Tag erst, wenn er bestätigt ist. Gezählt wird dann in der Steuerplanung (homeOfficeDates).
import { fail, json, now, today, validDate } from '../app/common.ts';
import { worklogs, type Device, type WorkKind } from '../app/worklog.ts';
import type { CrmEvent, Place } from '../crm/crm.ts';
import { settingsStore } from '../store/secrets.ts';
import type { Store } from '../store/storage.ts';
import { checkTaxYear } from './income-tax.ts';
import { HOME_OFFICE_MAX_DAYS, type HomeDay, type HomeDayReason, type HomeDayState } from './model.ts';

const PATH = '/api/local/home-office', dayKey = 'home-office/day/', listKey = 'home-office/list/';
const workNames: Record<Exclude<WorkKind, 'send'>, string> = {
  invoices: 'Rechnungen bearbeitet',
  entries: 'Buchungen bearbeitet',
  receipts: 'Belege einsortiert',
  bank: 'Bankumsätze zugeordnet',
  crm: 'Kunden im CRM bearbeitet',
};

/** Liest „2026-10-03; Fotos bearbeitet“ je Zeile, auch 03.10.2026, Aufzählungen und Tabellenzeilen. skipped: Zeilen ohne gültigen Tag. */
export function parseDayList(text: string, until: string) {
  const days: { day: string; text: string }[] = [], skipped: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || /^[\s|:-]+$/.test(line)) continue;
    const plain = line.replace(/\*\*|`/g, '');
    const found = plain.match(/^[\s|>*•–-]*(?:\d+[.)]\s+)?(?:(?:Mo|Di|Mi|Do|Fr|Sa|So)[a-zäöü]*\.?,?\s+)?(?:(\d{4})-(\d{2})-(\d{2})|(\d{1,2})\.(\d{1,2})\.(\d{4}))(?!\d)(.*)$/i);
    const day = found && (found[1] ? found.slice(1, 4) : [found[6]!, found[5]!.padStart(2, '0'), found[4]!.padStart(2, '0')]).join('-');
    if (!day || !validDate(day) || day > until || day < '2026') {
      skipped.push(line.trim().slice(0, 120));
      continue;
    }
    const what = found[7]!.replace(/^[\s|;:,–-]+|[\s|;]+$/g, '').replace(/\s*\|\s*/g, ' · ').slice(0, 300);
    days.push({ day, text: what || 'Laut Liste gearbeitet' });
  }
  return { days, skipped };
}

interface Options {
  store: Store;
  origin: string;
  crm: { snapshot(): Promise<{ projects: { id: string; name: string }[]; events: CrmEvent[]; shootings: { projectId: string; day: string; contract: boolean }[] }> };
  incomeTax: { homeDays(year: number): { dates: string[]; count: number }; setHomeDay(day: string, on: boolean): Promise<void> };
}
export function createHomeOffice({ store, origin, crm, incomeTax }: Options) {
  const settings = settingsStore(store);

  async function overview(year: number): Promise<HomeDay[]> {
    const { projects, events, shootings } = await crm.snapshot(), names = new Map(projects.map(p => [p.id, p.name]));
    const days = new Map<string, (HomeDayReason & { hint: HomeDay['hint'] })[]>(), until = today();
    const add = (day: string, text: string, hint: HomeDay['hint'], device: Device | null = null, place: Place | null = null) => {
      if (day > until || !day.startsWith(year + '-')) return;
      const list = days.get(day) ?? [];
      days.set(day, list);
      if (!list.some(r => r.text === text && r.device === device && r.place === place)) list.push({ text, device, place, hint });
    };
    const berlin = (at: string) => today(new Date(at)), withName = (text: string, id?: string | null) => [text, names.get(id ?? '')].filter(Boolean).join(': ');
    // Nach jedem Shooting folgt zu Hause das Backup.
    for (const { projectId, day, contract } of shootings) add(day, withName(contract ? 'Shooting mit Backup danach' : 'Leistungstag laut Rechnung', projectId), 'suggest');
    for (const event of events) {
      if (event.auto || event.type === 'inquiry' || (event.type === 'mail' && event.state !== 'sent')) continue;
      // Am Tag des Rechnungsversands wurden meistens auch die Fotos fertig, und zwar am Rechner.
      // Galerien, Export und Hochladen gehen nur am Rechner zu Hause. Beim Freigeben zählt die Antwort, wo man war;
      // ohne Antwort bleibt der Tag eine offene Frage.
      const mail = event.type === 'mail', { device, place = null } = event;
      const hint = mail || place === 'home' || /^(?:gallery|photos)_/.test(event.type) ? 'suggest' : place === 'away' ? 'none' : event.type === 'approved' || device === 'phone' ? 'ask' : 'suggest';
      add(berlin(event.date), withName(mail ? 'Verschickt: ' + event.text : event.text, event.projectId), hint, device, place);
    }
    for (const [day, log] of worklogs(store)) for (const device of ['pc', 'phone'] as const)
      for (const kind of Object.keys(log[device] ?? {}) as WorkKind[]) if (kind !== 'send') add(day, workNames[kind], device === 'pc' ? 'suggest' : 'none', device);
    for (const { key, texts } of settings.list(listKey + year)) for (const text of texts) add(key.slice(listKey.length), text, 'suggest');

    const chosen = new Map(settings.list(dayKey + year).map(({ key, ...record }) => [key.slice(dayKey.length), record])), entered = new Set(incomeTax.homeDays(year).dates);
    return [...new Set([...days.keys(), ...entered, ...chosen.keys()])].sort().map((day): HomeDay => {
      const found = days.get(day) ?? [], record = chosen.get(day);
      const reasons: HomeDayReason[] = found.length ? found.map(({ hint: _, ...reason }) => reason) : record?.reasons ?? [];
      return {
        day, reasons, state: entered.has(day) ? 'yes' : record?.state === 'no' ? 'no' : 'open',
        hint: (['suggest', 'ask'] as const).find(hint => found.some(r => r.hint === hint)) ?? (found.length ? 'none' : 'suggest'),
      };
    }).filter(({ state, reasons }) => state !== 'open' || reasons.length);
  }

  async function decide(day: unknown, state: unknown) {
    if (!validDate(day) || day > today() || !['yes', 'no', 'open'].includes(state as string)) fail('Bitte einen Tag bis heute auswählen.');
    const year = Number(day.slice(0, 4));
    checkTaxYear(year);
    // Die Tätigkeiten von diesem Tag bleiben als Nachweis dabei, auch wenn sich später etwas am Kunden ändert.
    const reasons = (await overview(year)).find(item => item.day === day)?.reasons ?? [], record = { state: state as HomeDayState, reasons, at: now() };
    settings.set(dayKey + day, record);
    settings.audit('settings', dayKey + day, 'home_office_day', record);
    await incomeTax.setHomeDay(day, state === 'yes');
  }

  function importList(text: unknown) {
    if (typeof text !== 'string' || !text.trim() || text.length > 100000) fail('Bitte eine Liste mit höchstens 100.000 Zeichen einfügen.');
    const { days, skipped } = parseDayList(text, today());
    for (const [day, rows] of Map.groupBy(days, row => row.day)) {
      const old: string[] = settings.get(listKey + day)?.texts ?? [];
      const texts = [...new Set([...old, ...rows.map(row => row.text)])].slice(0, 30);
      if (texts.length > old.length) settings.set(listKey + day, { texts });
    }
    return { days: new Set(days.map(row => row.day)).size, skipped };
  }

  async function route(request: Request) {
    const url = new URL(request.url), sub = url.pathname.slice(PATH.length);
    if (!url.pathname.startsWith(PATH) || !['', '/day', '/list'].includes(sub)) return null;
    if (request.method === 'GET' && !sub) {
      const year = Number(url.searchParams.get('year') || today().slice(0, 4));
      checkTaxYear(year);
      return json({ year, max: HOME_OFFICE_MAX_DAYS, counted: incomeTax.homeDays(year).count, days: await overview(year) });
    }
    if (request.method !== 'POST' || !sub) fail('Methode nicht erlaubt.', 405);
    if (request.headers.get('Origin') !== origin) fail('Die Anfrage wurde nicht akzeptiert.', 403);
    const input = await request.json() as { day?: unknown; state?: unknown; text?: unknown };
    if (sub === '/list') return json(importList(input.text));
    await decide(input.day, input.state);
    return json({ ok: true });
  }
  return { route };
}
