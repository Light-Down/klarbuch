// Der Server schreibt die Umgebung in ein <meta>, damit sie beim ersten Bild schon stimmt (siehe server/app/web.ts).
interface Environment { id: 'main' | 'test'; label: string; testing: boolean; port: number; /** In der Probe gibt es nur test. */ urls: { main?: string; test: string; test2?: string } }

const fallback: Environment = { id: 'test', label: 'Entwicklung', testing: true, port: 0, urls: { main: 'http://127.0.0.1:8787', test: 'http://127.0.0.1:8789', test2: 'http://127.0.0.1:8794' } };
const content = document.querySelector<HTMLMetaElement>('meta[name=klarbuch-umgebung]')?.content;

export const environment: Environment = content ? JSON.parse(content) as Environment : fallback;

const secondary = environment.testing && environment.port === 8794;
export const environments = [
  { name: 'Buchhaltung', hint: 'Deine echten Buchhaltungsdaten', short: 'K', url: environment.urls.main, current: !environment.testing },
  { name: 'Testumgebung', hint: 'Separat testen und ausprobieren', short: 'T', url: environment.urls.test, current: environment.testing && !secondary },
  { name: 'Testumgebung 2', hint: 'Verträge & Stripe', short: 'T2', url: environment.urls.test2, current: secondary }
].filter((item): item is typeof item & { url: string } => !!item.url);
