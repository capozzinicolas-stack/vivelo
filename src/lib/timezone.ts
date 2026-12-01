/**
 * Las fechas/horas de eventos se capturan en hora local de Mexico (CDMX).
 * Desde 2022 Mexico no tiene horario de verano: CDMX es UTC-06:00 todo el ano.
 * En Vercel el servidor corre en UTC, asi que `new Date('YYYY-MM-DDTHH:MM')`
 * interpretaria la hora como UTC y desfasaria 6h (REACTIVACION.md F17).
 */
export const MEXICO_CITY_UTC_OFFSET = '-06:00';

export function mexicoCityDateTime(eventDate: string, startTime?: string | null): Date {
  const hhmm = (startTime || '00:00').slice(0, 5);
  return new Date(`${eventDate}T${hhmm}:00${MEXICO_CITY_UTC_OFFSET}`);
}
