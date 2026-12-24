// Planung: geplante Anschaffungen mit Rücklage pro Monat und der Ausblick auf die nächsten Monate.
import { useState, type ReactNode } from 'react';
import { addMonths, monthOf, planRate, type Finance, type OutlookRow, type Plan } from '../../../../../server/finance/calc.ts';
import type { ScreenProps } from '../..';
import { useAction } from '../../../api/client';
import { euro, euroInput, euroWhole, month as monthName, plural } from '../../../lib/format';
import { Button, Card, confirm, Empty, MoneyField, Select, Status, TextField, useWide } from '../../../ui';
import { Facts, FormDialog, type Fact } from '../../entries/parts';
import { addPlan, changePlan } from '../actions';
import { partNames, planState } from '../calc';
import { FinancePage, monthLong, monthShort } from '../parts';

function PlanDialog({ plan, today, onClose }: { plan: Plan | null; today: string; onClose: () => void }) {
  // Der Server rechnet beim Ändern ab dem laufenden Monat neu. Deshalb zählt das bisher Zurückgelegte, nicht nur das Startguthaben.
  const start = {
    name: plan?.name ?? '',
    amount: plan?.amount ?? null,
    due: plan?.due ?? addMonths(today, 3),
    saved: plan?.covered || null,
  };
  const [name, setName] = useState(start.name),
    [amount, setAmount] = useState(start.amount),
    [due, setDue] = useState(start.due),
    [saved, setSaved] = useState(start.saved);
  const body = { name, amount: euroInput(amount), due, saved: saved ? euroInput(saved) : '' };
  const save = useAction(() => (plan ? changePlan(plan.id, { action: 'edit', ...body }) : addPlan(body)), {
    success: plan ? 'Gespeichert.' : name + ' ist eingeplant.',
    onDone: onClose,
  });
  const remove = useAction(() => changePlan(plan!.id, { action: 'delete' }), { success: start.name + ' ist gelöscht.', onDone: onClose });
  const busy = save.busy || remove.busy,
    dirty = name !== start.name || amount !== start.amount || due !== start.due || saved !== start.saved;
  const valid = name.trim().length > 1 && !!amount && amount > 0 && (saved === null || saved >= 0);
  const months = Array.from({ length: 61 }, (_, index) => addMonths(today, index));
  if (!months.includes(due)) months.unshift(due);
  const rate = planRate({ amount: amount ?? 0, saved: saved ?? 0, start: monthOf(today), due, status: 'open' });
  return (
    <FormDialog
      title={plan ? 'Anschaffung ändern' : 'Anschaffung planen'}
      action="Speichern"
      onClose={onClose}
      busy={busy}
      saving={save.busy}
      dirty={dirty}
      valid={valid && (!plan || dirty)}
      onSubmit={save.run}
    >
      {!plan && <p className="ko-muted">Was steht an, wann, und was kostet es ungefähr?</p>}
      <div className="form-grid">
        <TextField
          label="Wofür"
          value={name}
          onValue={setName}
          maxLength={80}
          placeholder="z. B. TÜV fürs Auto"
          required
          fieldClass="full"
        />
        <MoneyField label="Geschätzter Betrag" value={amount} onValue={setAmount} required />
        <Select label="Fällig im" value={due} onValue={setDue} options={months.map(entry => [entry, monthName(entry)])} />
        <MoneyField label="Schon zurückgelegt (optional)" value={saved} onValue={setSaved} fieldClass="full" />
      </div>
      {!!amount && amount > 0 && (
        <p className="fin-rate" aria-live="polite">
          {rate.rest === 0 ? (
            'Schon vollständig zurückgelegt.'
          ) : rate.dueNow ? (
            'Fällig in diesem Monat: ' + euro(rate.rest) + ' zählen jetzt.'
          ) : (
            <>
              <b>{euro(rate.rate)} pro Monat</b> zurücklegen, {plural(rate.months, 'Monat', 'Monate')} lang.
            </>
          )}
        </p>
      )}
      {plan && (
        <div className="actions">
          <Button
            small
            kind="danger"
            busy={remove.busy}
            disabled={busy}
            onClick={async () => {
              if (
                await confirm({
                  title: plan.name + ' löschen?',
                  text: 'Die Rücklage fällt damit aus dem Ausblick.',
                  action: 'Löschen',
                  danger: true,
                })
              )
                void remove.run();
            }}
          >
            Anschaffung löschen
          </Button>
        </div>
      )}
    </FormDialog>
  );
}

