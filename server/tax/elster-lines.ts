// Zeilen der amtlichen Vordrucke je Steuerjahr. Reine Daten: Für ein neues Jahr einen Eintrag ergänzen, sobald die
// Vordrucke da sind. Fehlt ein Jahr, zeigt Klarbuch nur Feldnamen, denn die Zeilen wandern jedes Jahr.
// line null heißt: Feld gibt es, die Zeile ist für dieses Jahr nicht amtlich geprüft.
// Quellen 2026: Anlage EÜR und Anleitung (BMF, 01.09.2026), Anlage G 2026, Umsatzsteuererklärung USt 2 A 2026;
// Anlage N, Vorsorgeaufwand und Sonderausgaben nach der ELSTER-Hilfe 2026, wo sie keine Zeile nennt nach dem Vordruck 2025.
export const ELSTER_LINES: Record<number, Record<string, Record<string, number | null>>> = {
  2026: {
    euer: {
      taxNumber: 3, businessId: 5, business: 6, legalForm: 7, incomeKind: 8, owner: 9, closed: 10, property: 11,
      income: 12, incomeSum: 23, goods: 29, subcontract: 30, depreciation: 34, gwg: 37, rooms: 40, phone: 44, travel: 45, training: 46, advice: 47,
      leasing: 48, repair: 49, insurance: 50, it: 51, supplies: 52, advertising: 55, rest: 61, hospitality: 64, homeOffice: 67, otherTravel: 71, privateCar: 72,
      expenseSum: 76, profit: 98, withdrawals: 107, deposits: 108
    },
    g: { taxNumber: 5, business: 4, profit: 6 },
    n: { gross: 5, wageTax: null, soli: null, churchTax: null, union: null, employment: null },
    care: { pension: 4, miniPension: 6, employerPension: 9, miniEmployerPension: 10, health: 11, noSickpay: 12, care: 13, privateHealth: 23, privateCare: 24, unemployment: 43, otherInsurance: 46 },
    special: { church: 4 },
    vat: { eu: 71, other: 73 }
  }
};

