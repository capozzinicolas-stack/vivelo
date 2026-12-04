import type { TemplateMessage } from './outreach';

/**
 * Mensajes de WhatsApp para proveedores (numero de Kapso). Si la ventana de
 * 24 h esta abierta va texto libre; si esta cerrada, la plantilla aprobada
 * equivalente (cuando existe y OUTREACH_PROVIDER_TEMPLATES=true).
 *
 *   claimed            reclamo su perfil → gracias + que falta para activarlo
 *   created            registro un servicio nuevo → gracias + evaluacion de mejoras
 *   resubmitted        reenvio su servicio tras ajustes → gracias, lo revisamos
 *   approved           el equipo aprobo su servicio → ya esta publicado
 *   needs_revision     el equipo pidio ajustes → que corregir
 *   banking_verified / banking_rejected   datos bancarios del perfil
 *   fiscal_approved / fiscal_rejected     datos fiscales
 *   new_review         se aprobo una resena nueva de su servicio
 *
 * Funciones puras. La evaluacion es una lista fija de revisiones (no IA) para
 * que nunca invente nada sobre el servicio.
 */

export type TouchKind =
  | 'claimed' | 'created' | 'resubmitted' | 'approved' | 'needs_revision'
  | 'banking_verified' | 'banking_rejected' | 'fiscal_approved' | 'fiscal_rejected'
  | 'new_review';

/** template_name con el que se guarda cada mensaje en lead_outreach_events */
export const TOUCH_EVENT: Record<TouchKind, string> = {
  claimed: 'touch_claimed',
  created: 'touch_service_created',
  resubmitted: 'touch_service_resubmitted',
  approved: 'touch_service_approved',
  needs_revision: 'touch_service_needs_revision',
  banking_verified: 'touch_banking_verified',
  banking_rejected: 'touch_banking_rejected',
  fiscal_approved: 'touch_fiscal_approved',
  fiscal_rejected: 'touch_fiscal_rejected',
  new_review: 'touch_new_review',
};

/** Tipos que hablan de un servicio concreto (necesitan serviceId) */
export const SERVICE_KINDS: TouchKind[] = ['claimed', 'created', 'resubmitted', 'approved', 'needs_revision', 'new_review'];

/**
 * Cada cuanto se puede repetir un mismo aviso (por servicio, o por proveedor si
 * no es de servicio). null = una sola vez; 0 = sin limite.
 */
export const TOUCH_REPEAT_HOURS: Record<TouchKind, number | null> = {
  claimed: null, created: null, approved: null, banking_verified: null, fiscal_approved: null,
  resubmitted: 6, needs_revision: 6, banking_rejected: 6, fiscal_rejected: 6,
  new_review: 0,
};

export function providerTemplatesEnabled(): boolean {
  return process.env.OUTREACH_PROVIDER_TEMPLATES === 'true';
}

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

function bareFirstName(fullName: string | null | undefined): string | null {
  return fullName?.trim().split(/\s+/)[0] || null;
}

function firstName(fullName: string | null | undefined): string {
  const n = bareFirstName(fullName);
  return n ? `, ${n}` : '';
}

export interface TouchInput {
  kind: TouchKind;
  providerName: string | null;
  businessName: string | null;
  /** Requerido para los tipos de SERVICE_KINDS */
  service?: FeedbackService | null;
  /** Panel de servicios del proveedor */
  panelUrl: string;
  /** Pagina de datos fiscales y bancarios */
  paymentsUrl?: string;
  /** Notas del admin (ajustes pedidos o motivo de rechazo) */
  notes?: string | null;
  rating?: number | null;
  /** El proveedor ya tiene datos bancarios verificados */
  paymentsReady?: boolean;
}

