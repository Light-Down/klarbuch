---
name: "Klarbuch · Atelier"
description: "Ruhiger Finanzarbeitsplatz mit warmen Flächen, dunkler Navigation und klaren Tabellen."
colors:
  primary: "#315b48"
  primary-hover: "#234a38"
  ground: "#f4f2eb"
  paper: "#fffef9"
  ink: "#292b25"
  muted: "#68685e"
  line: "#deddd3"
  sidebar: "#272923"
  sidebar-text: "#d7d9cc"
  hover: "#ebe9df"
  focus: "#9b7841"
  nav-active: "#dbe3c8"
  nav-active-ink: "#282f23"
  nav-hover: "#36392f"
  control-line: "#cfcec1"
  input-paper: "#fffefb"
  input-line: "#c9cbbc"
  balance-highlight: "#e3e9d8"
  balance-ink: "#263d2d"
  table-head: "#eeede4"
  row-hover: "#f6f5ee"
  chip-ground: "#ecefe4"
  chip-ink: "#59604e"
  info-ground: "#eaece1"
  info-ink: "#4d5645"
  open-ground: "#f0e6c9"
  open-ink: "#765c23"
  paid-ground: "#dfebde"
  danger: "#973d2c"
  tax-critical: "#f6e6dd"
  tax-near: "#f1ead6"
  expense-bar: "#b8bea4"
typography:
  headline:
    fontFamily: "Manrope, sans-serif"
    fontSize: "30px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-.03em"
  title:
    fontFamily: "Manrope, sans-serif"
    fontSize: "16px"
    fontWeight: 650
    letterSpacing: "-.015em"
  amount:
    fontFamily: "Manrope, sans-serif"
    fontSize: "29px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-.025em"
  body:
    fontFamily: "Manrope, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  field:
    fontFamily: "Manrope, sans-serif"
    fontSize: "13px"
    fontWeight: 400
  label:
    fontFamily: "Manrope, sans-serif"
    fontSize: "12px"
    fontWeight: 600
  caption:
    fontFamily: "Manrope, sans-serif"
    fontSize: "10px"
    fontWeight: 400
rounded:
  chip: "4px"
  control: "6px"
  notice: "8px"
  panel: "12px"
  dialog: "14px"
spacing:
  icon-gap: "8px"
  control-inset: "11px"
  mobile-gutter: "18px"
  mobile-panel: "19px"
  section-gap: "20px"
  panel-inset: "24px"
  dialog-inset: "28px"
  desktop-gutter: "38px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.paper}"
    rounded: "{rounded.control}"
    padding: "11px 14px"
    typography: "{typography.label}"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-secondary:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "11px 14px"
  input-field:
    backgroundColor: "{colors.input-paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "11px"
    typography: "{typography.field}"
  navigation:
    backgroundColor: "{colors.sidebar}"
    textColor: "{colors.sidebar-text}"
    rounded: "{rounded.control}"
    padding: "11px 13px"
  chip:
    backgroundColor: "{colors.chip-ground}"
    textColor: "{colors.chip-ink}"
    rounded: "{rounded.chip}"
    padding: "4px 8px"
  panel:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
    padding: "24px"
---
# Design System: Klarbuch · Atelier

## Overview

**Creative North Star: "Atelier-Arbeitsjournal"**

Atelier ist ein ruhiger Finanzarbeitsplatz: warme helle Arbeitsflächen, eine dunkle Navigation und präzise Tabellen. Manrope verbindet Navigation, Formulare und Zahlen. Die Gestaltung bleibt zurückhaltend, damit Beträge, Belege und Aktionen lesbar und auffindbar sind.

**Key Characteristics:**
- Warme Arbeitsflächen mit dunkler Orientierung.
- Zusammenhängende Bilanzzeile und klare Datentabellen.
- Kleine Rundungen, sichtbare Fokuszustände und kurze Farbwechsel.

## Colors

Die Frontmatter enthält die tatsächlich wiederkehrenden Farbwerte. Waldgrün markiert primäre Aktionen, Einnahmen und Diagrammbalken. Die neutrale Palette bildet Elfenbeingrund, Papierflächen, dunkle Navigation, Text und Trennlinien. Salbeigrün zeigt Auswahl und bezahlte Rechnungen; Ocker zeigt offene Rechnungen und Tastaturfokus. Rotbraun kennzeichnet Fehler, die wärmeren Steuerhinweise bleiben eigenständige Zustände.

