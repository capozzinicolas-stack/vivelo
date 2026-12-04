/**
 * Horarios que Vivi puede ofrecer para una junta con el equipo. Funciones puras.
 * Reglas: lunes a viernes, 10:00 a 18:00 hora de CDMX, juntas de 30 min,
 * con al menos 2 h de anticipacion, en los proximos 5 dias habiles, y sin
 * chocar con lo que ya esta ocupado en el calendario de admin.
 * CDMX no tiene horario de verano desde 2022: UTC-6 fijo.
 */

export const MEETING_MINUTES = 30;
export const AGENDA_START_HOUR = 10;
export const AGENDA_END_HOUR = 18;
export const MIN_NOTICE_HOURS = 2;
export const AGENDA_BUSINESS_DAYS = 5;
const CDMX_OFFSET_H = -6;
const MIN = 60_000;
const HOUR = 60 * MIN;

export interface BusyRange { start: string; end: string }
export interface Slot { start: string; end: string; label: string }

/** Hora local de CDMX como Date "falso" en UTC (para leer dia/hora con getUTC*) */
const toLocal = (d: Date) => new Date(d.getTime() + CDMX_OFFSET_H * HOUR);
/** De fecha local (y, m, d, h) a instante real */
const fromLocal = (y: number, m: number, d: number, h: number, min = 0) => new Date(Date.UTC(y, m, d, h - CDMX_OFFSET_H, min));

const DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** "martes 9 de diciembre, 11:30" (hora de CDMX) */
export function slotLabel(startIso: string): string {
  const l = toLocal(new Date(startIso));
  const hh = l.getUTCHours();
  const mm = String(l.getUTCMinutes()).padStart(2, '0');
  return `${DAYS[l.getUTCDay()]} ${l.getUTCDate()} de ${MONTHS[l.getUTCMonth()]}, ${hh}:${mm}`;
}

/** "lunes 7 de diciembre a las 10:00" (hora de CDMX), para frases completas */
export function slotWhen(startIso: string): string {
  const l = toLocal(new Date(startIso));
  const hh = l.getUTCHours();
  const mm = String(l.getUTCMinutes()).padStart(2, '0');
  return `${DAYS[l.getUTCDay()]} ${l.getUTCDate()} de ${MONTHS[l.getUTCMonth()]} a la${hh === 1 ? '' : 's'} ${hh}:${mm}`;
}

/** Todos los horarios libres de 30 min en los proximos dias habiles */
export function freeSlots(now: Date, busy: BusyRange[]): Slot[] {
  const earliest = now.getTime() + MIN_NOTICE_HOURS * HOUR;
  const busyMs = busy.map(b => [new Date(b.start).getTime(), new Date(b.end).getTime()] as const);
  const out: Slot[] = [];
  const today = toLocal(now);
  let businessDays = 0;
  for (let i = 0; businessDays < AGENDA_BUSINESS_DAYS && i < 14; i++) {
    const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + i));
    const dow = day.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    businessDays++;
    for (let h = AGENDA_START_HOUR; h < AGENDA_END_HOUR; h += MEETING_MINUTES / 60) {
      const start = fromLocal(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), Math.floor(h), (h % 1) * 60);
      const s = start.getTime();
      const e = s + MEETING_MINUTES * MIN;
      if (s < earliest) continue;
      if (busyMs.some(([bs, be]) => s < be && e > bs)) continue;
      out.push({ start: start.toISOString(), end: new Date(e).toISOString(), label: slotLabel(start.toISOString()) });
    }
  }
  return out;
}

/**
 * Pocas opciones para ofrecer por WhatsApp: hasta 2 por dia (una en la
 * manana y otra en la tarde) en los primeros 3 dias con lugar.
 */
export function offerSlots(slots: Slot[], maxDays = 3): Slot[] {
  const byDay = new Map<string, Slot[]>();
  for (const s of slots) {
    const key = toLocal(new Date(s.start)).toISOString().slice(0, 10);
    byDay.set(key, [...(byDay.get(key) ?? []), s]);
  }
  const out: Slot[] = [];
  for (const day of [...byDay.values()].slice(0, maxDays)) {
    const morning = day.find(s => toLocal(new Date(s.start)).getUTCHours() < 14);
    const afternoon = day.find(s => toLocal(new Date(s.start)).getUTCHours() >= 16)
      ?? day.find(s => toLocal(new Date(s.start)).getUTCHours() >= 14);
    for (const s of [morning, afternoon]) if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

/** El horario que eligio Vivi sigue libre y cumple las reglas */
export function pickValidSlot(startIso: string, now: Date, busy: BusyRange[]): Slot | null {
  if (!startIso) return null;
  const t = new Date(startIso).getTime();
  if (Number.isNaN(t)) return null;
  return freeSlots(now, busy).find(s => new Date(s.start).getTime() === t) ?? null;
}