// Feldnamen der Anlage EÜR, so wie sie im Vordruck stehen, mit einem Hinweis, wo er hilft.
type Texts = Record<string, [field: string, hint?: string]>;
export const EUER_COSTS: Texts = {
  goods: ['Waren, Rohstoffe und Hilfsstoffe einschließlich der Nebenkosten'],
  subcontract: ['Bezogene Fremdleistungen'],
  gwg: ['Aufwendungen für geringwertige Wirtschaftsgüter', 'Geräte und Möbel, die man allein nutzen kann, bis 800 € netto je Stück'],
  rooms: ['Miete/Pacht für Geschäftsräume'],
  phone: ['Aufwendungen für Telekommunikation (Telefon, Internet)'],
  travel: ['Übernachtungs- und Reisenebenkosten'],
  training: ['Fortbildungskosten (ohne Reisekosten)'],
  advice: ['Rechts- und Steuerberatung, Buchführung'],
  leasing: ['Miete/Leasing für bewegliche Wirtschaftsgüter (ohne Kraftfahrzeuge)'],
  repair: ['Erhaltungsaufwendungen'],
  insurance: ['Beiträge, Gebühren, Abgaben und Versicherungen'],
  it: ['Laufende EDV-Kosten'],
  supplies: ['Arbeitsmittel (Bürobedarf, Porto, Fachliteratur)', 'Zubehör und Verbrauchsmaterial'],
  advertising: ['Werbekosten'],
  rest: ['Übrige unbeschränkt abziehbare Betriebsausgaben'],
  hospitality: ['Bewirtungsaufwendungen', 'Nur 70 % sind abziehbar. Der Rest gehört in dieselbe Zeile als nicht abziehbar.'],
  otherTravel: ['Sonstige tatsächliche Fahrtkosten (z. B. Bahn, Bus, Taxi)'],
  privateCar: ['Fahrtkosten für nicht zum Betriebsvermögen gehörende Fahrzeuge (0,30 € je km)', 'Gefahrene Kilometer × 0,30 €. Eine Fahrtenliste aufheben.'],
};
const byCertificate = 'Laut Bescheinigung deiner Versicherung';
/** Übrige Felder je Anlage: Name und Hinweis. */
export const ITEM_TEXTS: Record<string, Texts> = {
  euer: {
    taxNumber: ['Steuernummer', 'Dieselbe wie in der Einkommensteuererklärung. Fehlt sie noch, vergibt sie das Finanzamt nach dem Fragebogen zur steuerlichen Erfassung.'],
    businessId: ['Wirtschafts-Identifikationsnummer', 'Nur falls du schon eine bekommen hast'],
    business: ['Art des Betriebs', 'So wie in deiner Gewerbeanmeldung'],
    legalForm: ['Rechtsform des Betriebs', 'In ELSTER steht das in einer Auswahlliste.'],
    incomeKind: ['Einkunftsart'],
    owner: ['Betriebsinhaber'],
    property: ['Grundstücke entnommen oder veräußert?', 'Pflichtangabe'],
    income: ['Betriebseinnahmen als umsatzsteuerlicher Kleinunternehmer'],
    depreciation: ['AfA auf bewegliche Wirtschaftsgüter', 'Übertrag aus der Anlage AVEÜR. Dort trägst du jedes Gerät mit Kaufpreis und Abschreibung ein.'],
    homeOffice: ['Tagespauschale'],
    expenseSum: ['Summe Betriebsausgaben', 'Rechnet ELSTER aus. Nur vergleichen.'],
    profit: ['Steuerpflichtiger Gewinn', 'Rechnet ELSTER aus. Muss mit dieser Zahl übereinstimmen.'],
    withdrawals: ['Entnahmen', 'Gilt ohne eigenes Geschäftskonto: Alle Einnahmen zählen als entnommen. Mit Geschäftskonto trägst du ein, was du auf dein Privatkonto überwiesen hast. Ändert die Steuer nicht.'],
    deposits: ['Einlagen', 'Gilt ohne eigenes Geschäftskonto: Alle bezahlten Ausgaben zählen als eingelegt. Mit Geschäftskonto trägst du ein, was du privat dazugegeben hast. Ändert die Steuer nicht.'],
  },
  g: {
    business: ['Bezeichnung des Gewerbes', 'Gleicher Text wie „Art des Betriebs“ in der EÜR'],
    taxNumber: ['Steuernummer', 'Dieselbe wie in der EÜR'],
    profit: ['Gewinn als Einzelunternehmer', 'Gleicher Betrag wie der Gewinn aus der EÜR'],
  },
  n: {
    gross: ['Bruttoarbeitslohn', 'Nummer 3 der Lohnsteuerbescheinigung'],
    wageTax: ['Lohnsteuer', 'Nummer 4'],
    soli: ['Solidaritätszuschlag', 'Nummer 5'],
    churchTax: ['Kirchensteuer des Arbeitnehmers', 'Nummer 6'],
    union: ['Beiträge zu Berufsverbänden (Gewerkschaft)', 'Zählt seit 2026 zusätzlich zur Pauschale von 1.230 €. Name der Gewerkschaft dazuschreiben.'],
    employment: ['Werbungskosten', 'Liegt über der Pauschale von 1.230 €. Einzeln in die passenden Felder eintragen (Arbeitsweg, Arbeitsmittel, Fortbildung).'],
  },
  care: {
    pension: ['Arbeitnehmeranteil zur gesetzlichen Rentenversicherung', 'Nummer 23 a'],
    miniPension: ['Beiträge zur Rentenversicherung aus dem Minijob'],
    employerPension: ['Arbeitgeberanteil zur gesetzlichen Rentenversicherung', 'Nummer 22 a'],
    privateHealth: ['Private Krankenversicherung, Basisbeitrag', byCertificate + ', ohne Wahlleistungen'],
    privateCare: ['Private Pflegeversicherung', byCertificate],
    health: ['Beiträge zur Krankenversicherung', 'Nummer 25'],
    noSickpay: ['Darin enthaltene Beiträge ohne Anspruch auf Krankengeld', 'Ohne diesen Eintrag kürzt das Finanzamt den Beitrag um 4 %.'],
    care: ['Beiträge zur Pflegeversicherung', 'Nummer 26'],
    unemployment: ['Beiträge zur Arbeitslosenversicherung', 'Nummer 27'],
    otherInsurance: ['Unfall-, Haftpflicht- und Risikoversicherungen', 'Beiträge zur Berufsunfähigkeitsversicherung gehören in die Zeile darüber.'],
  },
};
