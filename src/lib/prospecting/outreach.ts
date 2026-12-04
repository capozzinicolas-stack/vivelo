/**
 * Cadencia de WhatsApp para leads de prospeccion. Funciones puras.
 *
 *   paso 1  dia 0   primer mensaje (perfil listo)
 *   paso 2  dia 7   Early Adopter
 *   paso 3  dia 14  cierre
 *   +7 dias sin respuesta → lead 'lost'
 *
 * Cualquier respuesta corta la cadencia. BAJA/STOP → opt-out definitivo.
 * Nada se envia sin aprobacion del admin (outreach_approved_at) y sin
 * OUTREACH_SEND_ENABLED=true.
 */

export const OUTREACH_STEPS = 3;
export const OUTREACH_INTERVAL_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * v1 = plantillas ya aprobadas por Meta (solo tiene el mensaje del dia 0).
 * v2 = plantillas nuevas (vivelo_perfil_listo / early_adopter / cierre),
 *      usar cuando Meta las apruebe.
 */
export type TemplateSet = 'v1' | 'v2';

export interface OutreachLead {
  id: string;
  business_name: string;
  subcategory: string | null;
  municipality: string | null;
  rating: number | null;
  phone_e164: string | null;
  status: string;
  outreach_step: number;
  outreach_approved_at: string | null;
  opt_out_at: string | null;
  last_inbound_at: string | null;
  last_contacted_at: string | null;
  next_action_at: string | null;
}

export interface TemplateMessage {
  name: string;
  language: string;
  /** Parametros nombrados del cuerpo, en orden */
  params: { name: string; value: string }[];
}

/** Como se nombra el giro dentro de "Vi tu trabajo de {{servicio}}" */
const SERVICE_PHRASE: Record<string, string> = {
  TAQUIZA: 'taquizas',
  CATERING_POR_TIEMPOS: 'banquetes',
  REPOSTERIA: 'mesas de dulces',
  GLOBOS_BACKDROPS: 'decoración con globos',
  SILLAS_MESAS: 'renta de mobiliario',
  CARPAS: 'renta de carpas',
  MESEROS: 'meseros para eventos',
  BARTENDER: 'coctelería para eventos',
  DJ: 'DJ',
  FOTOGRAFIA: 'fotografía',
};

export function servicePhrase(subcategory: string | null): string {
  return (subcategory && SERVICE_PHRASE[subcategory]) || 'servicios para eventos';
}

/** Saludo cuando no conocemos el nombre de la persona: "Hola equipo, …" */
const GREETING_NAME = 'equipo';

/**
 * Plantilla y parametros para el paso dado. null si el set no tiene
 * plantilla para ese paso (v1 solo cubre el dia 0).
 */
export function buildTemplateMessage(lead: OutreachLead, step: number, set: TemplateSet): TemplateMessage | null {
  const v1Day0: TemplateMessage = {
    name: 'prosp_out_vive_noname',
    language: 'es',
    params: [{ name: 'servicio', value: servicePhrase(lead.subcategory) }],
  };
  if (set === 'v1') return step === 1 ? v1Day0 : null;

  const negocio = lead.business_name.trim();
  if (step === 1) {
    // vivelo_perfil_listo muestra el rating; sin rating usamos la plantilla v1
    if (!lead.rating) return v1Day0;
    return {
      name: 'vivelo_perfil_listo',
      language: 'es_MX',
      params: [
        { name: 'nombre', value: GREETING_NAME },
        { name: 'negocio', value: negocio },
        { name: 'rating', value: String(lead.rating) },
        { name: 'zona', value: lead.municipality || 'tu zona' },
      ],
    };
  }
  if (step === 2) {
    return {
      name: 'vivelo_early_adopter',
      language: 'es_MX',
      params: [{ name: 'nombre', value: GREETING_NAME }, { name: 'negocio', value: negocio }],
    };
  }
  if (step === 3) {
    return {
      name: 'vivelo_cierre',
      language: 'es_MX',
      params: [{ name: 'nombre', value: GREETING_NAME }, { name: 'negocio', value: negocio }],
    };
  }
  return null;
}

