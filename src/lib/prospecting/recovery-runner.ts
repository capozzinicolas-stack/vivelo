import type { SupabaseClient } from '@supabase/supabase-js';
import { sendKapsoTemplate, sendKapsoText } from '@/lib/kapso';
import { isTemplateApproved } from '@/lib/kapso-templates';
import { claimUrl } from './claims';
import { agendaBusy } from '@/lib/vivi-agenda/google';
import { freeSlots, offerSlots, type Slot } from '@/lib/vivi-agenda/slots';
import { logEvent } from './outreach-runner';
import { outreachSendEnabled, isBusyReply, mentionsEvent, laterUntil } from './outreach';
import {
  recoveryDue, recoveryText, recoveryTemplate, recoveryFamilyOf, recoveryTemplatesEnabled, isAutoReply,
  shouldOfferMeeting, meetingChoices,
  RECOVERY_TEXT_EVENT, type RecoveryLead, type RecoveryContext, type RecoveryDecision,
} from './recovery';

/**
 * Lado servidor de los recordatorios (ver recovery.ts). Corre dentro del
 * cron diario de outreach, despues de la cadencia, con el tope que sobre.
 */

const COLUMNS = 'id, business_name, subcategory, phone_e164, status, outreach_step, opt_out_at, vivi_paused_at, last_inbound_at, last_contacted_at, claim_token, claim_opened_at, claimed_at, profile_id, claimed_service_id';

type Row = RecoveryLead & { id: string; phone_e164: string | null; claimed_service_id: string | null };

interface OutEvent { lead_id: string; template_name: string | null; body: string | null; status: string; created_at: string }

export interface RecoveryResult {
  leadId: string;
  business: string;
  family: RecoveryDecision['family'];
  touch: number;
  mode: RecoveryDecision['mode'];
  outcome: 'sent' | 'failed' | 'would_send' | 'no_template' | 'cap';
  error?: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function siteUrl(): string {
  return process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, '') || 'https://solovivelo.com';
}

/**
 * Si el ultimo mensaje real del lead (sin contar reacciones) fue "ahorita no
 * puedo / estoy en un evento", cuando lo dijo.
 */
export function lastBusyReply(inbound: { body: string | null; created_at: string }[]): RecoveryContext['busy'] {
  const real = inbound
    .filter(e => e.body && !/^Reacted with /.test(e.body))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const last = real[real.length - 1];
  return last && isBusyReply(last.body) && !laterUntil(last.body, new Date(last.created_at)) ? { at: last.created_at, event: mentionsEvent(last.body) } : null;
}

/**
 * Si el ultimo mensaje real del lead pidio que le escribieramos mas adelante
 * ("en un par de semanas vemos"), hasta cuando. Las reacciones no cuentan.
 */
export function lastLaterReply(inbound: { body: string | null; created_at: string }[]): RecoveryContext['snooze'] {
  const real = inbound
    .filter(e => e.body && !/^Reacted with /.test(e.body))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const last = real[real.length - 1];
  const until = last ? laterUntil(last.body, new Date(last.created_at)) : null;
  return until ? { at: last.created_at, until: until.toISOString() } : null;
}

/** Arma el contexto de cada lead a partir de sus mensajes salientes */
export function buildRecoveryContext(
  events: OutEvent[], service: RecoveryContext['service'], hasActiveService: boolean, inboundTexts: (string | null)[] = [],
  busy: RecoveryContext['busy'] = null,
  snooze: RecoveryContext['snooze'] = null,
): RecoveryContext {
  const ok = events.filter(e => e.status !== 'failed').sort((a, b) => a.created_at.localeCompare(b.created_at));
  const touches = ok.flatMap(e => {
    const family = recoveryFamilyOf(e.template_name);
    return family ? [{ family, at: e.created_at }] : [];
  });
  const withLink = ok.filter(e => e.body?.includes('/reclama/'));
  return {
    touches,
    lastOutboundAt: ok.length ? ok[ok.length - 1].created_at : null,
    linkSentAt: withLink.length ? withLink[withLink.length - 1].created_at : null,
    onlyAutoReplies: inboundTexts.length > 0 && inboundTexts.every(isAutoReply),
    busy,
    snooze,
    service,
    hasActiveService,
  };
}

/**
 * onlyText: solo recordatorios de texto libre (ventana de 24 h abierta; no
 * gastan tope). Lo usa el cron de la manana para alcanzar a quien escribio
 * despues del envio de las 11:00, antes de que se cierre su ventana.
 */
