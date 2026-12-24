// Monatsbericht: month?monat=2026-12. Zahlungen, offene Rechnungen zum Monatsende, Absprachen und Monats-Check.
import { useState } from 'react';
import { addMonths } from '../../../../server/finance/calc.ts';
import type { ScreenProps } from '..';
import { api, useAction, useApi } from '../../api/client';
import type { Entry } from '../../api/types';
import { date, euro, month as monthName, plural, today } from '../../lib/format';
import { setQuery } from '../../lib/router';
import { Button, Callout, Card, Empty, Kpi, KpiRow, Link, Loaded, Money, MoneyField, PageHead, Select, TextArea, Facts, FormDialog } from '../../ui';
import { monthOptions } from '../entries/parts';
import { ReportFile, useSavedHints } from '../report/Archive';
import { EntryList } from '../report/EntryList';
import { usePrinting } from '../report/print';
import { pickMonth, reportYears } from '../report/report';
import { MonthCheck } from './MonthCheck';
import './month.css';

interface Note {
  note?: string;
  agreedAmount?: number;
  transferredAmount?: number;
}
interface MonthReport {
  month: string;
  created: string;
  rows: Entry[];
  assets: unknown[];
  documents: unknown[];
  open: { id: string; number: string; customer: string; due: string; remaining: number }[];
  note: Note;
  income: number;
  expense: number;
  surplus: number;
  missing: number;
  openAmount: number;
}