/** Mensaje final, en tono de Vivi: cercano, agradecido y con pasos claros. */
export function touchMessage(t: TouchInput): string {
  const hi = firstName(t.providerName);
  const name = bareFirstName(t.providerName);
  const payments = t.paymentsUrl || t.panelUrl;
  const notes = t.notes?.trim();

  switch (t.kind) {
    case 'banking_verified':
      return `¡Listo${hi}! Validamos tus datos bancarios. Tu cuenta ya puede recibir los pagos de tus reservas 🙌`;
    case 'fiscal_approved':
      return `¡Listo${hi}! Validamos tus datos fiscales en Vivelo. Gracias por completarlos 🙌`;
    case 'banking_rejected':
    case 'fiscal_rejected': {
      const what = t.kind === 'banking_rejected' ? 'tus datos bancarios' : 'tus datos fiscales';
      return `Hola${name ? ` ${name}` : ''}, no pudimos validar ${what}${notes ? `: ${notes}` : '.'}\n\nLos puedes corregir aquí:\n${payments}\n\nSi tienes dudas, escríbeme y te ayudo.`;
    }
  }

  const service = t.service;
  if (!service) throw new Error(`touchMessage: ${t.kind} requiere service`);
  const title = service.title.trim();

  if (t.kind === 'approved') {
    const next = t.paymentsReady
      ? 'Tu cuenta ya está lista para recibir pagos.'
      : `Para recibir pagos solo falta un paso: agrega tu RFC y CLABE aquí:\n${payments}`;
    return `¡Buenas noticias${hi}! 🎉 Tu servicio "${title}" ya está publicado en Vivelo y los clientes ya pueden encontrarlo.\n\n${next}`;
  }
  if (t.kind === 'needs_revision') {
    return `Hola${name ? ` ${name}` : ''}, revisamos tu servicio "${title}" y necesita unos ajustes antes de publicarlo${notes ? `:\n\n${notes}` : '.'}\n\nLo corriges y lo reenvías a revisión desde tu panel:\n${t.panelUrl}\n\nSi te atoras, escríbeme aquí.`;
  }
  if (t.kind === 'new_review') {
    const stars = t.rating ? ` de ${t.rating} ★` : '';
    return `¡Tu servicio "${title}" recibió una reseña nueva${stars}${hi}! 🙌 Puedes verla en tu panel:\n${t.panelUrl}`;
  }

  const tips = evaluateService(service);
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

/** Lista corta de pendientes para meter en una plantilla (sin saltos de linea) */
export function pendingSummary(s: FeedbackService): string {
  const short: Record<Improvement['key'], string> = {
    photos: 'agregar fotos de tus eventos',
    more_photos: 'sumar más fotos',
    description: 'describir qué incluye',
    hours: 'indicar las horas incluidas',
    extras: 'agregar extras',
    zones: 'sumar zonas',
    cancellation: 'elegir tu política de cancelación',
  };
  const items = evaluateService(s).slice(0, MAX_TIPS).map(i => short[i.key]);
  if (!items.length) return 'ninguno, tu servicio se ve completo';
  if (items.length === 1) return items[0];
  return `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`;
}

/**
 * Plantilla de respaldo cuando la ventana de 24 h esta cerrada. null = ese
 * aviso no tiene plantilla (no se manda nada).
 */
export function touchTemplate(t: TouchInput): TemplateMessage | null {
  const nombre = bareFirstName(t.providerName) || 'equipo';
  const servicio = t.service?.title.trim().slice(0, 60) || '';
  const tpl = (name: string, params: Record<string, string>): TemplateMessage => ({
    name, language: 'es_MX', params: Object.entries(params).map(([n, value]) => ({ name: n, value })),
  });
  const oneLine = (v: string) => v.replace(/\s+/g, ' ').trim().slice(0, 200);

  switch (t.kind) {
    case 'created':
      return t.service ? tpl('vivelo_servicio_recibido', { nombre, servicio, pendientes: pendingSummary(t.service) }) : null;
    case 'approved':
      return t.service ? tpl('vivelo_perfil_publicado', { nombre, servicio }) : null;
    case 'needs_revision':
      return tpl('vivelo_servicio_incompleto', { nombre, negocio: t.businessName?.trim() || servicio || 'tu negocio' });
    case 'banking_verified':
      return tpl('vivelo_datos_validados', { nombre, datos: 'datos bancarios' });
    case 'fiscal_approved':
      return tpl('vivelo_datos_validados', { nombre, datos: 'datos fiscales' });
    case 'banking_rejected':
      return tpl('vivelo_datos_rechazados', { nombre, datos: 'datos bancarios', motivo: oneLine(t.notes || 'revisa que estén completos') });
    case 'fiscal_rejected':
      return tpl('vivelo_datos_rechazados', { nombre, datos: 'datos fiscales', motivo: oneLine(t.notes || 'revisa que estén completos') });
    case 'new_review':
      return t.service ? tpl('vivelo_nueva_resena', { nombre, servicio, estrellas: String(t.rating ?? '') || '5' }) : null;
    default:
      return null;
  }
}

/** Texto legible de una plantilla enviada, para el historial y para Vivi */
export const TOUCH_TEMPLATE_GIST: Record<string, string> = {
  vivelo_servicio_recibido: 'Plantilla: recibimos su servicio, lo revisamos en 24-48 h y le dijimos que le falta.',
  vivelo_perfil_publicado: 'Plantilla: su servicio ya esta publicado; falta agregar su CLABE para cobrar.',
  vivelo_datos_validados: 'Plantilla: validamos sus datos (bancarios o fiscales).',
  vivelo_datos_rechazados: 'Plantilla: no pudimos validar sus datos (bancarios o fiscales) y por que.',
  vivelo_nueva_resena: 'Plantilla: su servicio recibio una resena nueva.',
};
