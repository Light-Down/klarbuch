// Persönliche Einstellungen der Person, die Klarbuch betreibt. Sie stehen in owner.local.json
// (nicht im git, Vorlage: owner.example.json). Ohne die Datei läuft Klarbuch mit neutralen Werten.
import fs from 'node:fs';

const file = process.env.KLARBUCH_OWNER_CONFIG || new URL('../../owner.local.json', import.meta.url);
interface BusinessRule { description?: string; category?: string; share?: number; amounts?: number[] }
interface Owner {
  name: string; businessName: string; description: string; archiveBcc: string; bankAppId: string; bankRedirectUrl: string;
  ownAccountPattern: string; internalPattern: string; benefitPattern: string; bankName: string;
  privateRules: [string, string][];
  businessRules: [string, BusinessRule][];
  askRules: [string, string][];
  mixedShops: [string, string][];
  splitPlans: any[];
  brands: [string, string | null, string, boolean?][];
  taxNotes: [string, string][];
  prompts: Record<string, string>;
  texts: [string, string][];
}
const defaults: Owner = {
  name: 'Dein Name',
  businessName: 'Dein Unternehmen',
  description: 'Einzelunternehmer, Kleinunternehmer nach § 19 UStG',
  archiveBcc: '', // Adresse, die jede E-Mail als Blindkopie bekommt
  bankAppId: '', // Application ID bei Enable Banking
  bankRedirectUrl: 'https://example.com/klarbuch-bank/',
  ownAccountPattern: '', // Name in Umsätzen, der Familie oder das eigene Konto bedeutet
  privateRules: [], // [["suchmuster", "Begründung"], …] für private Umsätze
  businessRules: [], // [["suchmuster", { description, category, share, amounts? }], …] amounts in Cent
  askRules: [], // [["suchmuster", "Bezeichnung"], …] immer nachfragen (z. B. Technikkäufe)
  mixedShops: [['amazon|amzn', 'Amazon']], // private Kaufhäuser, bei denen auch etwas fürs Geschäft dabei sein kann
  splitPlans: [], // Anbieter mit privatem und geschäftlichem Tarif, siehe owner.example.json
  brands: [], // eigene Händler: [suchmuster, Anzeigename|null, Kategorie, Abo?]
  internalPattern: '', // weitere Texte, die eine Umbuchung im eigenen Konto bedeuten
  benefitPattern: '', // Absender von Leistungen (regelmäßige Eingänge)
  bankName: '', // vorausgewählte Bank
  taxNotes: [], // [[Bezeichnung, Hinweis], …] unter „Nicht eintragen“
  prompts: {}, // eigene Vorgaben für die KI, ersetzen die neutralen Sätze
  texts: [], // [[Text im Programm, eigener Text], …] für die Oberfläche
};
export const owner: Owner = { ...defaults, ...(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}) };
export const ownerText = (text: string) => owner.texts.reduce((out, [from, to]) => out.split(from).join(to), text);
// Für gebaute Skripte (/neu): Der eigene Text landet mitten in einer Zeichenkette. Anführungszeichen, Zeilenumbrüche
// und Ähnliches werden maskiert, damit ein eigener Text nie das ganze Skript unbrauchbar macht.
const inScript = (text: string) => JSON.stringify(text).slice(1, -1).replace(/['`]/g, '\\$&').replaceAll('${', '\\${');
export const ownerTextInScript = (text: string) =>
  owner.texts.reduce((out, [from, to]) => out.split(from).join(inScript(to)), text);
