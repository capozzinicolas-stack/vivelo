/**
 * Recordatorios para leads que se quedaron a medias. Funciones puras.
 *
 *   claim    abrio su link (o se lo mandamos) y no reclamo su perfil; o solo
 *            contesto su respuesta automatica y nunca le llego el link
 *   publish  reclamo su perfil pero su servicio no esta listo para aprobarse
 *            (sin fotos o con ajustes pedidos por el equipo)
 *
 * Maximo 2 recordatorios por etapa. Con la ventana de 24 h abierta (el lead
 * escribio hace poco) va texto libre, cercano y personal; fuera de ella solo
 * se puede usar una plantilla aprobada por Meta, y esas cuentan contra el
 * tope diario.
 */

import { servicePhrase } from './outreach';
import { slotWhen, type Slot } from '@/lib/vivi-agenda/slots';
import { templatesKillSwitchOff } from '@/lib/kapso-templates';
import type { TemplateMessage } from './outreach';

export type RecoveryFamily = 'claim' | 'publish';
export type RecoveryMode = 'text' | 'template';

export const RECOVERY_MAX_TOUCHES = 2;
/** Espera minima despues de la ultima actividad antes del primer recordatorio */
export const RECOVERY_FIRST_DELAY_HOURS = 3;
/** Espera entre el primer y el segundo recordatorio */
export const RECOVERY_SECOND_DELAY_DAYS = 3;
/** Primer recordatorio de "publish": un dia despues de reclamar (con margen para el cron diario) */
export const PUBLISH_FIRST_DELAY_HOURS = 20;
/** Texto libre solo si el lead escribio hace menos de esto (la ventana de Meta es 24 h) */
export const TEXT_WINDOW_HOURS = 22;
/**
 * Lead que dijo "estoy en un evento": seguimiento desde 1.5 h despues y hasta
 * 23.5 h (los crons corren 9:00 y 11:00 CDMX, asi siempre cae uno en medio).
 */
export const BUSY_MIN_HOURS = 1.5;
export const BUSY_WINDOW_HOURS = 23.5;

/**
 * Plantillas de Meta para recordatorios fuera de la ventana de 24 h.
 * publish es UTILITY (estado de la cuenta, sin tono promocional) para no caer
 * en el limite de mensajes de marketing por usuario; Meta recategorizo la
 * version anterior (vivelo_completa_perfil) a MARKETING.
 */
export const RECOVERY_TEMPLATES: Record<RecoveryFamily, string> = {
  claim: 'vivelo_perfil_pendiente',
  publish: 'vivelo_servicio_incompleto',
};

/** template_name con el que se guardan los recordatorios de texto libre */
export const RECOVERY_TEXT_EVENT: Record<RecoveryFamily, string> = {
  claim: 'recovery_claim',
  publish: 'recovery_publish',
};

const AUTO_REPLY_PATTERNS = [
  /gracias por (comunicarte|comunicarse|escribirnos|escribir|contactarnos|tu mensaje|su mensaje)/,
  /como (podemos|te podemos|le podemos) ayudar/,
  /responderemos|te responderemos|a la brevedad|en breve te|en breve le|en un momento te/,
  /bienvenid[oa@]/,
  /(proporcionanos|compartenos|nos puedes ayudar con) la siguiente informacion/,
  /fecha (prevista )?(de|para) tu evento|tipo de evento:/,
  /horario de atencion|fuera de horario/,
];

/**
 * ¿Es la respuesta automatica del WhatsApp Business del negocio? (saludo de
 * bienvenida, "gracias por comunicarte", formulario de fecha/tipo de evento).
 * Esas no las leyo una persona: el lead sigue sin conocer su link.
 */
export function isAutoReply(text: string | null | undefined): boolean {
  if (!text) return false;
  const t = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return AUTO_REPLY_PATTERNS.some(r => r.test(t));
}

/** Familia de un evento saliente, si es un recordatorio */
export function recoveryFamilyOf(templateName: string | null): RecoveryFamily | null {
  if (!templateName) return null;
  for (const f of ['claim', 'publish'] as RecoveryFamily[]) {
    if (templateName === RECOVERY_TEMPLATES[f] || templateName === RECOVERY_TEXT_EVENT[f]) return f;
  }
  return null;
}

export function isRecoveryEvent(templateName: string | null): boolean {
  return recoveryFamilyOf(templateName) !== null;
}

export interface RecoveryLead {
  status: string;
  business_name: string;
  subcategory: string | null;
  outreach_step: number;
  opt_out_at: string | null;
  vivi_paused_at: string | null;
  last_inbound_at: string | null;
  last_contacted_at: string | null;
  claim_token: string | null;
  claim_opened_at: string | null;
  claimed_at: string | null;
  profile_id: string | null;
}

