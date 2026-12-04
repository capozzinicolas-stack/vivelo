/**
 * Mensajes de WhatsApp para proveedores que vinieron de prospeccion, cuando
 * la ventana de 24 h esta abierta (texto libre por el numero de Kapso):
 *
 *   claimed      reclamo su perfil → gracias + que falta para activarlo
 *   created      registro un servicio nuevo → gracias + evaluacion de mejoras
 *   resubmitted  reenvio su servicio tras ajustes → gracias, lo revisamos
 *
 * Funciones puras. La evaluacion es una lista fija de revisiones (no IA) para
 * que nunca invente nada sobre el servicio.
 */

export type TouchKind = 'claimed' | 'created' | 'resubmitted';

/** template_name con el que se guarda cada mensaje en lead_outreach_events */
export const TOUCH_EVENT: Record<TouchKind, string> = {
  claimed: 'touch_claimed',
  created: 'touch_service_created',
  resubmitted: 'touch_service_resubmitted',
};

/** Texto libre solo si el proveedor escribio hace menos de esto (Meta da 24 h) */
export const TOUCH_WINDOW_HOURS = 23;

export function touchWindowOpen(lastInboundAt: string | null, now: Date): boolean {
  return !!lastInboundAt && now.getTime() - new Date(lastInboundAt).getTime() < TOUCH_WINDOW_HOURS * 60 * 60 * 1000;
}

export interface FeedbackService {
  title: string;
  description: string | null;
  price_unit: string;
  base_event_hours: number | null;
  images: string[] | null;
  zones: string[] | null;
  cancellation_policy_id: string | null;
  extrasCount: number;
}

export interface Improvement {
  key: 'photos' | 'more_photos' | 'description' | 'hours' | 'extras' | 'zones' | 'cancellation';
  text: string;
}

/** Que le falta al servicio, de lo mas importante a lo menos. */
export function evaluateService(s: FeedbackService): Improvement[] {
  const out: Improvement[] = [];
  const photos = s.images?.length ?? 0;
  if (photos === 0) {
    out.push({ key: 'photos', text: 'Agrega de 4 a 6 fotos de tus eventos: es lo primero que ven los clientes y lo que necesitamos para aprobarlo.' });
  } else if (photos < 4) {
    out.push({ key: 'more_photos', text: `Tienes ${photos} foto${photos === 1 ? '' : 's'}; con 4 a 6 tu servicio luce mucho más.` });
  }
  if ((s.description?.trim().length ?? 0) < 150) {
    out.push({ key: 'description', text: 'Cuenta en la descripción qué incluye tu paquete: equipo, personal, qué llevas y cómo trabajas.' });
  }
  if (s.price_unit === 'por evento' && !s.base_event_hours) {
    out.push({ key: 'hours', text: 'Indica cuántas horas incluye tu precio por evento, así el cliente sabe exactamente qué contrata.' });
  }
  if (s.extrasCount === 0) {
    out.push({ key: 'extras', text: 'Suma extras (hora adicional, equipo especial, personal extra): suben el valor de cada reserva.' });
  }
  if ((s.zones?.length ?? 0) <= 1) {
    out.push({ key: 'zones', text: 'Si te mueves a más zonas, agrégalas para aparecer en más búsquedas.' });
  }
  if (!s.cancellation_policy_id) {
    out.push({ key: 'cancellation', text: 'Elige tu política de cancelación para que el cliente reserve con confianza.' });
  }
  return out;
}

export const MAX_TIPS = 3;

function tipsBlock(items: Improvement[]): string {
  return items.slice(0, MAX_TIPS).map((it, i) => `${i + 1}. ${it.text}`).join('\n');
}

function firstName(fullName: string | null | undefined): string {
  const n = fullName?.trim().split(/\s+/)[0];
  return n ? `, ${n}` : '';
}

export interface TouchInput {
  kind: TouchKind;
  providerName: string | null;
  businessName: string | null;
  service: FeedbackService;
  panelUrl: string;
}

/** Mensaje final, en tono de Vivi: cercano, agradecido y con pasos claros. */
export function touchMessage(t: TouchInput): string {
  const tips = evaluateService(t.service);
  const hi = firstName(t.providerName);
  const title = t.service.title.trim();

  if (t.kind === 'resubmitted') {
    return `¡Gracias por hacer los ajustes a "${title}"${hi}! 🙌 Ya lo estamos revisando otra vez y te avisamos en cuanto quede publicado.\n\nSi tienes cualquier duda, aquí estoy.`;
  }

  const intro = t.kind === 'claimed'
    ? `¡Gracias por reclamar tu perfil${t.businessName ? ` de ${t.businessName.trim()}` : ''}${hi}! 🎉 Tu servicio "${title}" ya quedó registrado y el equipo lo revisa en 24 a 48 h. En cuanto lo aprobemos tu cuenta queda activa y empiezas a aparecer en Vivelo.`
    : `¡Gracias por registrar tu servicio "${title}"${hi}! 🙌 Ya está en revisión con el equipo (24 a 48 h) y te avisamos en cuanto quede publicado.`;

  if (!tips.length) {
    return `${intro}\n\nLo revisé y se ve muy completo 👌 Si quieres ajustar algo, lo haces desde tu panel:\n${t.panelUrl}`;
  }
  const lead = t.kind === 'claimed' ? 'Para activarlo más rápido y que destaque, te recomiendo:' : 'Le eché un ojo y estas mejoras harán que destaque:';
  return `${intro}\n\n${lead}\n${tipsBlock(tips)}\n\nTodo lo haces desde tu panel:\n${t.panelUrl}\n\nSi te atoras en algo, escríbeme aquí y te ayudo.`;
}
