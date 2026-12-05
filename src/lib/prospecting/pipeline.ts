/**
 * Pipeline tipo CRM de prospeccion. Funciones puras.
 *
 * A diferencia del embudo (que cuenta hasta donde llego cada lead), aqui
 * cada lead esta en UNA sola columna: la etapa mas avanzada a la que llego.
 * La etapa se calcula con hechos (mensajes, juntas, perfil, servicios,
 * reservas), no con provider_leads.status, que no avanza solo.
 */

import { isTestLead } from './funnel';

export type PipelineStage = 'contacted' | 'replied' | 'meeting' | 'claimed' | 'active' | 'sale' | 'closed';

export const PIPELINE_COLUMNS: { key: PipelineStage; label: string; hint: string }[] = [
  { key: 'contacted', label: 'Contactado', hint: 'Le escribimos y aun no contesta' },
  { key: 'replied', label: 'Respondio', hint: 'Esta conversando' },
  { key: 'meeting', label: 'Junta agendada', hint: 'Tiene videollamada con el equipo' },
  { key: 'claimed', label: 'Perfil reclamado', hint: 'Reclamo su perfil, sin servicio publicado' },
  { key: 'active', label: 'Servicio publicado', hint: 'Ya aparece en Vivelo' },
  { key: 'sale', label: 'Primera venta', hint: 'Tiene una reserva confirmada' },
];

export const CLOSED_STATUSES = ['lost', 'opted_out', 'discarded'];
const HOUR_MS = 60 * 60 * 1000;

export interface PipelineLead {
  id: string;
  business_name: string;
  status: string;
  source?: string | null;
  category: string | null;
  subcategory: string | null;
  municipality: string | null;
  touch_count: number;
  last_contacted_at: string | null;
  last_inbound_at: string | null;
  claim_opened_at: string | null;
  claimed_at: string | null;
  profile_id: string | null;
  opt_out_at: string | null;
  vivi_paused_at: string | null;
  vivi_pause_reason: string | null;
  next_action_at: string | null;
}

export interface PipelineFacts {
  /** Proxima junta agendada (o null) */
  meetingAt: string | null;
  /** Tuvo alguna junta agendada (aunque ya paso) */
  hadMeeting: boolean;
  hasActiveService: boolean;
  hasSale: boolean;
}

export interface PipelineCard {
  id: string;
  business: string;
  stage: PipelineStage;
  category: string | null;
  subcategory: string | null;
  municipality: string | null;
  organic: boolean;
  /** Ultima actividad (mensaje de ida o vuelta) */
  lastActivityAt: string | null;
  lastMessage: string | null;
  lastDirection: 'inbound' | 'outbound' | null;
  conversationId: string | null;
  flags: {
    needsHuman: boolean;
    viviPaused: boolean;
    windowOpen: boolean;
    openedLink: boolean;
    meetingAt: string | null;
    nextActionAt: string | null;
  };
  status: string;
}

export function isContacted(l: Pick<PipelineLead, 'touch_count' | 'last_contacted_at' | 'last_inbound_at'>): boolean {
  return l.touch_count > 0 || !!l.last_contacted_at || !!l.last_inbound_at;
}

/** Columna del lead: la etapa mas avanzada; los cerrados van aparte */
export function pipelineStage(l: PipelineLead, f: PipelineFacts): PipelineStage {
  const claimed = !!l.claimed_at || !!l.profile_id;
  if (f.hasSale && claimed) return 'sale';
  if (f.hasActiveService && claimed) return 'active';
  if (claimed) return 'claimed';
  if (l.opt_out_at || CLOSED_STATUSES.includes(l.status)) return 'closed';
  if (f.meetingAt || f.hadMeeting) return 'meeting';
  if (l.last_inbound_at) return 'replied';
  return 'contacted';
}

/** Vivi se pauso porque pidio ayuda humana (no porque un admin la apago) */
export function needsHuman(l: Pick<PipelineLead, 'vivi_paused_at' | 'vivi_pause_reason'>): boolean {
  return !!l.vivi_paused_at && /ayuda humana/i.test(l.vivi_pause_reason || '');
}