/** Siguiente paso a enviar si el lead esta listo para recibirlo ahora; si no, null */
export function dueStep(lead: OutreachLead, now: Date): number | null {
  if (!lead.outreach_approved_at || lead.opt_out_at || lead.last_inbound_at) return null;
  if (!lead.phone_e164) return null;
  if (!['qualified', 'contacted'].includes(lead.status)) return null;
  if (lead.outreach_step >= OUTREACH_STEPS) return null;
  if (!lead.next_action_at || new Date(lead.next_action_at) > now) return null;
  return lead.outreach_step + 1;
}

/**
 * Errores de Meta que no se arreglan reintentando: el numero no recibe
 * WhatsApp (131026) o Meta no le entrega plantillas de marketing (130472).
 */
export function isPermanentSendError(error: string | null | undefined): boolean {
  return /^(131026|130472)\b/.test(String(error ?? '').trim());
}

/** Fallos permanentes tras los cuales dejamos de intentar ese numero */
export const MAX_PERMANENT_FAILURES = 2;

/** Ya se mando el cierre hace >= 7 dias y nunca respondio */
export function shouldMarkLost(lead: OutreachLead, now: Date): boolean {
  return lead.status === 'contacted'
    && lead.outreach_step >= OUTREACH_STEPS
    && !lead.last_inbound_at
    && !!lead.last_contacted_at
    && now.getTime() - new Date(lead.last_contacted_at).getTime() >= OUTREACH_INTERVAL_DAYS * DAY_MS;
}

/** Cambios al lead despues de enviar el paso `step` */
export function afterSendUpdate(step: number, touchCount: number, now: Date) {
  return {
    outreach_step: step,
    status: 'contacted',
    touch_count: touchCount + 1,
    last_channel: 'whatsapp',
    last_contacted_at: now.toISOString(),
    next_action_at: step < OUTREACH_STEPS ? new Date(now.getTime() + OUTREACH_INTERVAL_DAYS * DAY_MS).toISOString() : null,
  };
}

export type ReplyIntent = 'opt_out' | 'not_now' | 'later' | 'busy' | 'interested';

/**
 * "Ahorita estoy en un evento", "me agarras ocupada", "al rato lo checo":
 * le interesa pero no puede ahora. Se le escribe otra vez antes de que se
 * cierre la ventana de 24 h (ver recovery.ts).
 */
const BUSY_PATTERNS = [
  /\b(estoy|estamos|ando|andamos|me encuentro|nos encontramos)( trabajando)? en (un |una |el |la |pleno |plena )?(evento|servicio|boda|fiesta|montaje|chamba)/,
  /\bocupad[oa]s?\b/,
  /\bahorita no (puedo|podemos|me es posible|tengo tiempo)/,
  /\b(al rato|mas tarde|en un rato|luego|despues|en la noche|manana) (lo |te |le )?(checo|chequeo|reviso|veo|contesto|respondo|escribo|leo)\b/,
  /\b(lo |te |le )?(checo|chequeo|reviso|veo|contesto|respondo|escribo|leo) (al rato|mas tarde|en un rato|luego|despues|en la noche|manana)\b/,
  /\b(estoy|ando|voy) manejando\b/,
];

const DAY = 24 * 60 * 60 * 1000;

/**
 * "En un par de semanas vemos", "prefiero esperar", "escribanme en enero":
 * le interesa mas adelante. Devuelve cuando volver a escribirle, o null.
 */
