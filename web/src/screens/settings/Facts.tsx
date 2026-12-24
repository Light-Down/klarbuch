import { Fragment, type ReactNode } from 'react';

/** Angaben als Liste: [Name, Wert]. Zeilen ohne Wert entfallen. */
export const Facts = ({ rows }: { rows: [name: string, value: ReactNode][] }) => (
  <dl className="facts">{rows.map(([name, value]) => value && <Fragment key={name}><dt>{name}</dt><dd>{value}</dd></Fragment>)}</dl>
);
