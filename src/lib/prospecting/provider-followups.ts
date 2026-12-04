/**
 * Seguimiento a proveedores con servicios en "necesita ajustes" que se quedaron
 * quietos. Funciones puras (el cron vive en /api/cron/provider-no-service-reminder).
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Dias sin moverse antes del primer recordatorio */
export const NEEDS_REVISION_STALE_DAYS = 2;
/** Dias entre recordatorios */
export const NEEDS_REVISION_EVERY_DAYS = 7;
/** Maximo de avisos de ajustes por proveedor (incluye el aviso original del equipo) */
export const NEEDS_REVISION_MAX_TOUCHES = 3;

export interface RevisionService {
  id: string;
  provider_id: string;
  status: string;
  updated_at: string;
  admin_notes?: string | null;
}

/**
 * Un servicio por proveedor (el que lleva mas tiempo en ajustes) a quien ya le
 * toca recordatorio. `touches` = fechas de avisos de ajustes ya enviados por proveedor.
 */
export function pickStaleRevisions<T extends RevisionService>(
  services: T[],
  touches: Map<string, string[]>,
  now: Date
): T[] {
  const t = now.getTime();
  const oldest = new Map<string, T>();
  for (const s of services) {
    if (s.status !== 'needs_revision') continue;
    if (t - new Date(s.updated_at).getTime() < NEEDS_REVISION_STALE_DAYS * DAY_MS) continue;
    const cur = oldest.get(s.provider_id);
    if (!cur || s.updated_at < cur.updated_at) oldest.set(s.provider_id, s);
  }
  return [...oldest.values()].filter(s => {
    const sent = touches.get(s.provider_id) || [];
    if (sent.length >= NEEDS_REVISION_MAX_TOUCHES) return false;
    const last = sent.reduce((m, x) => Math.max(m, new Date(x).getTime()), 0);
    return t - last >= NEEDS_REVISION_EVERY_DAYS * DAY_MS;
  });
}