export function laterUntil(text: string | null | undefined, at: Date): Date | null {
  if (!text) return null;
  const t = norm(text).replace(/\s+/g, ' ');
  const enero = /\benero\b/.test(t) && /(escrib|habl|vemos|platic|contact|busc|retom|chec|revis|hasta enero|para enero|a partir de enero)/.test(t);
  if (enero || /(despues|pasando) (de )?(las fiestas|navidad|diciembre|la temporada|temporada)|ano nuevo|el otro ano|el ano que (entra|viene)/.test(t)) {
    return nextJanuary(at);
  }
  if (/\b(proximo|siguiente) mes\b|\bmes que (entra|viene)\b|\ben un mes\b|\bpar de meses\b/.test(t)) return new Date(at.getTime() + 30 * DAY);
  if (/\b(par|un par) (de |se )?semanas\b|\ben (dos|2|unas|unas dos|un par de) semanas\b|\bquincena\b/.test(t)) return new Date(at.getTime() + 14 * DAY);
  if (/\b(proxima|siguiente) semana\b|\bsemana que (entra|viene)\b|\ben una semana\b/.test(t)) return new Date(at.getTime() + 7 * DAY);
  if (/\bprefiero esperar\b|\bmas adelante\b|\bmas delante\b|\b(ahorita|ahora) no (es|me es) (buen|el) momento\b|\btemporada (alta|de mucho trabajo)\b/.test(t)) {
    return new Date(at.getTime() + 14 * DAY);
  }
  return null;
}

/** El lead dice que ahora no puede (esta en un evento, ocupado) */
export function isBusyReply(text: string | null | undefined): boolean {
  if (!text) return false;
  const t = norm(text).replace(/\s+/g, ' ');
  return BUSY_PATTERNS.some(re => re.test(t));
}

/** Menciona que esta en un evento (para el saludo del seguimiento) */
export function mentionsEvent(text: string | null | undefined): boolean {
  return !!text && /\b(evento|boda|fiesta|servicio|montaje)\b/.test(norm(text));
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Clasifica la respuesta del lead (texto libre o boton de respuesta rapida) */
export function classifyReply(text: string): ReplyIntent {
  const t = norm(text).replace(/[.!¡¿?]+$/g, '').replace(/\s*,\s*/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(baja|stop|alto|cancelar|unsubscribe)\b/.test(t) || /\bdar(me)? de baja\b/.test(t) || /no me (vuelvan a )?(escriban|manden)/.test(t)) {
    return 'opt_out';
  }
  if (t.includes('ya no me interesa') || t === 'no me interesa' || t === 'no gracias') return 'opt_out';
  if (t === 'ahora no') return 'not_now';
  if (laterUntil(t, new Date())) return 'later';
  if (isBusyReply(t)) return 'busy';
  return 'interested';
}

/** Proximo 12 de enero (para "Escríbanme en enero" / "pasando las fiestas") */
export function nextJanuary(now: Date): Date {
  const year = now.getUTCMonth() === 0 && now.getUTCDate() < 12 ? now.getUTCFullYear() : now.getUTCFullYear() + 1;
  return new Date(Date.UTC(year, 0, 12, 17, 0, 0));
}

/** Texto libre (ventana de 24 h abierta) con el link para reclamar el perfil */
export function claimLinkReply(businessName: string, url: string): string {
  return `¡Gracias por responder! 🙌 Este es el perfil que armamos para ${businessName}. Revísalo, ajusta tu precio y publícalo en 2 minutos:\n\n${url}\n\nPublicar no cuesta nada: solo pagas comisión cuando vendes. Si tienes dudas, escríbeme aquí.`;
}

export const OPT_OUT_REPLY = 'Listo, no te volveremos a escribir. Si algún día quieres publicar tu negocio en Vivelo, aquí estamos. 🙏';

export function outreachSendEnabled(): boolean {
  return process.env.OUTREACH_SEND_ENABLED === 'true';
}

export function outreachTemplateSet(): TemplateSet {
  return process.env.OUTREACH_TEMPLATE_SET === 'v2' ? 'v2' : 'v1';
}

export function outreachDailyCap(): number {
  const n = Number(process.env.OUTREACH_DAILY_CAP);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 15;
}