export async function processRecovery(
  supabase: SupabaseClient, capRemaining: number, now = new Date(), opts: { onlyText?: boolean } = {},
) {
  const enabled = outreachSendEnabled();
  const templatesOn = recoveryTemplatesEnabled();
  let remaining = capRemaining;

  const since = new Date(now.getTime() - 30 * DAY_MS).toISOString();
  const [claimRes, publishRes] = await Promise.all([
    supabase.from('provider_leads').select(COLUMNS)
      .not('claim_token', 'is', null).is('claimed_at', null).is('opt_out_at', null).is('vivi_paused_at', null)
      .not('status', 'in', '(opted_out,discarded,lost)')
      .or('last_inbound_at.not.is.null,claim_opened_at.not.is.null')
      .limit(200),
    supabase.from('provider_leads').select(COLUMNS)
      .not('claimed_at', 'is', null).not('profile_id', 'is', null).is('opt_out_at', null).is('vivi_paused_at', null)
      .gte('claimed_at', since)
      .limit(200),
  ]);
  if (claimRes.error || publishRes.error) {
    throw new Error(`No se pudieron leer los leads para recordatorios: ${(claimRes.error || publishRes.error)!.message}`);
  }
  const leads = [...(claimRes.data || []), ...(publishRes.data || [])] as Row[];
  if (!leads.length) return { enabled, results: [] as RecoveryResult[], remaining };

  const ids = leads.map(l => l.id);
  const serviceIds = leads.map(l => l.claimed_service_id).filter((x): x is string => !!x);
  const profileIds = leads.map(l => l.profile_id).filter((x): x is string => !!x);
  const [evRes, svcRes, activeRes] = await Promise.all([
    supabase.from('lead_outreach_events').select('lead_id, direction, template_name, body, status, created_at')
      .in('lead_id', ids),
    serviceIds.length
      ? supabase.from('services').select('id, status, images').in('id', serviceIds)
      : Promise.resolve({ data: [] as { id: string; status: string; images: string[] | null }[] }),
    profileIds.length
      ? supabase.from('services').select('provider_id').in('provider_id', profileIds).eq('status', 'active')
      : Promise.resolve({ data: [] as { provider_id: string }[] }),
  ]);
  const allEvents = (evRes.data || []) as (OutEvent & { direction: string })[];
  const events = allEvents.filter(e => e.direction === 'outbound');
  const inbound = allEvents.filter(e => e.direction === 'inbound');
  const services = new Map((svcRes.data || []).map(s => [s.id, s]));
  const active = new Set((activeRes.data || []).map(s => s.provider_id));

  // Horarios libres del equipo para ofrecer videollamada (se lee una sola vez)
  let meetingOffer: Slot[] | null = null;
  let withMeeting: Set<string> | null = null;
  const meetingSlotsFor = async (lead: Row, d: RecoveryDecision): Promise<Slot[]> => {
    if (!withMeeting) {
      const { data } = await supabase.from('vivi_meetings').select('lead_id')
        .in('lead_id', ids).eq('status', 'scheduled').gt('starts_at', now.toISOString());
      withMeeting = new Set((data || []).map(m => m.lead_id as string));
    }
    if (!shouldOfferMeeting(lead, d, withMeeting.has(lead.id))) return [];
    if (meetingOffer === null) {
      try {
        const busy = await agendaBusy(supabase, now, new Date(now.getTime() + 14 * DAY_MS));
        meetingOffer = busy ? meetingChoices(offerSlots(freeSlots(now, busy))) : [];
      } catch (err) {
        console.error('[Recovery] No se pudo leer la agenda:', err);
        meetingOffer = [];
      }
    }
    return meetingOffer;
  };

  const results: RecoveryResult[] = [];
  for (const lead of leads) {
    if (!lead.phone_e164) continue;
    const svc = lead.claimed_service_id ? services.get(lead.claimed_service_id) : undefined;
    const leadInbound = inbound.filter(e => e.lead_id === lead.id);
    const ctx = buildRecoveryContext(
      events.filter(e => e.lead_id === lead.id),
      svc ? { status: svc.status, hasImages: (svc.images?.length ?? 0) > 0 } : null,
      !!lead.profile_id && active.has(lead.profile_id),
      leadInbound.map(e => e.body),
      lastBusyReply(leadInbound),
      lastLaterReply(leadInbound),
    );
    const d = recoveryDue(lead, ctx, now);
    if (!d || (opts.onlyText && d.mode !== 'text')) continue;

    const base = { leadId: lead.id, business: lead.business_name, family: d.family, touch: d.touch, mode: d.mode };
    if (d.mode === 'template') {
      // Espera a que Meta apruebe la plantilla; el recordatorio sigue pendiente
      const tpl = recoveryTemplate(lead, d);
      if (!templatesOn || !(await isTemplateApproved(tpl.name, tpl.language))) {
        results.push({ ...base, outcome: 'no_template' }); continue;
      }
    }
    if (!enabled) { results.push({ ...base, outcome: 'would_send' }); continue; }
    if (d.mode === 'template' && remaining <= 0) { results.push({ ...base, outcome: 'cap' }); continue; }

    let res;
    let body: string;
    let templateName: string;
    if (d.mode === 'text') {
      body = recoveryText(lead, d, {
        claimUrl: lead.claim_token ? claimUrl(lead.claim_token) : null,
        panelUrl: `${siteUrl()}/dashboard/proveedor/servicios`,
      }, await meetingSlotsFor(lead, d));
      templateName = RECOVERY_TEXT_EVENT[d.family];
      res = await sendKapsoText(lead.phone_e164, body);
    } else {
      const tpl = recoveryTemplate(lead, d);
      body = `${tpl.name} ${tpl.params.map(p => `${p.name}=${p.value}`).join(' ')}`;
      templateName = tpl.name;
      res = await sendKapsoTemplate(lead.phone_e164, tpl);
      if (res.ok) remaining--;
    }
    await logEvent(supabase, {
      lead_id: lead.id, direction: 'outbound', template_name: templateName, body,
      wa_message_id: res.messageId, status: res.ok ? 'sent' : 'failed', error: res.error,
    });
    results.push({ ...base, outcome: res.ok ? 'sent' : 'failed', error: res.error ?? undefined });
  }
  return { enabled, results, remaining };
}
