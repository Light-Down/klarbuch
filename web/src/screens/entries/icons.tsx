/** Liniensymbol aus einem Pfad. Größe und Farbe kommen aus dem CSS. */
export const Icon = ({ d, width = 2, className }: { d: string; width?: number; className?: string }) => (
  <svg
    className={className}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={width}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={d} />
  </svg>
);
export const TypeIcon = ({ type }: { type: 'income' | 'expense' }) => (
  <Icon width={1.8} d={type === 'income' ? 'M17 7 7 17M7 8v9h9' : 'M7 17 17 7M8 7h9v9'} />
);
