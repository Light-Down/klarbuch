/** Kurze Liste aus Bezeichnung und Wert. Zeilen ohne Wert fehlen. */
export const Pairs = ({ rows, className }: { rows: [name: string, value: string | false][]; className?: string }) => (
  <dl className={className}>{rows.map(([name, value]) => value !== false && <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
);
