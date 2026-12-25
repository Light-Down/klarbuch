// Website mit unterschriebenen Verträgen, nur im Speicher: für die Tests rund um Vertragsabgleich, Anzahlung und Kundenakte.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sha } from '../../server/store/storage.ts';
import { memoryVault } from './klarbuch.mjs';

export const pdf = Buffer.from('%PDF-1.7\nfake isolated contract\n%%EOF');
const address = 'inhaber@matchmaker-frankfurt.de', token = 'fixture-token';

/** Vertrag wie von der Website: Paket über 349 €, values ändert einzelne Felder. */
export const contract = (id, { package: offer, ...values } = {}) => ({
  id: id.repeat(32), reference: 'MM-20261209-' + id.repeat(8).toUpperCase() + '-V1', acceptedAt: 1796800000, pdfHash: sha(pdf), withdrawn: false, sandbox: false,
  customer: { name: 'Kunde ' + id, street: 'Testweg 1', postal_code: '60311', city: 'Frankfurt', country: 'Deutschland', email: id + '@example.invalid' },
  package: { name: 'Match-Magnet', services: '90 Min. Foto-Walk', price_cents: 34900, appointment_date: '2026-12-30', deposit_required: true, ...offer },
  ...values,
});

/** contracts, leads, activities, offline, badHash und sourceId lassen sich im Test jederzeit ändern, config ebenso. elsewhere beantwortet alle anderen Adressen. */
export function website({ config, elsewhere } = {}) {
  const site = {
    contracts: [], leads: [], activities: [], offline: false, badHash: false, sourceId: 'fixture-source', requests: 0,
    config: { url: 'https://matchmaker-frankfurt.de/klarbuch-contract-sync.php', sourceId: 'fixture-source', ...config },
    async fetch(url, options = {}) {
      const { hostname, pathname, searchParams: query } = new URL(url);
      if (hostname !== 'matchmaker-frankfurt.de' || pathname !== '/klarbuch-contract-sync.php') return elsewhere(new URL(url), options);
      site.requests++;
      assert.equal(options.headers.Authorization, 'Bearer ' + token);
      if (site.offline) throw Error('offline');
      if (query.has('document')) return Response.json({ sha256: sha(pdf), base64: (site.badHash ? Buffer.from('%PDF-wrong') : pdf).toString('base64') });
      const envelope = { version: 1, environment: 'production', sourceId: site.sourceId, hasMore: false };
      if (query.has('leads')) return Response.json({ ...envelope, leads: site.leads.filter(lead => lead.seq > Number(query.get('afterSeq'))) });
      if (query.has('activities')) return Response.json({ ...envelope, activities: site.activities.filter(item => item.seq > Number(query.get('afterSeq'))) });
      const time = Number(query.get('afterTime')), id = query.get('afterId');
      const next = site.contracts.filter(item => item.acceptedAt > time || (item.acceptedAt === time && item.id > id));
      return Response.json({ ...envelope, contracts: next.sort((a, b) => a.acceptedAt - b.acceptedAt || (a.id < b.id ? -1 : 1)) });
    },
  };
  site.options = { fetchImpl: site.fetch, configOverride: site.config, tokenOverride: token };
  return site;
}

/** Postausgang: mails sammelt, was verschickt wurde. Mit unclear bleibt offen, ob eine Mail ankam. */
export function outbox() {
  const box = { mails: [], unclear: false, vault: memoryVault() };
  const sendMail = async mail => {
    if (box.unclear) throw Object.assign(Error('timeout'), { code: 'ETIMEDOUT' });
    box.mails.push(mail);
    return { accepted: mail.envelope.to, messageId: '<fixture@local>' };
  };
  box.options = { vault: box.vault, transportFactory: () => ({ verify: async () => {}, sendMail, close() {} }) };
  return box;
}

/** Absender und Marke anlegen, damit Rechnungen aus Verträgen verschickt werden können. */
export async function setUpBrand(api) {
  await api('/api/sender', { sender: 'Erika Beispiel', address: 'Teststraße 1', taxId: 'TEST', iban: 'DE02120300000000202051', email: address });
  await api('/api/local/invoice-profiles', {
    name: 'Matchmaker Frankfurt', from: address, color: '#ff0044', text: 'Hallo,\nanbei deine Rechnung.', invoiceDesign: 'matchmaker-v1', invoiceClosing: 'Viele Grüße',
    smtp: { host: 'smtp.example.de', port: 465, user: address }, password: 'fixture-password',
  });
}

/** Ohne Chrome schreibt ein kleines Skript ein leeres PDF. Geprüft werden hier Ausstellen, Protokoll und Versand, nicht das Aussehen. */
export function pdfWithoutChrome(temp) {
  if (process.env.KLARBUCH_CHROME || fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')) return;
  const runner = path.join(temp, 'renderer');
  fs.writeFileSync(runner, '#!/bin/sh\nfor a in "$@"; do case "$a" in --print-to-pdf=*) t="${a#--print-to-pdf=}";; esac; done\nprintf "%%PDF-1.4\\n%%%%EOF\\n" > "$t"\n', { mode: 0o700 });
  process.env.KLARBUCH_CHROME = runner;
}