export interface RecoveryContext {
  /** Recordatorios ya entregados (no fallidos), mas viejo primero */
  touches: { family: RecoveryFamily; at: string }[];
  /** Ultimo mensaje saliente de cualquier tipo */
  lastOutboundAt: string | null;
  /** Ultima vez que le mandamos el link de reclamo */
  linkSentAt: string | null;
  /** Todo lo que escribio el lead fue respuesta automatica de su negocio */
  onlyAutoReplies?: boolean;
  /** Su ultimo mensaje fue "ahorita no puedo / estoy en un evento" */
  busy?: { at: string; event: boolean } | null;
  /** Su ultimo mensaje fue "escribanme en unas semanas / en enero": hasta cuando esperar */
  snooze?: { at: string; until: string } | null;
  /** Servicio del proveedor despues de reclamar; null si no aplica */
  service: { status: string; hasImages: boolean } | null;
  /** El proveedor ya tiene algun servicio activo */
  hasActiveService: boolean;
}

export type PublishReason = 'photos' | 'revision';

export interface RecoveryDecision {
  family: RecoveryFamily;
  /** 1 = primer recordatorio, 2 = segundo */
  touch: number;
  mode: RecoveryMode;
  /** Solo en "claim": abrio el link o solo se lo mandamos */
  opened?: boolean;
  /** Solo en "claim": nunca le mandamos el link (solo contesto su bot) */
  firstLink?: boolean;
  /** Solo en "publish": que le falta */
  reason?: PublishReason;
  /** Seguimiento a quien dijo que estaba ocupado; event = menciono un evento */
  busy?: { event: boolean };
  /** Le escribimos en la fecha que pidio ("en un par de semanas vemos") */
  callback?: boolean;
}

const HOUR_MS = 60 * 60 * 1000;
const ms = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : 0);

function inTextWindow(lead: Pick<RecoveryLead, 'last_inbound_at'>, now: Date): boolean {
  return !!lead.last_inbound_at && now.getTime() - ms(lead.last_inbound_at) < TEXT_WINDOW_HOURS * HOUR_MS;
}

/** Que le falta al servicio para aprobarse; null si ya no depende del proveedor */
export function publishReason(service: RecoveryContext['service']): PublishReason | null {
  if (!service) return null;
  if (service.status === 'needs_revision') return 'revision';
  if (['pending_review', 'draft'].includes(service.status) && !service.hasImages) return 'photos';
  return null;
}

/**
 * Siguiente recordatorio que toca, o null. No decide si hay tope o si el
 * envio esta prendido: eso lo hace el runner.
 */