## Typography

Manrope wird in `fonts.css` als eingebettetes TrueType geladen, mit `font-display: swap` und vorhandenen Gewichten 400, 500, 600, 700 und 800. CSS fordert an einigen Titeln 650 an; dafür existiert keine separate 650-Fontdatei. Fallback: sans-serif.

Die Rollen in der Frontmatter beschreiben Seitenüberschrift, Abschnittstitel, Bilanzbetrag, Fließtext, Feldtext, Label und Begleittext. Abschnittstitel verwenden die vorhandene normale Zeilenhöhe; Formular- und Aktionsgrößen ergänzen die Grundschrift. Dialogtitel und Berichtskarte nutzen 20px; die Anleitung setzt Untertitel auf 18px und Text auf maximal 72ch. Geldbeträge und Tabellenzellen verwenden tabellarische Ziffern. Die Jahresüberschrift behält ihre bestehende lokale 24px-Auszeichnung.

## Layout

Desktop: feste linke Navigation mit 242px Breite, Hauptinhalt mit entsprechendem Abstand und 38px Seitenpolster, maximal 1800px Inhaltsbreite. Die Bilanz bildet eine vierteilige gemeinsame Fläche mit inneren Trennlinien. Die Inhaltsraster nutzen 20px Abstand; Diagramm und Berichtskarte stehen zunächst im Verhältnis flexible Fläche / 250px. Panels haben 24px Innenabstand.

Responsive Regeln aus der fertigen Oberfläche:

- Bis 1200px: Titelbereich umbricht, Bilanzzellen werden dichter, Beträge 25px und Berichtsspalte 220px.
- Bis 1000px: Navigation 210px, Seitenpolster 26px, Bilanz zweispaltig, Beträge 28px, Inhaltsraster einspaltig. Die ergänzende Berichtskarte entfällt; Berichte bleiben in der Navigation erreichbar.
- 641–850px: Navigation als 74px Symbolleiste, Hauptinhalt mit 22px Seitenpolster. Beschriftungen der Desktopnavigation sind ausgeblendet.
- Bis 640px: Desktopnavigation entfällt; feste dunkle, horizontal scrollbare Navigation unten. Hauptinhalt mit 18px Seitenpolster und 100px unterem Abstand, Panels 19px. Überschrift 26px, Bilanzbeträge 24px. Formulare und Beleg-/Berichtsraster werden einspaltig. Dialoge erhalten 22px Innenabstand und maximal 86dvh Höhe.
- Ab 1450px: Hauptinhalt mit 48px Seitenpolster.

Bestehende Basisregeln aus `app.html` ergänzen die Überlagerung: unter anderem 600px für Berichtsraster und 850px Höhe für kompakte Sidebardetails. Diese Dokumentation ersetzt keine CSS-Kaskade.

## Elevation & Depth

Arbeitsflächen sind durch Papierfarbe und dünne Linien getrennt, ohne Kartenschatten. Schatten gehören zu schwebenden Elementen: Umgebungsmenü (`0 8px 24px #27292320`), Dialog (`0 20px 70px #27292340`) und Toast (`0 8px 25px #27292330`). Der Dialoghintergrund verdunkelt ohne Unschärfe (`#24272080`).

## Shapes

Panels und Belegkarten verwenden die Panelrundung; Buttons, Felder und Navigation die kleinere Kontrollrundung. Chips und Rechnungsstatus nutzen die Chiprundung, Hinweise und Toasts die Hinweiserundung. Dialoge haben die größte vorhandene Rundung. Diagrammbalken sind oben mit 2px gerundet. Die Bilanzzellen selbst bleiben eckig innerhalb der gemeinsamen gerundeten Fläche.

## Components

Buttons: gefülltes Waldgrün für primäre Aktionen, Papier mit Kontur für sekundäre Aktionen; kleine Varianten nutzen 11px Text, 8px/11px Innenabstand und mindestens 34px Höhe. Standardbuttons haben mindestens 40px Höhe. Hover dunkelt die Primäraktion ab und tönt sekundäre Flächen. Deaktivierte Buttons haben 0,55 Deckkraft und den Nicht-verfügbar-Zeiger. Es existiert kein eigener gedrückter Buttonstil.

Felder: beschriftete helle Eingaben mit Kontur und kleinen Rundungen. Fehlertexte sind rotbraun. Tastaturfokus verwendet eine 2px Ockerkontur mit 3px Abstand; die mobile Tabellenregion verwendet eine innenliegende Kontur mit −2px Abstand.