export default function Month({ query }: ScreenProps) {
  const now = today(),
    month = pickMonth(query.get('monat'), now),
    year = month.slice(0, 4),
    years = reportYears(now);
  const report = useApi<MonthReport>('month-report?month=' + month),
    printing = usePrinting(),
    [editing, setEditing] = useState(false),
    { onSaved, hints } = useSavedHints();
  const inRange = (next: string) => years.includes(Number(next.slice(0, 4))),
    go = (next: string) => {
      if (inRange(next)) setQuery({ monat: next === now.slice(0, 7) ? null : next });
    };
  const step = (by: number, name: string, sign: string) => (
    <Button className="month-step" aria-label={name} disabled={!inRange(addMonths(month, by))} onClick={() => go(addMonths(month, by))}>
      {sign}
    </Button>
  );
  return (
    <>
      <PageHead
        title="Monatsbericht"
        detail={monthName(month)}
        lead={'Stand ' + date(now) + '. Der Überschuss ist weder der steuerliche Gewinn noch ein automatisch abzuführender Betrag.'}
        more={[
          { name: 'Jahresübersicht ' + year, to: 'report?jahr=' + year, kind: 'ghost' },
          { name: 'Drucken', disabled: !report.data, onSelect: () => window.print() },
        ]}
      />
      <div className="stack">
        <div className="month-pick no-print">
          {step(-1, 'Vorheriger Monat', '‹')}
          <Select label="Monat" value={month.slice(5)} onValue={value => go(year + '-' + value)} options={monthOptions} />
          <Select
            label="Jahr"
            value={year}
            onValue={value => go(value + month.slice(4))}
            options={years.map(item => [String(item), String(item)] as const)}
          />
          {step(1, 'Nächster Monat', '›')}
        </div>
        <Loaded query={report} lines={8}>
          {data => (
            <>
              <KpiRow>
                <Kpi hero label="Zahlungsüberschuss" value={euro(data.surplus)} />
                <Kpi label="Einnahmen" value={euro(data.income)} />
                <Kpi label="Ausgaben" value={euro(data.expense)} />
              </KpiRow>
              <Callout tone={data.missing ? 'warn' : 'info'}>
                <p>
                  {data.missing
                    ? plural(data.missing, 'betriebliche Buchung', 'betriebliche Buchungen') + ' ohne Beleg'
                    : 'Alle betrieblichen Buchungen haben einen Beleg'}{' '}
                  · {plural(data.assets.length, 'Anschaffung', 'Anschaffungen')} im Anlagenverzeichnis ·{' '}
                  {plural(data.documents.length, 'zusätzlicher Originalbeleg', 'zusätzliche Originalbelege')} hochgeladen.
                </p>
              </Callout>
              <Card
                flush
                title="Zahlungen im Monat"
                className="print-break"
                action={
                  <Link small kind="ghost" to={'entries?monat=' + month}>
                    In Buchungen öffnen
                  </Link>
                }
              >
                {data.rows.length ? (
                  <EntryList key={month} entries={data.rows} all={printing} />
                ) : (
                  <Empty title="Keine Zahlungen in diesem Monat" />
                )}
              </Card>
              <Card flush title="Offene Rechnungen zum Monatsende" action={<strong className="num">{euro(data.openAmount)}</strong>}>
                {data.open.length ? (
                  <ul className="plain-list">
                    {data.open.map(invoice => (
                      <li key={invoice.id}>
                        <Link className="row" to={'invoices/' + encodeURIComponent(invoice.id)}>
                          <span className="row-main">
                            <span className="row-title">{invoice.customer}</span>
                            <span className="row-meta">
                              {invoice.number} · fällig {date(invoice.due)}
                            </span>
                          </span>
                          <span className="row-right">
                            <Money cent={invoice.remaining} />
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <Empty title="Keine offenen Rechnungen zum Monatsende" />
                )}
              </Card>
              <p className="small-print">
                Offene Rechnungen sind aus dem heutigen Datenbestand nach Rechnungs- und Zahlungsdatum rekonstruiert. Das ist kein
                eingefrorener historischer Bericht.
              </p>
              <MonthCheck key={month} month={month} />
              <Card
                title="Absprachen und Hinweise"
                action={
                  <Button small onClick={() => setEditing(true)}>
                    Bearbeiten
                  </Button>
                }
              >
                <div className="stack">
                  <Facts
                    className="sum-lines"
                    num
                    rows={[
                      ['Vereinbarter Betrag', euro(data.note.agreedAmount ?? 0)],
                      ['Tatsächlich abgeführt', euro(data.note.transferredAmount ?? 0)],
                    ]}
                  />
                  <p className="note-text">{data.note.note || 'Keine zusätzlichen Hinweise hinterlegt.'}</p>
                  <p className="small-print">
                    Manuelle Angaben nach deiner Vereinbarung. Reine Notiz und keine Betriebsausgabe. Kontoauszüge und Originalbelege
                    findest du unter <Link to="receipts">Belege</Link>.
                  </p>
                </div>
              </Card>
              <Card className="no-print">
                <div className="export-item">
                  <div>
                    <h2>Monats-PDF</h2>
                    <p>Der ganze Bericht als Datei, zum Weitergeben oder Aufbewahren.</p>
                  </div>
                  <ReportFile kind="month" period={month} name="Monats-PDF" onSaved={onSaved} />
                </div>
              </Card>
              {editing && <NoteDialog month={month} note={data.note} onClose={() => setEditing(false)} />}
            </>
          )}
        </Loaded>
      </div>
      {hints}
    </>
  );
}

function NoteDialog({ month, note, onClose }: { month: string; note: Note; onClose: () => void }) {
  const [first] = useState({
    note: note.note ?? '',
    agreedAmount: (note.agreedAmount ?? 0) as number | null,
    transferredAmount: (note.transferredAmount ?? 0) as number | null,
  });
  const [form, setForm] = useState(first),
    valid = [form.agreedAmount, form.transferredAmount].every(value => value !== null && value >= 0);
  const save = useAction(() => api('month-note?month=' + month, { body: form }), { success: 'Hinweise gespeichert.', onDone: onClose });
  return (
    <FormDialog
      title={'Absprachen ' + monthName(month)}
      action="Speichern"
      onClose={onClose}
      busy={save.busy}
      dirty={JSON.stringify(form) !== JSON.stringify(first)}
      valid={valid}
      onSubmit={save.run}
    >
      <div className="form-grid">
        <MoneyField
          label="Vereinbarter Betrag für den Monat"
          value={form.agreedAmount}
          onValue={agreedAmount => setForm({ ...form, agreedAmount })}
        />
        <MoneyField
          label="Tatsächlich abgeführt"
          value={form.transferredAmount}
          onValue={transferredAmount => setForm({ ...form, transferredAmount })}
        />
        <TextArea
          fieldClass="full"
          label="Vereinbarung und Hinweise"
          rows={5}
          maxLength={1500}
          placeholder="z. B. Berichtsformat, fehlende Unterlagen oder Erläuterung einer Anschaffung"
          value={form.note}
          onValue={text => setForm({ ...form, note: text })}
        />
      </div>
      <p className="small-print">Reine Notiz und keine Betriebsausgabe.</p>
    </FormDialog>
  );
}
