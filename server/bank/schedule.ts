// Feste Abruftermine in Berliner Zeit. Viele Banken erlauben ohne Anwesenheit höchstens 4 Abrufe am Tag.
import { today } from '../app/common.ts';
import { DAY } from './shared.ts';

export const SCHEDULE = ['07:00', '12:00', '17:00', '23:30'];
const clock = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export const nextSlot = (ms: number) => SCHEDULE.find(time => time > clock.format(ms)) ?? SCHEDULE[0]!;
/** Letzter fälliger Abruftermin als Schlüssel „JJJJ-MM-TT HH:MM“; vor dem ersten Termin des Tages der letzte vom Vortag. */
export function currentSlot(ms: number) {
  const due = SCHEDULE.findLast(time => time <= clock.format(ms));
  return due ? today(new Date(ms)) + ' ' + due : today(new Date(ms - DAY)) + ' ' + SCHEDULE.at(-1);
}
