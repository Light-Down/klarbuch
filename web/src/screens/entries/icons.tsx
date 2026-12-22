const line = (path: string) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>;
export const TypeIcon = ({ type }: { type: 'income' | 'expense' }) => line(type === 'income' ? 'M17 7 7 17M7 8v9h9' : 'M7 17 17 7M8 7h9v9');