export function recoveryDue(lead: RecoveryLead, ctx: RecoveryContext, now: Date): RecoveryDecision | null {
  if (lead.opt_out_at || lead.vivi_paused_at) return null;
  if (['opted_out', 'discarded', 'lost'].includes(lead.status)) return null;

  const t = now.getTime();
  // Pidio que le escribieramos mas adelante: nada hasta esa fecha, y entonces un mensaje
  if (ctx.snooze) {
    const until = ms(ctx.snooze.until);
    if (t < until) return null;
    const called = ctx.touches.some(x => ms(x.at) >= until);
    if (!called && !lead.claimed_at && lead.claim_token) {
      const done = ctx.touches.filter(x => x.family === 'claim').length;
      return {
        family: 'claim', touch: done + 1, mode: inTextWindow(lead, now) ? 'text' : 'template',
        opened: !!lead.claim_opened_at, callback: true,
      };
    }
  }
  // Dijo "ahorita no puedo": un solo texto antes de que cierre la ventana
  if (ctx.busy && !lead.claimed_at && !ctx.touches.some(x => x.family === 'claim' && ms(x.at) > ms(ctx.busy!.at))) {
    const since = t - ms(ctx.busy.at);
    const done = ctx.touches.filter(x => x.family === 'claim').length;
    if (lead.claim_token && !lead.claim_opened_at && done < RECOVERY_MAX_TOUCHES
      && since >= BUSY_MIN_HOURS * HOUR_MS && since < BUSY_WINDOW_HOURS * HOUR_MS
      && t - ms(ctx.lastOutboundAt) >= BUSY_MIN_HOURS * HOUR_MS) {
      return { family: 'claim', touch: done + 1, mode: 'text', opened: false, busy: { event: ctx.busy.event } };
    }
    if (since < BUSY_WINDOW_HOURS * HOUR_MS) return null; // aun no toca; no mezclar con el recordatorio normal
  }
  // Nunca encimar un recordatorio sobre una conversacion reciente
  if (t - ms(ctx.lastOutboundAt) < RECOVERY_FIRST_DELAY_HOURS * HOUR_MS) return null;
  if (lead.last_inbound_at && t - ms(lead.last_inbound_at) < RECOVERY_FIRST_DELAY_HOURS * HOUR_MS) return null;

  const mode: RecoveryMode = inTextWindow(lead, now) ? 'text' : 'template';

  // Etapa "publish": ya reclamo
  if (lead.claimed_at && lead.profile_id) {
    if (ctx.hasActiveService) return null;
    const reason = publishReason(ctx.service);
    if (!reason) return null;
    const done = ctx.touches.filter(x => x.family === 'publish');
    if (done.length >= RECOVERY_MAX_TOUCHES) return null;
    if (done.length === 0) {
      // Con la ventana abierta conviene no esperar al dia siguiente (texto gratis)
      const firstDelay = mode === 'text' ? RECOVERY_FIRST_DELAY_HOURS : PUBLISH_FIRST_DELAY_HOURS;
      if (t - ms(lead.claimed_at) < firstDelay * HOUR_MS) return null;
    } else if (t - ms(done[done.length - 1].at) < RECOVERY_SECOND_DELAY_DAYS * 24 * HOUR_MS) {
      return null;
    }
    return { family: 'publish', touch: done.length + 1, mode, reason };
  }
  if (lead.claimed_at) return null; // reclamando en este momento


  // Etapa "claim": hubo contacto real y ya tiene link
  const contacted = !!lead.last_contacted_at || !!lead.last_inbound_at;
  if (!contacted || !lead.claim_token) return null;
  const opened = !!lead.claim_opened_at;
  // Solo contesto su bot: Vivi le explico pero nunca le mando el link
  const firstLink = !opened && !ctx.linkSentAt;
  if (firstLink && !(lead.last_inbound_at && ctx.onlyAutoReplies)) return null;
  // Sin respuesta y con la cadencia aun corriendo: la cadencia se encarga
  if (!lead.last_inbound_at && lead.outreach_step < 3) return null;

  const done = ctx.touches.filter(x => x.family === 'claim');
  if (done.length >= RECOVERY_MAX_TOUCHES) return null;
  if (done.length === 0) {
    const lastActivity = Math.max(ms(lead.claim_opened_at), ms(ctx.linkSentAt), ms(lead.last_inbound_at));
    if (t - lastActivity < RECOVERY_FIRST_DELAY_HOURS * HOUR_MS) return null;
  } else if (t - ms(done[done.length - 1].at) < RECOVERY_SECOND_DELAY_DAYS * 24 * HOUR_MS) {
    return null;
  }
  return firstLink
    ? { family: 'claim', touch: done.length + 1, mode, opened, firstLink: true }
    : { family: 'claim', touch: done.length + 1, mode, opened };
}

/**
 * ¿Le ofrecemos una videollamada en el recordatorio? Solo con texto libre
 * (ventana abierta), si platico con nosotros de verdad (no solo su bot) y si
 * no tiene ya una junta agendada.
 */
export function shouldOfferMeeting(
  lead: Pick<RecoveryLead, 'last_inbound_at'>, d: RecoveryDecision, hasMeeting: boolean,
): boolean {
  return d.mode === 'text' && !d.firstLink && !!lead.last_inbound_at && !hasMeeting;
}

/** Dos horarios para ofrecer: el primero y otro de un dia distinto si hay */
export function meetingChoices(offer: Slot[]): Slot[] {
  if (offer.length < 2) return offer.slice(0, 1);
  const day = (s: Slot) => slotWhen(s.start).split(' a la')[0];
  const other = offer.find(s => day(s) !== day(offer[0])) ?? offer[1];
  return [offer[0], other];
}

/** Invitacion a una llamada corta con horarios reales del calendario */
export function meetingOfferLine(slots: Slot[]): string {
  if (!slots.length) return '';
  const when = slots.map(s => slotWhen(s.start));
  const options = when.length === 2 ? `el ${when[0]} o el ${when[1]}` : `el ${when[0]}`;
  return `Si prefieres, lo vemos juntos en una videollamada corta y te ayudo a dejarlo listo. ¿Te acomoda ${options}? (hora CDMX)`;
}

/** Nombre corto y natural del negocio para el saludo */
function negocio(lead: Pick<RecoveryLead, 'business_name'>): string {
  return lead.business_name.trim();
}

/**
 * Texto libre (ventana de 24 h abierta). Tono de Vivi: cercano, sin presion,
 * siempre con una salida facil ("si prefieres despues, perfecto").
 */
