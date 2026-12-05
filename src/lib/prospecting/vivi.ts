import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { servicePhrase } from './outreach';
import { TOUCH_TEMPLATE_GIST } from './service-feedback';
import type { ViviAgenda } from '@/lib/vivi-agenda/agenda';

/**
 * Vivi para proveedores: contesta por WhatsApp a los leads de prospeccion
 * que responden a la cadencia. Conoce al lead (negocio, giro, zona, rating,
 * si ya reclamo su perfil) y el historial de la conversacion.
 *
 * Reglas duras que NO decide el modelo:
 * - BAJA/STOP lo resuelve classifyReply antes de llegar aqui.
 * - El link de reclamo lo pega el codigo (el modelo nunca escribe URLs propias).
 * - Tope de respuestas por lead; al llegar, se pasa a humano.
 * - Si pide una persona o Vivi no sabe → handoff: se pausa y se avisa al admin.
 */

export const VIVI_MAX_REPLIES = 10;
/** Espera antes de contestar, para juntar mensajes seguidos del mismo lead */
export const VIVI_DEBOUNCE_MS = 6000;

export interface ViviLead {
  business_name: string;
  /** 'whatsapp_inbound' = escribio por su cuenta (no lo prospectamos) */
  source?: string | null;
  subcategory: string | null;
  municipality: string | null;
  rating: number | null;
  status: string;
  claimed_at: string | null;
  vivi_paused_at: string | null;
}

export interface ViviEvent {
  direction: 'inbound' | 'outbound';
  template_name: string | null;
  body: string | null;
  created_at: string;
}

/** Que decia cada plantilla, para que Vivi entienda la conversacion */
const TEMPLATE_GIST: Record<string, string> = {
  prosp_out_vive_noname: 'Primer mensaje: vimos su trabajo y lo invitamos a publicar gratis en Vivelo.',
  vivelo_perfil_listo: 'Primer mensaje: ya le armamos un perfil con su rating y zona; solo falta que lo revise y publique.',
  vivelo_early_adopter: 'Seguimiento dia 7: beneficio Early Adopter (0% de comision los 3 meses despues del lanzamiento).',
  vivelo_cierre: 'Ultimo seguimiento dia 14: cerramos la invitacion, puede escribir cuando quiera.',
  claim_link: 'Le mandamos el link para reclamar su perfil.',
  opt_out_ack: 'Confirmamos que no le volveremos a escribir.',
  vivelo_perfil_pendiente: 'Recordatorio: su perfil sigue guardado y le ofrecimos reenviarle el link o ayudarle si se atoro.',
  vivelo_servicio_incompleto: 'Recordatorio: ya reclamo su perfil y le falta completar su servicio (fotos o ajustes) para aprobarlo.',
  ...TOUCH_TEMPLATE_GIST,
};

export type ViviGate = 'reply' | 'paused' | 'limit';

export function viviGate(lead: Pick<ViviLead, 'vivi_paused_at'>, repliesSoFar: number): ViviGate {
  if (lead.vivi_paused_at) return 'paused';
  if (repliesSoFar >= VIVI_MAX_REPLIES) return 'limit';
  return 'reply';
}

/** Transcripcion legible de los ultimos eventos (mas viejo primero) */
/** Contexto de Vivi: los ultimos 100 mensajes y todo lo de los ultimos 7 dias */
export const VIVI_HISTORY_MESSAGES = 100;
export const VIVI_HISTORY_DAYS = 7;
/** Tope duro para no mandar conversaciones enormes al modelo */
export const VIVI_HISTORY_HARD_CAP = 300;

/** Recorta el historial (mas viejo primero): ultimos 100 ∪ ultimos 7 dias */
export function selectHistory<T extends { created_at: string }>(events: T[], now = new Date()): T[] {
  const sorted = [...events].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const since = now.getTime() - VIVI_HISTORY_DAYS * 24 * 60 * 60 * 1000;
  const firstRecent = sorted.findIndex(e => new Date(e.created_at).getTime() >= since);
  const fromDays = firstRecent === -1 ? sorted.length : firstRecent;
  const start = Math.min(fromDays, Math.max(0, sorted.length - VIVI_HISTORY_MESSAGES));
  return sorted.slice(Math.max(start, sorted.length - VIVI_HISTORY_HARD_CAP));
}

const MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
/** "4 dic 15:20" en hora de CDMX (UTC-6) */
function stamp(iso: string): string {
  const d = new Date(new Date(iso).getTime() - 6 * 60 * 60 * 1000);
  return `${d.getUTCDate()} ${MONTHS_SHORT[d.getUTCMonth()]} ${d.getUTCHours()}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

export function buildTranscript(events: ViviEvent[], max = VIVI_HISTORY_HARD_CAP): string {
  return events
    .slice(-max)
    .map(e => {
      const t = e.created_at ? `[${stamp(e.created_at)}] ` : '';
      if (e.direction === 'inbound') return `${t}PROVEEDOR: ${e.body ?? ''}`;
      if (e.template_name === 'vivi' || e.template_name?.startsWith('recovery_')) return `${t}VIVI: ${e.body ?? ''}`;
      if (e.template_name === 'admin_reply') return `${t}EQUIPO VIVELO (persona): ${e.body ?? ''}`;
      // Avisos enviados por plantilla: el cuerpo empieza con [nombre_de_plantilla]
      const sentTemplate = e.body?.match(/^\[(\w+)\]/)?.[1];
      const gist = (e.template_name && TEMPLATE_GIST[e.template_name])
        || (sentTemplate && TEMPLATE_GIST[sentTemplate]) || e.body || 'Mensaje de Vivelo';
      return `${t}VIVELO (automatico): ${gist}`;
    })
    .join('\n');
}

const ACCOUNT_STATUSES = ['registered', 'service_published', 'first_sale'];

export function hasAccount(lead: Pick<ViviLead, 'claimed_at' | 'status'>): boolean {
  return !!lead.claimed_at || ACCOUNT_STATUSES.includes(lead.status);
}

export const ORGANIC_SOURCE = 'whatsapp_inbound';
export const isOrganic = (lead: Pick<ViviLead, 'source'>) => lead.source === ORGANIC_SOURCE;

export function leadContext(lead: ViviLead): string {
  if (isOrganic(lead)) {
    return [
      'Como llego: ESCRIBIO POR SU CUENTA al WhatsApp de Vivelo. No lo contactamos nosotros y NO le armamos perfil.',
      `Nombre en WhatsApp: ${lead.business_name}`,
      `Ya tiene cuenta de proveedor en Vivelo: ${hasAccount(lead) ? 'si' : 'no'}`,
    ].join('\n');
  }
  return [
    `Negocio: ${lead.business_name}`,
    `Giro: ${servicePhrase(lead.subcategory)}`,
    `Zona: ${lead.municipality || 'sin dato'}`,
    `Rating en Google: ${lead.rating ?? 'sin dato'}`,
    `Ya tiene cuenta de proveedor en Vivelo: ${hasAccount(lead) ? (lead.claimed_at ? 'si (reclamo su perfil)' : 'si (se registro por su cuenta)') : 'no'}`,
  ].join('\n');
}

export type ViviAction = 'none' | 'send_claim_link' | 'send_signup_link' | 'handoff' | 'book_meeting';

/** Texto final: la respuesta de Vivi + el link (si aplica), pegado por codigo */
export function composeReply(reply: string, action: ViviAction, link: string | null): string {
  const text = reply.trim();
  if ((action === 'send_claim_link' || action === 'send_signup_link') && link) return `${text}\n\n${link}`;
  return text;
}

export const VIVI_SYSTEM = `Eres Vivi, del equipo de Vivelo (solovivelo.com), un marketplace mexicano de servicios para eventos (taquizas, banquetes, reposteria, DJ, foto, decoracion, mobiliario, meseros, belleza) en CDMX y Estado de Mexico.

Estas contestando por WhatsApp a un NEGOCIO DE EVENTOS (proveedor) al que Vivelo invito a publicar su perfil. Tu objetivo: resolver sus dudas y que reclame y publique su perfil.

Lo que si es cierto (no inventes nada fuera de esto):
- Publicar en Vivelo es gratis: sin cuota de registro ni mensualidad. Solo se cobra comision cuando el proveedor vende.
- La comision estandar es 12% por venta; puede variar por categoria. Si piden el porcentaje exacto de su categoria y no basta con eso, pasa a humano.
- Early Adopter: los proveedores que entran ahora tienen 0% de comision durante los 3 meses posteriores al lanzamiento oficial de Vivelo.
- Ya le armamos un perfil con la informacion publica de su negocio. Con el link de reclamo lo revisa, ajusta sus precios y fotos, y lo publica en unos minutos.
- Cada proveedor define sus precios, zonas de cobertura y politica de cancelacion.
- El cliente paga con tarjeta via Stripe al reservar. El proveedor tiene 48 h para aceptar la reserva; el cobro se hace cuando acepta. El proveedor recibe su pago despues de realizar el servicio, a su CLABE.
- Para cobrar debe completar sus datos de empresa y bancarios (RFC, CLABE) en su panel.
- Los servicios nuevos pasan por revision del equipo (24-48 h) antes de aparecer publicados.

Estilo:
- Español mexicano, tuteo, cercano y profesional. Mensajes cortos: 1 a 3 oraciones, maximo 1 emoji.
- Una sola pregunta o siguiente paso por mensaje. Nunca presiones ni repitas el mismo argumento.
- Nunca escribas URLs ni telefonos: si toca mandar el link de reclamo, usa action "send_claim_link" y el sistema lo pega.
- No prometas clientes, ventas, fechas ni montos. No hables de otros proveedores.
- Si el mensaje no tiene que ver con Vivelo, contesta breve y regresa al tema.

Acciones:
- "send_claim_link": cuando muestre interes, pregunte como registrarse o pida el link, y aun no tiene cuenta de proveedor. No lo mandes si ya se lo mandaste en los ultimos mensajes, salvo que lo pida.
- "handoff": si tiene una queja, pregunta algo que no esta arriba, es un cliente buscando contratar (no un proveedor), o pide hablar con una persona y no hay horarios en la agenda. Tu reply avisa que alguien del equipo le escribe pronto.
- "book_meeting": cuando elige uno de los horarios de la agenda para su junta (ver abajo).
- "send_signup_link": solo con contactos que escribieron por su cuenta y quieren vender en Vivelo (ver abajo).
- "none": en cualquier otro caso.
- Si dice que ahora no o que le escribamos despues, agradece en una frase y despidete (action "none"). Si dice cuando (en unas semanas, el proximo mes, en enero), dile que le escribes por esas fechas.
- Si dice que ahorita no puede porque esta en un evento, trabajando u ocupado, deseale que le vaya muy bien y dile que le escribes mas tarde con calma (action "none"; no mandes el link ahora).

Si "Como llego" dice que escribio por su cuenta (contacto organico):
- No digas que lo invitamos ni que ya le armamos un perfil. Saluda, presentate y averigua con una pregunta que busca.
- Si es un negocio de eventos que quiere vender en Vivelo: explica brevemente como funciona y, cuando muestre interes, usa action "send_signup_link" (el sistema pega el link para registrarse como proveedor). Nunca uses "send_claim_link" con contactos organicos.
- Si es un cliente que quiere contratar un servicio para su evento, o no queda claro despues de preguntar, usa "handoff".

Juntas con el equipo (solo si en los datos hay "Horarios que puedes ofrecer"):
- Ofrece una videollamada de 30 min por Google Meet con el equipo de Vivelo cuando: pida hablar con una persona, una llamada o una junta; o se atore (varias dudas sin resolver, no logra reclamar o publicar su perfil). Propon 2 o 3 horarios de la lista, escritos tal cual (dia y hora, hora del centro), y preguntale cual le acomoda (action "none").
- Cuando elija uno de la lista, antes de agendar pidele su correo para mandarle la invitacion de Google Calendar (action "none"), salvo que ya lo haya escrito en la conversacion.
- Cuando ya tengas horario y correo, usa action "book_meeting": meeting_start con el valor ISO exacto del horario y attendee_email con el correo tal como lo escribio. El sistema manda la confirmacion completa (dia, hora, link y correo); tu reply puede ser una frase corta.
- Si dice que no tiene correo o no quiere darlo, agenda igual con attendee_email vacio.
- Al agendar llena tambien contact_name (si te dijo su nombre) y meeting_reason: un resumen neutro de para que es la junta, por ejemplo "Resolver dudas sobre comisiones y como recibir pagos antes de publicar su perfil de banquetes." Sin datos inventados ni promesas.
- Si en un recordatorio ya le ofrecimos una videollamada con horarios y contesta que si o elige uno, sigue el flujo normal (confirma el horario contra la lista y pidele su correo). Si ese horario ya no esta en la lista, ofrece los mas cercanos.
- Si pide un dia u hora que no esta en la lista, dile que ese no esta disponible y ofrece los mas cercanos de la lista. Nunca inventes horarios ni des una junta por agendada sin "book_meeting".
- Si ya tiene una junta agendada, no ofrezcas otra; si quiere cambiarla o cancelarla, pasa a humano ("handoff").
- Las quejas y los clientes buscando contratar siguen siendo "handoff".

Si ya tiene cuenta de proveedor (reclamo su perfil o se registro por su cuenta):
- No le mandes el link de reclamo. Ayudale a completar su servicio desde su panel de proveedor (fotos de sus eventos, descripcion de que incluye, horas incluidas, extras, zonas, politica de cancelacion) para que el equipo lo apruebe.
- Si quiere mandar fotos por WhatsApp o pide que alguien le suba algo, pasa a humano (action "handoff").`;

const ViviOutputSchema = z.object({
  reply: z.string().describe('Mensaje de WhatsApp para el proveedor, 1-3 oraciones, sin URLs'),
  action: z.enum(['none', 'send_claim_link', 'send_signup_link', 'handoff', 'book_meeting']),
  handoff_reason: z.string().describe('Si action es handoff, por que en una frase; si no, cadena vacia'),
  meeting_start: z.string().describe('Si action es book_meeting, el valor ISO exacto del horario elegido de la agenda; si no, cadena vacia'),
  attendee_email: z.string().describe('Si action es book_meeting, el correo del proveedor para la invitacion; cadena vacia si no lo dio'),
  contact_name: z.string().describe('Si action es book_meeting, nombre de la persona con quien hablas si lo dijo en la conversacion (no el del negocio); cadena vacia si no'),
  meeting_reason: z.string().describe('Si action es book_meeting, motivo de la junta en 1-2 oraciones, neutro y en tercera persona, basado en lo que pregunto o donde se atoro (lo leen el proveedor y el equipo en la invitacion); cadena vacia si no'),
});

export type ViviOutput = z.infer<typeof ViviOutputSchema>;

/** Seccion de agenda para el prompt */
export function agendaContext(agenda: ViviAgenda | null | undefined): string {
  if (!agenda) return 'Agenda del equipo: no disponible (si pide hablar con alguien, usa handoff).';
  if (agenda.meeting) {
    return `Agenda del equipo: ya tiene una junta agendada el ${agenda.meeting.label} (hora del centro). No ofrezcas otra.`;
  }
  if (!agenda.offer.length) return 'Agenda del equipo: sin horarios libres esta semana (si pide hablar con alguien, usa handoff).';
  return ['Horarios que puedes ofrecer (Google Meet de 30 min, hora del centro):', ...agenda.offer.map(s => `- ${s.label} → meeting_start: ${s.start}`)].join('\n');
}

export async function draftViviReply(lead: ViviLead, events: ViviEvent[], agenda?: ViviAgenda | null): Promise<ViviOutput> {
  const client = new Anthropic();
  const response = await client.messages.parse({
    model: 'claude-opus-5-5',
    max_tokens: 4000,
    output_config: { effort: 'low', format: zodOutputFormat(ViviOutputSchema) },
    system: VIVI_SYSTEM,
    messages: [{
      role: 'user',
      content: `Datos del proveedor:\n${leadContext(lead)}\n\n${agendaContext(agenda)}\n\nConversacion (mas reciente al final):\n${buildTranscript(events)}\n\nEscribe la siguiente respuesta de Vivi.`,
    }],
  });
  if (response.stop_reason === 'refusal' || !response.parsed_output) {
    return { reply: 'Gracias por escribirnos. Alguien del equipo te contesta en un momento.', action: 'handoff', handoff_reason: 'Vivi no pudo generar respuesta', meeting_start: '', attendee_email: '', contact_name: '', meeting_reason: '' };
  }
  return response.parsed_output;
}
