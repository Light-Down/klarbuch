// Fragen an Klarbuch: Claude beantwortet Fragen zu den eigenen Buchhaltungsdaten (nur lesen).
// Die Daten gehen als kompakte Tabelle mit; Claude kann nichts ändern oder buchen.
import Anthropic from '@anthropic-ai/sdk';
import { json, fail } from './common.mjs';
import { owner } from './local-owner.mjs';
import { merchantOf } from './local-finance.mjs';
import { grossOf } from './local-match.mjs';

const SYSTEM = `Du bist die Assistenz in Klarbuch, der Buchhaltung von ${owner.name} (${owner.description}).
Du beantwortest Fragen ausschließlich anhand der mitgeschickten Daten. Beträge sind in Euro.
Regeln:
- Antworte auf Deutsch, kurz und direkt, in ganzen Sätzen. Nenne konkrete Zahlen, Namen und Daten.
- Listen nur, wenn mehrere Einträge gefragt sind, dann als kurze Markdown-Liste.
- Rechne sorgfältig. Wenn etwas in den Daten fehlt, sag das, statt zu raten.
- Steuerliche Aussagen sind Schätzungen, keine Steuerberatung. Sag das bei Steuerfragen in einem Halbsatz.
- Spalte „Anteil“: Bei anteilig gebuchten Ausgaben steht dort der geschäftliche Anteil und der volle Rechnungsbetrag. Eine Abbuchung über den vollen Betrag und eine Buchung über den Anteil sind dieselbe Zahlung, keine Dublette und keine Abweichung.
- Ob eine Abbuchung schon gebucht ist, steht in der Liste BANKUMSÄTZE (Stand und zugehörige Buchung). Verlass dich darauf, statt aus Betrag und Datum zu raten.
- Bankumsätze sind oft ein bis drei Tage später datiert als Beleg oder Buchung, auch auf morgen (Lastschrift, PayPal). Das ist normal: kein Tippfehler, kein Grund zur Rückfrage.
- Du kannst nichts buchen oder ändern. Wenn Mark etwas ändern will, sag ihm, wo in Klarbuch das geht.
Form der Antwort (Klarbuch zeigt sie als Karte an):
- Hat die Antwort eine Kernzahl, steht sie allein in der ersten Zeile (nur die Zahl mit Einheit, z. B. 1.180,20 €), danach ein bis zwei Sätze Einordnung. Keine Einleitung wie „Gern“.
- Listen höchstens fünf Posten, je Zeile „- Name: Betrag“.
- Letzte Zeilen: „Quelle: “ und genau eine Ansicht aus Rechnungen, Buchungen, Belege, Bankkonto, Jahresübersicht, Monatsbericht, Steuern, Finanzen, Kunden; danach „Weiter: “ mit zwei kurzen Folgefragen, getrennt durch „ | “.`;

export function anthropicAsker({ apiKey, model, meter = () => {} }) {
  const client = new Anthropic({ apiKey, maxRetries: 2, timeout: 120000 });
  return async ({ context, question, history }) => {
    const messages = [...history.flatMap(h => [{ role: 'user', content: h.q }, { role: 'assistant', content: h.a }]),
      { role: 'user', content: question }];
    messages[0] = { role: 'user', content: [{ type: 'text', text: 'Aktuelle Daten aus Klarbuch:\n\n' + context, cache_control: { type: 'ephemeral' } }, { type: 'text', text: typeof messages[0].content === 'string' ? messages[0].content : question }] };
    const r = await client.messages.create({ model, max_tokens: 2000, system: SYSTEM, output_config: { effort: 'low' }, messages });
    meter('fragen', r.model, r.usage);
    if (r.stop_reason === 'refusal') return { answer: 'Darauf kann ich nicht antworten.', model: r.model };
    return { answer: r.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim(), model: r.model, usage: r.usage };
  };
}