export function buildPipelineCard(
  l: PipelineLead,
  f: PipelineFacts,
  conv: { id: string; last_message_at: string | null; last_message_preview: string | null; last_direction: string | null } | null,
  now = new Date(),
): PipelineCard {
  const lastActivityAt = conv?.last_message_at
    ?? [l.last_inbound_at, l.last_contacted_at].filter(Boolean).sort().pop()
    ?? null;
  return {
    id: l.id,
    business: l.business_name,
    stage: pipelineStage(l, f),
    category: l.category,
    subcategory: l.subcategory,
    municipality: l.municipality,
    organic: l.source === 'whatsapp_inbound',
    lastActivityAt,
    lastMessage: conv?.last_message_preview ?? null,
    lastDirection: conv?.last_direction === 'inbound' || conv?.last_direction === 'outbound' ? conv.last_direction : null,
    conversationId: conv?.id ?? null,
    flags: {
      needsHuman: needsHuman(l),
      viviPaused: !!l.vivi_paused_at,
      windowOpen: !!l.last_inbound_at && now.getTime() - new Date(l.last_inbound_at).getTime() < 24 * HOUR_MS,
      openedLink: !!l.claim_opened_at,
      meetingAt: f.meetingAt,
      nextActionAt: l.next_action_at,
    },
    status: l.status,
  };
}

/** Tarjetas del pipeline: solo leads contactados, sin pruebas internas; mas reciente primero */
export function buildPipeline(
  leads: PipelineLead[],
  factsOf: (l: PipelineLead) => PipelineFacts,
  convOf: (l: PipelineLead) => Parameters<typeof buildPipelineCard>[2],
  now = new Date(),
): PipelineCard[] {
  return leads
    .filter(l => isContacted(l) && !isTestLead(l))
    .map(l => buildPipelineCard(l, factsOf(l), convOf(l), now))
    .sort((a, b) => (b.lastActivityAt || '').localeCompare(a.lastActivityAt || ''));
}

/** "hace 3 h", "hace 2 d" */
export function timeAgo(iso: string | null, now = new Date()): string {
  if (!iso) return '';
  const mins = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `hace ${mins} min`;
  const h = Math.round(mins / 60);
  if (h < 24) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} d`;
}

export interface TimelineItem {
  at: string;
  kind: 'inbound' | 'outbound' | 'meeting' | 'milestone';
  /** Quien lo mando (vivi, admin, sistema) o tipo de hito */
  who: string | null;
  text: string;
  failed?: boolean;
}

/** Quien mando un evento saliente segun su template_name */
export function outboundSource(templateName: string | null): string {
  if (!templateName) return 'sistema';
  if (templateName === 'vivi') return 'Vivi';
  if (templateName === 'opt_out_ack') return 'Baja';
  if (templateName.startsWith('touch_')) return 'Aviso';
  if (templateName === 'admin_reply') return 'Equipo';
  if (templateName.startsWith('recovery_') || templateName === 'vivelo_perfil_pendiente' || templateName === 'vivelo_servicio_incompleto') return 'Recordatorio';
  return 'Prospeccion';
}

/** Historial del lead: mensajes, juntas y hitos (abrio link, reclamo perfil), en orden */
export function buildTimeline(
  events: { direction: string; template_name: string | null; body: string | null; status: string; created_at: string }[],
  meetings: { starts_at: string; status: string; created_at: string }[],
  lead: { claim_opened_at: string | null; claimed_at: string | null },
): TimelineItem[] {
  const items: TimelineItem[] = events.map(e => e.direction === 'inbound'
    ? { at: e.created_at, kind: 'inbound', who: null, text: e.body || '(sin texto)' }
    : { at: e.created_at, kind: 'outbound', who: outboundSource(e.template_name), text: e.body || e.template_name || '(sin texto)', failed: e.status === 'failed' });
  for (const m of meetings) {
    items.push({ at: m.created_at, kind: 'meeting', who: m.status, text: m.starts_at });
  }
  if (lead.claim_opened_at) items.push({ at: lead.claim_opened_at, kind: 'milestone', who: 'opened', text: 'Abrio su link de perfil' });
  if (lead.claimed_at) items.push({ at: lead.claimed_at, kind: 'milestone', who: 'claimed', text: 'Reclamo su perfil' });
  return items.sort((a, b) => a.at.localeCompare(b.at));
}
