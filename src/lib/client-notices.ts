import type { TemplateMessage } from '@/lib/prospecting/outreach';
import { formatEventDate, formatTime } from '@/lib/prospecting/service-feedback';
import { templatesKillSwitchOff } from '@/lib/kapso-templates';

/**
 * Avisos de WhatsApp al CLIENTE (numero de Kapso). Mirlo dejo de entregar en
 * jul-2026. Con clientes no llevamos registro de su ventana de 24 h, asi que
 * siempre va plantilla UTILITY aprobada. Funciones puras.
 *
 * Nunca mandamos los codigos de inicio/fin por WhatsApp: Meta rechaza
 * plantillas UTILITY con codigos, y el cliente los ve en su panel.
 */

export type ClientNoticeKind =
  | 'payment_authorized' | 'booking_confirmed' | 'booking_rejected' | 'booking_cancelled'
  | 'event_reminder' | 'event_today' | 'event_started' | 'booking_completed';

/** event_type de whatsapp_events (enum wa_event_type) con el que se registra */
export const CLIENT_EVENT_TYPE: Record<ClientNoticeKind, string> = {
  payment_authorized: 'client_payment_authorized',
  booking_confirmed: 'client_booking_confirmed',
  booking_rejected: 'client_booking_rejected',
  booking_cancelled: 'client_booking_cancelled',
  event_reminder: 'client_event_reminder',
  event_today: 'client_verification_codes',
  event_started: 'client_event_started',
  booking_completed: 'client_booking_completed',
};

/** Automatico: cada plantilla se usa cuando Meta la aprueba. 'false' en la env la apaga. */
export function clientTemplatesEnabled(): boolean {
  return !templatesKillSwitchOff('CLIENT_WA_TEMPLATES');
}

export interface ClientNoticeInput {
  kind: ClientNoticeKind;
  clientName: string | null;
  serviceTitle?: string | null;
  /** YYYY-MM-DD */
  eventDate?: string | null;
  startTime?: string | null;
  /** Total autorizado de la orden, en pesos */
  total?: number | null;
  refundAmount?: number | null;
  refundPercent?: number | null;
  /** La reserva cancelada aun no estaba confirmada: solo se libero la autorizacion */
  wasPending?: boolean;
}

export function formatMxn(amount: number): string {
  const decimals = Number.isInteger(amount) ? 0 : 2;
  return `$${amount.toLocaleString('es-MX', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })} MXN`;
}

function firstName(full: string | null | undefined): string {
  return full?.trim().split(/\s+/)[0] || 'hola';
}

export function refundSummary(n: ClientNoticeInput): string {
  if (n.wasPending) return 'no se hizo ningún cargo a tu tarjeta';
  if (n.refundAmount && n.refundAmount > 0) {
    return `${formatMxn(n.refundAmount)}${n.refundPercent ? ` (${n.refundPercent} %)` : ''}, que puede tardar unos días en reflejarse según tu banco`;
  }
  return 'sin reembolso, según la política de cancelación del servicio';
}

/** Plantilla para el aviso. null si faltan datos para armarla. */
export function clientNoticeTemplate(n: ClientNoticeInput): TemplateMessage | null {
  const nombre = firstName(n.clientName);
  const servicio = n.serviceTitle?.trim().slice(0, 60) || '';
  const fecha = formatEventDate(n.eventDate);
  const tpl = (name: string, params: Record<string, string>): TemplateMessage => ({
    name, language: 'es_MX', params: Object.entries(params).map(([k, value]) => ({ name: k, value })),
  });

  if (n.kind === 'payment_authorized') {
    return n.total ? tpl('vivelo_cliente_pago_autorizado', { nombre, monto: formatMxn(n.total) }) : null;
  }
  if (!servicio) return null;
  switch (n.kind) {
    case 'booking_confirmed':
      return tpl('vivelo_cliente_reserva_confirmada', { nombre, servicio, fecha });
    case 'booking_rejected':
      return tpl('vivelo_cliente_reserva_rechazada', { nombre, servicio, fecha });
    case 'booking_cancelled':
      return tpl('vivelo_cliente_reserva_cancelada', { nombre, servicio, reembolso: refundSummary(n) });
    case 'event_reminder':
      return tpl('vivelo_cliente_evento_manana', { nombre, servicio, fecha, hora: formatTime(n.startTime) || 'la hora acordada' });
    case 'event_today':
      return tpl('vivelo_cliente_evento_hoy', { nombre, servicio });
    case 'event_started':
      return tpl('vivelo_cliente_servicio_iniciado', { nombre, servicio });
    case 'booking_completed':
      return tpl('vivelo_cliente_servicio_completado', { nombre, servicio });
  }
}

/** Respuesta automatica cuando un cliente escribe al numero (ventana abierta) */
export const CLIENT_AUTOREPLY = 'Hola, gracias por escribir a Vivelo 👋 Por este número te enviamos los avisos de tus reservas. Ya le pasé tu mensaje al equipo y te contestan muy pronto. También puedes ver tus reservas en solovivelo.com/dashboard/cliente/reservas';