export function recoveryText(
  lead: Pick<RecoveryLead, 'business_name' | 'subcategory'>,
  d: RecoveryDecision,
  links: { claimUrl: string | null; panelUrl: string },
  meeting: Slot[] = [],
): string {
  const n = negocio(lead);
  const offer = meetingOfferLine(meeting);
  const call = offer ? `\n\n${offer}` : '';
  if (d.family === 'claim') {
    const link = links.claimUrl ? `\n\n${links.claimUrl}` : '';
    if (d.callback) {
      return `¡Hola! 😊 Quedamos en escribirte por estas fechas. El perfil de ${n} en Vivelo sigue guardado; cuando quieras lo revisas, ajustas tu precio y lo publicas en un par de minutos:${link}${call}\n\nSi prefieres dejarlo para otro momento, contéstame y lo movemos.`;
    }
    if (d.busy) {
      const hi = d.busy.event ? '¡Hola! ¿Cómo te fue en el evento? 🎉' : '¡Hola! Ya con más calma 😊';
      return `${hi} Te dejo el perfil que armamos para ${n} en Vivelo. Ahí lo revisas, ajustas tu precio y lo publicas en un par de minutos:${link}${call}\n\nNo pagas nada por publicar: solo una comisión cuando vendes. Si no te interesa, contéstame "no, gracias" y no te vuelvo a escribir.`;
    }
    if (d.touch === 1 && d.firstLink) {
      return `¡Hola! 😊 Como te contaba, ya armamos un perfil gratis para ${n} en Vivelo con la info pública de tu negocio. Aquí lo revisas, ajustas tu precio y lo publicas en un par de minutos:${link}${call}\n\nNo pagas nada por publicar: solo una comisión cuando vendes. Si no te interesa, contéstame "no, gracias" y no te vuelvo a escribir.`;
    }
    if (d.touch === 1 && d.opened) {
      return `¡Hola de nuevo! 😊 ¿Pudiste revisar el perfil que armamos para ${n}? Si algo no te convenció o te atoraste en algún paso, cuéntame y lo resolvemos juntos. Publicarlo toma un par de minutos:${link}${call}`;
    }
    if (d.touch === 1) {
      return `¡Hola! Te dejo otra vez el link de tu perfil por si se perdió entre tantos mensajes 🙌 Ahí lo revisas, ajustas tu precio y listo:${link}${call}\n\nCualquier duda, aquí estoy.`;
    }
    return `Solo paso a recordarte que el perfil de ${n} sigue guardado 😊 Cuando tengas un ratito lo publicas desde aquí:${link}${call}\n\nY si prefieres dejarlo para más adelante, también está perfecto.`;
  }

  if (d.reason === 'revision') {
    return d.touch === 1
      ? `¡Hola! 😊 El equipo revisó tu servicio de ${servicePhrase(lead.subcategory)} y dejó un par de ajustes para poder publicarlo. Los ves en tu panel:\n\n${links.panelUrl}${call}\n\nSi algo no queda claro, escríbeme y te ayudo.`
      : `¿Cómo vas con los ajustes de ${n}? Ya casi está 🙌 En cuanto los guardes lo volvemos a revisar:\n\n${links.panelUrl}${call}\n\nSi te atoraste, dime y lo vemos juntos.`;
  }
  return d.touch === 1
    ? `¡Qué gusto tenerte en Vivelo, ${n}! 🎉 Para aprobar tu servicio solo falta un detalle: unas fotos de tus eventos. Las agregas desde tu panel en un minuto:\n\n${links.panelUrl}${call}\n\n¿Te ayudo con algo?`
    : `¡Hola! 😊 Tu perfil de ${n} está a unas fotos de publicarse. Cuando puedas, súbelas aquí y lo revisamos enseguida:\n\n${links.panelUrl}${call}\n\nSi tienes cualquier duda, aquí estoy.`;
}

/** Plantilla para fuera de la ventana de 24 h */
export function recoveryTemplate(lead: Pick<RecoveryLead, 'business_name'>, d: RecoveryDecision): TemplateMessage {
  return {
    name: RECOVERY_TEMPLATES[d.family],
    language: 'es_MX',
    params: [{ name: 'nombre', value: 'equipo' }, { name: 'negocio', value: negocio(lead) }],
  };
}

/** Automatico: cada plantilla se usa cuando Meta la aprueba. 'false' en la env la apaga. */
export function recoveryTemplatesEnabled(): boolean {
  return !templatesKillSwitchOff('OUTREACH_RECOVERY_TEMPLATES');
}