function PlanRow({ plan, today, onEdit }: { plan: Plan; today: string; onEdit: () => void }) {
  const { state, missing, days, dueNow } = planState(plan, today),
    share = Math.min(100, Math.round((plan.covered / plan.amount) * 100));
  const done = useAction(() => changePlan(plan.id, { action: plan.status === 'open' ? 'done' : 'reopen' }), {
    success: plan.name + (plan.status === 'open' ? ' ist gekauft.' : ' ist wieder offen.'),
  });
  const remove = useAction(() => changePlan(plan.id, { action: 'delete' }), { success: plan.name + ' ist entfernt.' }),
    busy = done.busy || remove.busy;
  return (
    <li className="fin-plan">
      <div className={state === 'soon' || state === 'missing' ? 'ko-date ko-date--soon' : 'ko-date'}>
        <b>{monthShort(plan.due)}</b>
        <span>{plan.due.slice(0, 4)}</span>
      </div>
      <div className="fin-plan-main">
        <div className="fin-plan-line">
          <h3>{plan.name}</h3>
          <b className="num">{euro(plan.amount)}</b>
        </div>
        {plan.status === 'open' && (
          <>
            <div className="ko-progress" role="img" aria-label={share + ' Prozent zurückgelegt'}>
              <span style={{ width: share + '%' }} />
            </div>
            <p className="ko-subtle">
              {euro(plan.covered)} zurückgelegt
              {state === 'full' ? (
                ''
              ) : dueNow ? (
                '. Steht jetzt an.'
              ) : (
                <>
                  . <b>{euro(plan.rate)} pro Monat</b>, {plural(plan.months, 'Monat', 'Monate')} bis {monthName(plan.due)}
                </>
              )}
            </p>
          </>
        )}
        <div className="fin-plan-line">
          {state === 'done' ? (
            <Status tone="ok">Gekauft</Status>
          ) : state === 'full' ? (
            <Status tone="ok">Vollständig zurückgelegt</Status>
          ) : state === 'missing' ? (
            <Status tone="bad">{euroWhole(missing)} fehlen</Status>
          ) : state === 'soon' ? (
            <Status tone="warn">in {plural(days, 'Tag', 'Tagen')}</Status>
          ) : (
            <Status tone="info">Auf Kurs</Status>
          )}
          <span className="actions">
            {plan.status === 'open' ? (
              <>
                <Button small kind="ghost" disabled={busy} onClick={onEdit}>
                  Ändern
                </Button>
                <Button small busy={done.busy} onClick={() => void done.run()}>
                  Gekauft
                </Button>
              </>
            ) : (
              <>
                <Button
                  small
                  kind="ghost"
                  busy={remove.busy}
                  disabled={busy}
                  onClick={async () => {
                    if (
                      await confirm({
                        title: plan.name + ' entfernen?',
                        text: 'Der Eintrag verschwindet aus der Liste.',
                        action: 'Entfernen',
                        danger: true,
                      })
                    )
                      void remove.run();
                  }}
                >
                  Entfernen
                </Button>
                <Button small busy={done.busy} disabled={busy} onClick={() => void done.run()}>
                  Wieder öffnen
                </Button>
              </>
            )}
          </span>
        </div>
      </div>
    </li>
  );
}

const cell = (cent: number | null): ReactNode =>
  cent === null ? (
    <span className="ko-subtle" title="Noch zu wenige Umsätze">
      ?
    </span>
  ) : cent ? (
    euroWhole(cent)
  ) : (
    <span className="ko-subtle">0 €</span>
  );

/** Die Spalten eines Monats, einmal für Tabelle und Handy. minus: am Handy als Abzug zeigen. */
function columns(row: OutlookRow, now: boolean) {
  const bought = row.purchases > 0 && partNames(row, 'kauf') + (row.fromReserve ? ', ' + euroWhole(row.fromReserve) + ' aus Rücklage' : '');
  return [
    {
      name: 'Eingänge',
      long: now ? 'Eingänge, die noch kommen' : 'Eingänge',
      cent: now ? row.incomeExpected : row.income,
      small: now ? row.incomeExpected : row.income,
    },
    { name: 'Feste Zahlungen', cent: row.fixedOut, small: -row.fixedOut },
    { name: 'Alltag', cent: row.everyday, small: row.everyday === null ? null : -row.everyday },
    { name: 'Rücklage', cent: row.reserve, small: -row.reserve, note: row.reserve > 0 && partNames(row, 'ruecklage') },
    { name: 'Anschaffung', cent: row.purchases, small: row.fromReserve - row.purchases, note: bought, hide: !bought },
  ];
}