Navigation: dunkler Grund, heller Text; Hover hellt die Fläche auf. Die aktive Desktopposition ist salbeifarben mit dunkler, fetter Schrift. Mobile Positionen bleiben horizontal scrollbar; der feste 62px breite Mehr-Knopf scrollt weiter und wird am Ende zu Zurück. Der Knopf ist 73px hoch; die Navigationsleiste berücksichtigt den Safe-Area-Abstand.

Tabellen: Papierfläche, abgesetzte Kopfzeile, dünne Zeilentrenner, dezentes Hover. Datenzellen nutzen 12px Text und 17px/24px Polster, Köpfe 10px und 13px/24px. Mobil sinkt das horizontale Polster auf 16px. Die Tabelle bewahrt nicht umbrechende Inhalte und horizontalen Overflow. `design-ui.js` ergänzt einen fokussierbaren benannten Bereich und mobil den Hinweis „Weitere Spalten und Aktionen: Tabelle seitlich wischen →“. Leerzustände behalten Hinweistext und gegebenenfalls eine hervorgehobene Zeile.

Status: allgemeine Kategoriechips, separate Rechnungszustände für offen und bezahlt sowie vorhandene Warnungen, Fehler und Speichernachrichten. Farbe ergänzt den Text. SVG-Aktionsicons sind inline und dekorativ ausgeblendet; die tatsächlichen Aktionsbeschriftungen bleiben erhalten.

Farbübergänge dauern 160ms mit ease-out. Reduzierte Bewegung entfernt Übergänge und stellt den Mehr-Knopf auf sofortiges Scrollen um. Keine Eingangsanimation. Die vorhandenen Druckansichten bleiben erhalten; diese Oberflächenpalette definiert keine neue Gestaltung der generierten Rechnungs-PDFs.

## Do's and Don'ts

- Do warme Arbeitsflächen und die dunkle Navigation zusammen verwenden.
- Do Geldbeträge rechtsbündig und mit tabellarischen Ziffern darstellen.
- Do Tabellen seitlich scrollbar lassen und mobil den Wischhinweis sowie Mehr/Zurück erhalten.
- Do die vorhandenen Rechnungs-PDF-Designs eigenständig erhalten.
- Don't Finanzinformationen oder vorhandene Aktionen für die Gestaltung verstecken.
- Don't die zusammenhängende Bilanzfläche in schwebende Einzelkarten auflösen.
- Don't dekorative Eingangsanimationen oder neue externe Schrift-Abhängigkeiten hinzufügen.

## Live-Übernahme am 6. Oktober 2026

Dieses Design gilt nun für die Haupt-App. Die Oberflächenschicht wird über `scripts/build-atelier-theme.mjs` reproduzierbar an das unveränderte lokale Frontend angehängt. `build.mjs` erzeugt sie bei jedem Build; die laufende App liest `local.js` bei jedem Aufruf neu, deshalb ist kein Neustart nötig. Namen und Auswahl der Umgebungen, Browser-Titel und echte Daten bleiben erhalten. Keine Design-Test-Badges oder Beispieldaten wurden übernommen. Die neueren Versandformulare einschließlich optionalem zweitem Empfänger behalten Bedienung, Validierung und Markenakzent. Rechnungs- und E-Mail-Inhalte/PDF-Layouts sind nicht Teil der App-Designänderung.

## Rechnungseditor und Rechnungsverlauf

Der Rechnungseditor nutzt einen festen Dialogkopf und eine beim Scrollen sichtbare Aktionsleiste. Datumsfelder stehen auf Desktop zusammen; Empfänger und Anschrift nutzen die volle Breite. Positionen bleiben editierbare Zeilen mit trennenden Linien, der Gesamtbetrag erhält eine zurückhaltende grüne Fläche. Mobil stehen Felder untereinander, Positionsbeschreibung und drei Mengen-/Preisfelder bilden eine zusammenhängende Gruppe. Die primäre Speicheraktion nutzt die gesamte Breite.

Zahlungsverlauf und Ablage-/Versandverlauf zeigen Ereignisse als zurückhaltende Zeitleiste mit tabellarischen Beträgen. Der Zahlungsverlauf nennt die zugehörige Rechnung aus der bereits sichtbaren Liste. Bestehende Markenakzente, Formulardaten, Aktionen und PDF-Gestaltung bleiben erhalten.