export function createAsk({ store, worker, origin, receiptAi, askerFactory = anthropicAsker, meter = () => {}, today = () => new Date() }) {
  const get = async p => { const r = await worker.fetch(new Request(origin + p), { DB: store.DB, BUCKET: store.BUCKET }); if (!r.ok) fail('Daten konnten nicht geladen werden.', 503); return r.json(); };
  const eur = c => (c / 100).toFixed(2);
  const share = e => { const g = grossOf(e); return g.share < 100 ? g.share + ' % von ' + eur(g.gross) : '100 %'; };
  // Kontoumsätze mit Stand: offen, gebucht (mit Buchung) oder aussortiert (privat bzw. schon gebucht).
  function bankRows(byId) {
    let rows = []; try { rows = store.sqlite.prepare("SELECT date,amount,party,text,status,decision,result FROM bank_transactions WHERE date>=date('now','-60 day') ORDER BY date").all(); } catch { return []; }
    const parse = s => { try { return s ? JSON.parse(s) : null; } catch { return null; } };
    return rows.map(r => {
      const d = parse(r.decision), e = byId.get(parse(r.result)?.entryId || d?.entryId), m = merchantOf(r);
      const state = r.status === 'booked' ? 'gebucht' : r.status === 'ignored' ? (d?.kind === 'private' ? 'privat aussortiert' : d?.entryId ? 'schon gebucht' : 'aussortiert') : 'offen, wartet unter Bankkonto';
      return [r.date, eur(r.amount), (m.name + (m.via ? ' über ' + m.via : '')).replace(/\|/g, '/'), state, e ? e.date + ' ' + e.description.replace(/\|/g, '/') + ' ' + eur(e.amount) : ''].join(' | ');
    });
  }
  async function context() {
    const [entries, invoices] = await Promise.all([get('/api/entries'), get('/api/invoices')]);
    const date = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'full' }).format(today());
    const inv = invoices.filter(i => i.status !== 'draft' && i.status !== 'cancelled').map(i => { let d = {}; try { d = JSON.parse(i.data); } catch {} return [i.number || '(Entwurf)', d.customer || '', d.date || '', d.dueDate || '', i.kind, eur(i.total), eur(i.total - i.remaining), eur(i.remaining), i.status].join(' | '); });
    const ent = entries.filter(e => !e.archived).sort((a, b) => a.date.localeCompare(b.date)).map(e => [e.date, e.type === 'income' ? 'Einnahme' : 'Ausgabe', e.classification || 'operating', e.category, e.description.replace(/\|/g, '/'), eur(e.amount), share(e), e.file_name ? 'Beleg da' : 'ohne Beleg'].join(' | '));
    const bank = bankRows(new Map(entries.map(e => [e.id, e])));
    return `Heute: ${date}\n\nRECHNUNGEN (Nummer | Kunde | Datum | fällig | Art | Betrag | bezahlt | offen | Status)\n${inv.join('\n') || 'keine'}\n\nBUCHUNGEN (Datum | Art | Klasse | Kategorie | Beschreibung | Betrag | Anteil | Beleg)\n${ent.join('\n') || 'keine'}\n\nBANKUMSÄTZE der letzten 60 Tage (Datum | Betrag | Händler | Stand | zugehörige Buchung)\n${bank.join('\n') || 'keine'}`;
  }
  async function route(request) {
    const u = new URL(request.url);
    if (u.pathname !== '/api/local/ask') return null;
    if (request.method !== 'POST' || request.headers.get('Origin') !== u.origin) fail('Die Anfrage wurde nicht akzeptiert.', 403);
    const body = await request.json().catch(() => ({}));
    const question = String(body.question || '').trim();
    if (!question || question.length > 1000) fail('Bitte eine Frage mit bis zu 1.000 Zeichen stellen.');
    const history = (Array.isArray(body.history) ? body.history : []).slice(-6).map(h => ({ q: String(h.q || '').slice(0, 1000), a: String(h.a || '').slice(0, 4000) })).filter(h => h.q && h.a);
    const key = await receiptAi.apiKey(); if (!key) fail('Bitte zuerst den Claude-Schlüssel unter Belege → KI-Einstellungen hinterlegen.');
    try { const out = await askerFactory({ apiKey: key, model: receiptAi.model(), meter })({ context: await context(), question, history }); return json({ answer: out.answer }); }
    catch (e) { if (e.status === 401) fail('Der Claude-Schlüssel wurde abgelehnt.', 502); if (e.status === 429 || e.status === 529) fail('Claude ist gerade ausgelastet. Bitte gleich nochmal versuchen.', 503); throw e.status ? Object.assign(Error('Claude ist gerade nicht erreichbar.'), { status: 502 }) : e; }
  }
  return { route, context };
}
