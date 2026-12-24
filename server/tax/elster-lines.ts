// @ts-nocheck
// Zeilen der amtlichen Vordrucke je Steuerjahr. Reine Daten: Für ein neues Jahr einen Eintrag ergänzen, sobald die
// Vordrucke da sind. Fehlt ein Jahr, zeigt Klarbuch nur Feldnamen, denn die Zeilen wandern jedes Jahr.
// line null heißt: Feld gibt es, die Zeile ist für dieses Jahr nicht amtlich geprüft.
// Quellen 2026: Anlage EÜR und Anleitung (BMF, 01.09.2026), Anlage G 2026, Umsatzsteuererklärung USt 2 A 2026;
// Anlage N, Vorsorgeaufwand und Sonderausgaben nach der ELSTER-Hilfe 2026, wo sie keine Zeile nennt nach dem Vordruck 2025.
export const ELSTER_LINES = {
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

// Feldnamen der Anlage EÜR, so wie sie im Vordruck stehen.
export const EUER_FIELDS = {
  goods: 'Waren, Rohstoffe und Hilfsstoffe einschließlich der Nebenkosten',
  subcontract: 'Bezogene Fremdleistungen',
  gwg: 'Aufwendungen für geringwertige Wirtschaftsgüter',
  rooms: 'Miete/Pacht für Geschäftsräume',
  phone: 'Aufwendungen für Telekommunikation (Telefon, Internet)',
  travel: 'Übernachtungs- und Reisenebenkosten',
  training: 'Fortbildungskosten (ohne Reisekosten)',
  advice: 'Rechts- und Steuerberatung, Buchführung',
  leasing: 'Miete/Leasing für bewegliche Wirtschaftsgüter (ohne Kraftfahrzeuge)',
  repair: 'Erhaltungsaufwendungen',
  insurance: 'Beiträge, Gebühren, Abgaben und Versicherungen',
  it: 'Laufende EDV-Kosten',
  supplies: 'Arbeitsmittel (Bürobedarf, Porto, Fachliteratur)',
  advertising: 'Werbekosten',
  rest: 'Übrige unbeschränkt abziehbare Betriebsausgaben',
  hospitality: 'Bewirtungsaufwendungen',
  otherTravel: 'Sonstige tatsächliche Fahrtkosten (z. B. Bahn, Bus, Taxi)',
  privateCar: 'Fahrtkosten für nicht zum Betriebsvermögen gehörende Fahrzeuge (0,30 € je km)'
};
