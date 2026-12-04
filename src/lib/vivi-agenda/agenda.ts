import { randomUUID } from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { agendaBusy, createAgendaMeeting } from './google';
import { servicePhrase } from '@/lib/prospecting/outreach';
import { freeSlots, offerSlots, pickValidSlot, slotLabel, slotWhen, MEETING_MINUTES, type BusyRange, type Slot } from './slots';

/** Lo que Vivi sabe de la agenda en cada respuesta */
export interface ViviAgenda {
  /** Horarios que puede ofrecer (pocos) */
  offer: Slot[];
  /** Junta ya agendada con este proveedor, si hay */
  meeting: { label: string; meetUrl: string | null } | null;
  busy: BusyRange[];
}

const DAY = 24 * 60 * 60 * 1000;

/** null si el calendario no esta conectado o Google falla (Vivi pasa a humano como antes) */
export async function getViviAgenda(supabase: SupabaseClient, leadId: string, now = new Date()): Promise<ViviAgenda | null> {
  try {
    const busy = await agendaBusy(supabase, now, new Date(now.getTime() + 14 * DAY));
    if (!busy) return null;
    const { data: m } = await supabase.from('vivi_meetings')
      .select('starts_at, meet_url').eq('lead_id', leadId).eq('status', 'scheduled')
      .gt('starts_at', now.toISOString()).order('starts_at').limit(1).maybeSingle();
    return {
      offer: offerSlots(freeSlots(now, busy)),
      meeting: m ? { label: slotLabel(m.starts_at), meetUrl: m.meet_url } : null,
      busy,
    };
  } catch (err) {
    console.error('[ViviAgenda] No se pudo leer el calendario:', err);
    return null;
  }
}

/**
 * Correo para la invitacion: null si no dio, 'invalid' si lo escribio mal
 * (Vivi se lo vuelve a pedir en vez de agendar).
 */
export function normalizeEmail(raw: string | null | undefined): string | null | 'invalid' {
  const e = (raw ?? '').trim().toLowerCase().replace(/^mailto:/, '').replace(/[.,;]+$/, '');
  if (!e) return null;
  return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(e) ? e : 'invalid';
}

export type BookResult =
  | { ok: true; slot: Slot; meetUrl: string | null; invited: string | null }
  | { ok: false; reason: 'taken' | 'error'; error?: string };

export interface MeetingLead {
  id: string;
  business_name: string;
  phone_e164: string;
  subcategory?: string | null;
  municipality?: string | null;
}

export interface MeetingInfo {
  attendeeEmail?: string | null;
  /** Nombre de la persona, si lo dijo en la conversacion */
  contactName?: string | null;
  /** Motivo de la junta en 1-2 oraciones neutras (lo escribe Vivi) */
  reason?: string | null;
}

const clean = (s: string | null | undefined, max: number) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Titulo del evento (lo ven el proveedor y el equipo) */
export function meetingTitle(lead: Pick<MeetingLead, 'business_name'>): string {
  return `Vivelo × ${clean(lead.business_name, 80)} · videollamada`;
}

/**
 * Notas del evento. Las ve tambien el proveedor (es invitado), asi que solo
 * lleva informacion util para ambos: nada interno del equipo.
 */
export function meetingDescription(lead: MeetingLead, info: MeetingInfo): string {
  const giro = servicePhrase(lead.subcategory ?? null);
  const zona = clean(lead.municipality, 60);
  const contact = clean(info.contactName, 60);
  const reason = clean(info.reason, 400)
    || `Resolver dudas sobre cómo publicar ${clean(lead.business_name, 80)} en Vivelo y los siguientes pasos.`;
  return [
    `Videollamada de ${MEETING_MINUTES} min entre ${clean(lead.business_name, 80)} y el equipo de Vivelo.`,
    '',
    `Empresa: ${clean(lead.business_name, 80)}`,
    ...(contact ? [`Contacto: ${contact}`] : []),
    `Giro: ${giro}${zona ? ` · ${zona}` : ''}`,
    `WhatsApp: ${lead.phone_e164}`,
    ...(info.attendeeEmail ? [`Correo: ${info.attendeeEmail}`] : []),
    '',
    `Motivo: ${reason}`,
    '',
    'Sobre Vivelo: marketplace de servicios para eventos en CDMX y Estado de México. Los proveedores publican su perfil gratis y solo pagan comisión cuando venden.',
    '',
    'Agendada por Vivi (asistente de Vivelo) por WhatsApp. El link de Google Meet está en este evento.',
  ].join('\n');
}

export async function bookViviMeeting(
  supabase: SupabaseClient,
  lead: MeetingLead,
  startIso: string,
  agenda: ViviAgenda,
  info: MeetingInfo = {},
  now = new Date(),
): Promise<BookResult> {
  const attendeeEmail = info.attendeeEmail ?? null;
  const slot = pickValidSlot(startIso, now, agenda.busy);
  if (!slot) return { ok: false, reason: 'taken' };
  try {
    const { eventId, meetUrl } = await createAgendaMeeting(supabase, {
      start: slot.start,
      end: slot.end,
      summary: meetingTitle(lead),
      description: meetingDescription(lead, info),
      requestId: randomUUID(),
      attendeeEmail,
    });
    await supabase.from('vivi_meetings').insert({
      lead_id: lead.id, phone_e164: lead.phone_e164, business_name: lead.business_name,
      starts_at: slot.start, ends_at: slot.end, google_event_id: eventId, meet_url: meetUrl,
    });
    return { ok: true, slot, meetUrl, invited: attendeeEmail };
  } catch (err) {
    console.error('[ViviAgenda] No se pudo crear la junta:', err);
    return { ok: false, reason: 'error', error: (err as Error).message };
  }
}

/** Texto que se agrega a la respuesta de Vivi al confirmar */
export function meetingConfirmation(slot: Slot, meetUrl: string | null, invited: string | null = null): string {
  return [
    '¡Listo, quedó agendada! 🙌',
    '',
    `Nos vemos el ${slotWhen(slot.start)} (hora del centro) en una videollamada de ${MEETING_MINUTES} min con el equipo de Vivelo.`,
    ...(meetUrl ? ['', `Link de la llamada: ${meetUrl}`] : []),
    ...(invited ? ['', `Te mandé la invitación a ${invited} para que la tengas en tu calendario ✉️`] : []),
    '',
    'Si necesitas cambiar el horario, escríbeme por aquí.',
  ].join('\n');
}

/** Si el horario se ocupo mientras tanto */
export function slotTakenText(offer: Slot[]): string {
  const opts = offer.slice(0, 3).map(s => `• ${s.label}`).join('\n');
  return opts
    ? `Uy, ese horario se acaba de ocupar 😅 ¿Te funciona alguno de estos?\n${opts}`
    : 'Uy, ese horario se acaba de ocupar 😅 Alguien del equipo te escribe para buscar otro.';
}