function Outlook({ data }: { data: Finance }) {
  const wide = useWide(),
    { rows, everydayPerMonth } = data.outlook;
  const months = rows.map((row, index) => ({
    row,
    cells: columns(row, !index),
    free: <b className={row.free < 0 ? 'num fin-neg' : 'num'}>{euroWhole(row.free)}</b>,
    /** Nur im laufenden Monat: was bisher übrig ist. */
    soFar: !index && euroWhole(row.incomeSoFar + row.internal - row.spent),
  }));
  return (
    <Card title="Ausblick" flush action={<span className="ko-subtle">was frei bleibt</span>}>
      {wide ? (
        <table className="ko-table">
          <thead>
            <tr>
              <th>Monat</th>
              {['Eingänge', 'Feste Zahlungen', 'Alltag', 'Rücklage', 'Anschaffung', 'Frei'].map(head => (
                <th key={head} className="is-num">
                  {head}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {months.map(({ row, cells, free, soFar }) => (
              <tr key={row.month}>
                <td>
                  <b>{monthLong(row.month)}</b>
                  {soFar && <small>Rest ab heute</small>}
                </td>
                {cells.map(({ name, cent, note }) => (
                  <td key={name} className="is-num">
                    {cell(cent)}
                    {note && <small>{note}</small>}
                  </td>
                ))}
                <td className="is-num">
                  {free}
                  {soFar && <small>bisher {soFar}</small>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        months.map(({ row, cells, free, soFar }) => (
          <details key={row.month} className="fin-outlook">
            <summary>
              <span>
                {monthLong(row.month)}
                {soFar && <small className="ko-subtle">Rest ab heute</small>}
                {row.purchases > 0 && <small className="ko-subtle">{partNames(row, 'kauf')}</small>}
              </span>
              {free}
            </summary>
            <Facts
              className="fin-facts"
              num
              rows={[
                soFar && ['Bisher übrig', soFar],
                ...cells.map(
                  ({ name, long = name, small, note, hide }): Fact | false =>
                    !hide && [
                      <>
                        {long}
                        {note && <small>{note}</small>}
                      </>,
                      cell(small),
                    ],
                ),
              ]}
            />
          </details>
        ))
      )}
      <p className="fin-foot">
        Eingänge sind nur die regelmäßigen, zum Beispiel Lohn. Kundenzahlungen kommen obendrauf
        {data.openInvoices.count
          ? ': aktuell ' +
            plural(data.openInvoices.count, 'offene Rechnung', 'offene Rechnungen') +
            ' über ' +
            euro(data.openInvoices.amount)
          : ''}
        .{' '}
        {everydayPerMonth === null
          ? 'Für den Alltag fehlen noch ein paar Wochen Umsätze.'
          : 'Alltag ist der Durchschnitt deiner übrigen Ausgaben (' + euroWhole(everydayPerMonth) + ' pro Monat).'}
      </p>
    </Card>
  );
}

export default function Screen({ query }: ScreenProps) {
  const [dialog, setDialog] = useState<Plan | 'new' | null>(null);
  return (
    <FinancePage
      tab="plan"
      query={query}
      action={
        <Button kind="primary" onClick={() => setDialog('new')}>
          Anschaffung planen
        </Button>
      }
    >
      {data => {
        const plans = [...data.plans].sort(
          (a, b) => Number(a.status === 'done') - Number(b.status === 'done') || a.due.localeCompare(b.due),
        );
        return (
          <>
            <Card title="Geplante Anschaffungen">
              {plans.length ? (
                <ul className="fin-plans">
                  {plans.map(plan => (
                    <PlanRow key={plan.id} plan={plan} today={data.today} onEdit={() => setDialog(plan)} />
                  ))}
                </ul>
              ) : (
                <Empty title="Noch nichts geplant">
                  <p>
                    Trag ein, was ansteht, zum Beispiel TÜV, Urlaub oder ein neues Objektiv. Klarbuch rechnet aus, wie viel du dafür pro
                    Monat zurücklegen solltest.
                  </p>
                </Empty>
              )}
            </Card>
            <Outlook data={data} />
            {dialog && <PlanDialog plan={dialog === 'new' ? null : dialog} today={data.today} onClose={() => setDialog(null)} />}
          </>
        );
      }}
    </FinancePage>
  );
}
