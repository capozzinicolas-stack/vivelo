import type { SupabaseClient } from '@supabase/supabase-js';
import { sendKapsoTemplate, sendKapsoText } from '@/lib/kapso';
import { alertAdmins } from '@/lib/alerts';
import { toMexicoE164 } from './normalize';
import { getViviAgenda, bookViviMeeting, meetingConfirmation, slotTakenText, normalizeEmail, type ViviAgenda } from '@/lib/vivi-agenda/agenda';
import { viviGate, composeReply, hasAccount, isOrganic, selectHistory, draftViviReply, VIVI_DEBOUNCE_MS, VIVI_MAX_REPLIES, type ViviLead, type ViviEvent, type ViviOutput } from './vivi';
import { ensureClaimToken, claimUrl } from './claims';
import { RECOVERY_TEMPLATES } from './recovery';
import {
  OUTREACH_STEPS, buildTemplateMessage, dueStep, shouldMarkLost, afterSendUpdate, classifyReply,
  isPermanentSendError, MAX_PERMANENT_FAILURES,
  nextJanuary, laterUntil, claimLinkReply, OPT_OUT_REPLY, outreachSendEnabled, outreachTemplateSet, outreachDailyCap,
  type OutreachLead, type TemplateMessage,
} from './outreach';

/**
 * Lado servidor (service-role) de la cadencia de WhatsApp.
 * Con OUTREACH_SEND_ENABLED distinto de 'true' nada sale: solo se reporta
 * que se enviaria.
 */

const LEAD_COLUMNS = 'id, business_name, subcategory, municipality, rating, phone_e164, status, outreach_step, outreach_approved_at, opt_out_at, last_inbound_at, last_contacted_at, next_action_at, touch_count, claimed_at, source';

type LeadRow = OutreachLead & { touch_count: number; claimed_at: string | null; source?: string | null };

export interface StepResult {
  leadId: string;
  business: string;
  step: number;
  template: string | null;
  outcome: 'sent' | 'failed' | 'would_send' | 'no_template' | 'race';
  error?: string;
}

export async function logEvent(supabase: SupabaseClient, e: {
  lead_id: string; direction: 'outbound' | 'inbound'; step?: number | null; template_name?: string | null;
  body?: string | null; wa_message_id?: string | null; status: string; error?: string | null;
}) {
  const { error } = await supabase.from('lead_outreach_events').insert(e);
  if (error) console.error('[Outreach] No se pudo guardar el evento:', error.message);
}

function templateSummary(tpl: TemplateMessage): string {
  return `${tpl.name} ${tpl.params.map(p => `${p.name}=${p.value}`).join(' ')}`;
}

/** Envia (o simula) el paso `step` de un lead. Bloquea el paso antes de enviar para no duplicar. */
export async function sendOutreachStep(supabase: SupabaseClient, lead: LeadRow, step: number, now = new Date()): Promise<StepResult> {
  const base = { leadId: lead.id, business: lead.business_name, step };
  const tpl = buildTemplateMessage(lead, step, outreachTemplateSet());
  if (!tpl) return { ...base, template: null, outcome: 'no_template' };
  if (!outreachSendEnabled()) return { ...base, template: tpl.name, outcome: 'would_send' };

  // Lock optimista: solo un proceso avanza de step-1 a step
  const { data: locked } = await supabase
    .from('provider_leads')
    .update(afterSendUpdate(step, lead.touch_count, now))
    .eq('id', lead.id)
    .eq('outreach_step', step - 1)
    .is('opt_out_at', null)
    .is('last_inbound_at', null)
    .select('id');
  if (!locked?.length) return { ...base, template: tpl.name, outcome: 'race' };

  const res = await sendKapsoTemplate(lead.phone_e164!, tpl);
  await logEvent(supabase, {
    lead_id: lead.id, direction: 'outbound', step, template_name: tpl.name, body: templateSummary(tpl),
    wa_message_id: res.messageId, status: res.ok ? 'sent' : 'failed', error: res.error,
  });

  if (!res.ok) {
    // Numero sin WhatsApp: tras 2 fallos permanentes se deja de intentar
    if (isPermanentSendError(res.error)) {
      const { data: prev } = await supabase.from('lead_outreach_events').select('error')
        .eq('lead_id', lead.id).eq('direction', 'outbound').eq('status', 'failed');
      const permanent = (prev || []).filter(e => isPermanentSendError(e.error)).length;
      if (permanent >= MAX_PERMANENT_FAILURES) {
        const { data: cur } = await supabase.from('provider_leads').select('notes').eq('id', lead.id).maybeSingle();
        const note = `No recibe WhatsApp (${String(res.error).slice(0, 6)}); contactar por otro medio`;
        await supabase.from('provider_leads').update({
          outreach_step: lead.outreach_step,
          status: 'discarded',
          touch_count: lead.touch_count,
          last_contacted_at: lead.last_contacted_at,
          next_action_at: null,
          notes: cur?.notes ? `${cur.notes}\n${note}` : note,
        }).eq('id', lead.id);
        return { ...base, template: tpl.name, outcome: 'failed', error: res.error ?? undefined };
      }
    }
    // Revertir para reintentar manana
    await supabase.from('provider_leads').update({
      outreach_step: lead.outreach_step,
      status: lead.status,
      touch_count: lead.touch_count,
      last_contacted_at: lead.last_contacted_at,
      next_action_at: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
    }).eq('id', lead.id);
    return { ...base, template: tpl.name, outcome: 'failed', error: res.error ?? undefined };
  }
  return { ...base, template: tpl.name, outcome: 'sent' };
}

export async function getOutreachLead(supabase: SupabaseClient, id: string): Promise<LeadRow | null> {
  const { data } = await supabase.from('provider_leads').select(LEAD_COLUMNS).eq('id', id).maybeSingle<LeadRow>();
  return data;
}

/**
 * Mensajes de cadencia enviados hoy (UTC), para respetar el tope diario.
 * El webhook cambia 'sent' a 'delivered' / 'read', asi que cuentan todos menos los fallidos.
 * Las plantillas de recordatorio tambien cuentan; el texto libre (ventana de 24 h) no.
 */
export async function sentToday(supabase: SupabaseClient, now = new Date()): Promise<number> {
  const dayStart = new Date(now);
  dayStart.setUTCHours(0, 0, 0, 0);
  const { count } = await supabase
    .from('lead_outreach_events')
    .select('id', { count: 'exact', head: true })
    .eq('direction', 'outbound')
    .in('status', ['sent', 'delivered', 'read'])
    .or(`step.not.is.null,template_name.in.(${Object.values(RECOVERY_TEMPLATES).join(',')})`)
    .gte('created_at', dayStart.toISOString());
  return count ?? 0;
}

/** Corre la cadencia: envia los pasos vencidos (hasta el tope) y marca 'lost' a quien no respondio. */
export async function processDueOutreach(supabase: SupabaseClient, now = new Date()) {
  const enabled = outreachSendEnabled();
  const cap = outreachDailyCap();
  let remaining = Math.max(0, cap - (await sentToday(supabase, now)));

  const { data: due, error } = await supabase
    .from('provider_leads')
    .select(LEAD_COLUMNS)
    .not('outreach_approved_at', 'is', null)
    .is('opt_out_at', null)
    .is('last_inbound_at', null)
    .in('status', ['qualified', 'contacted'])
    .lt('outreach_step', OUTREACH_STEPS)
    .lte('next_action_at', now.toISOString())
    .order('next_action_at', { ascending: true })
    .limit(200);
  if (error) throw new Error(`No se pudieron leer los leads: ${error.message}`);

  const results: StepResult[] = [];
  for (const lead of (due || []) as LeadRow[]) {
    const step = dueStep(lead, now);
    if (!step) continue;
    if (enabled && remaining <= 0) break;
    const r = await sendOutreachStep(supabase, lead, step, now);
    results.push(r);
    if (r.outcome === 'sent') remaining--;
  }

  // Cierre enviado hace 7+ dias sin respuesta → perdido
  const { data: finished } = await supabase
    .from('provider_leads')
    .select(LEAD_COLUMNS)
    .eq('status', 'contacted')
    .gte('outreach_step', OUTREACH_STEPS)
    .is('last_inbound_at', null);
  const lostIds = ((finished || []) as LeadRow[]).filter(l => shouldMarkLost(l, now)).map(l => l.id);
  if (lostIds.length) {
    await supabase.from('provider_leads').update({ status: 'lost', next_action_at: null }).in('id', lostIds);
  }

  return { enabled, cap, remaining, results, markedLost: lostIds.length };
}

export interface InboundMessage {
  from: string;
  text: string;
  waMessageId: string | null;
}

/** Respuesta de un lead: corta la cadencia, aplica BAJA y manda el link de reclamo. */
export async function handleInboundMessage(supabase: SupabaseClient, msg: InboundMessage, now = new Date()) {
  const phone = toMexicoE164(msg.from);
  if (!phone) return { matched: false as const };
  const { data: lead } = await supabase
    .from('provider_leads')
    .select(LEAD_COLUMNS)
    .eq('phone_e164', phone)
    .maybeSingle<LeadRow>();
  if (!lead) return { matched: false as const };

  await logEvent(supabase, { lead_id: lead.id, direction: 'inbound', body: msg.text.slice(0, 2000), wa_message_id: msg.waMessageId, status: 'received' });

  const intent = classifyReply(msg.text);
  const earlyStage = ['qualified', 'contacted', 'replied', 'lost'].includes(lead.status);
  const update: Record<string, unknown> = {
    last_inbound_at: now.toISOString(),
    last_inbound_text: msg.text.slice(0, 500),
    next_action_at: null,
  };
  if (intent === 'opt_out') {
    update.status = 'opted_out';
    update.opt_out_at = now.toISOString();
  } else if (intent === 'later' && earlyStage) {
    // Sigue vivo: recovery le vuelve a escribir en la fecha que pidio
    update.status = 'replied';
    update.next_action_at = (laterUntil(msg.text, now) ?? nextJanuary(now)).toISOString();
  } else if (intent === 'not_now' && earlyStage) {
    update.status = 'lost';
  } else if ((intent === 'interested' || intent === 'busy') && earlyStage) {
    update.status = 'replied';
  }
  await supabase.from('provider_leads').update(update).eq('id', lead.id);

  const enabled = outreachSendEnabled();
  if (intent === 'opt_out' && enabled) {
    const res = await sendKapsoText(phone, OPT_OUT_REPLY);
    await logEvent(supabase, {
      lead_id: lead.id, direction: 'outbound', template_name: 'opt_out_ack',
      body: OPT_OUT_REPLY, wa_message_id: res.messageId, status: res.ok ? 'sent' : 'failed', error: res.error,
    });
  }

  // Solo la primera respuesta del lead genera alerta; lo demas lo ves en el historial
  if ((intent === 'interested' || intent === 'busy') && !lead.last_inbound_at) {
    await alertAdmins(lead.source === 'whatsapp_inbound' ? `Escribio alguien nuevo por WhatsApp: ${lead.business_name}` : `Respondio un lead: ${lead.business_name}`, [
      `Mensaje: "${msg.text.slice(0, 300)}"`,
      `Telefono: ${phone}`,
      enabled ? 'Vivi le esta contestando; si necesita a una persona te llega otra alerta.' : 'El envio esta apagado: nadie le contesto automaticamente.',
      'Ve la conversacion en Prospeccion → historial del lead.',
    ]);
  }

  return { matched: true as const, leadId: lead.id, intent, viviShouldReply: intent !== 'opt_out' && enabled };
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/**
 * Vivi contesta al lead (correr fuera del request del webhook, con after()).
 * Espera unos segundos y solo contesta si este sigue siendo el ultimo mensaje
 * del lead, para responder una sola vez a varios mensajes seguidos.
 */
export async function respondWithVivi(supabase: SupabaseClient, leadId: string, waMessageId: string | null) {
  if (!outreachSendEnabled()) return { replied: false, reason: 'send_disabled' };
  await sleep(VIVI_DEBOUNCE_MS);

  const isLatestInbound = async () => {
    const { data: last } = await supabase
      .from('lead_outreach_events')
      .select('wa_message_id, created_at')
      .eq('lead_id', leadId)
      .eq('direction', 'inbound')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    return { ok: !waMessageId || !last?.wa_message_id || last.wa_message_id === waMessageId, at: last?.created_at as string | undefined };
  };
  const latest = await isLatestInbound();
  if (!latest.ok) return { replied: false, reason: 'newer_message' };

  // Si Vivi ya contesto despues de este mensaje (lo leyo junto con uno anterior), no repetir
  if (latest.at) {
    const { count: answered } = await supabase
      .from('lead_outreach_events')
      .select('id', { count: 'exact', head: true })
      .eq('lead_id', leadId)
      .eq('direction', 'outbound')
      .in('template_name', ['vivi', 'claim_link'])
      .gt('created_at', latest.at);
    if (answered) return { replied: false, reason: 'already_answered' };
  }

  const { data: lead } = await supabase
    .from('provider_leads')
    .select('id, business_name, subcategory, municipality, rating, status, claimed_at, phone_e164, opt_out_at, vivi_paused_at, source')
    .eq('id', leadId)
    .maybeSingle<ViviLead & { id: string; phone_e164: string | null; opt_out_at: string | null }>();
  if (!lead?.phone_e164 || lead.opt_out_at) return { replied: false, reason: 'no_phone_or_opt_out' };

  const { count } = await supabase
    .from('lead_outreach_events')
    .select('id', { count: 'exact', head: true })
    .eq('lead_id', leadId)
    .eq('template_name', 'vivi')
    .eq('status', 'sent');
  const gate = viviGate(lead, count ?? 0);
  if (gate === 'paused') return { replied: false, reason: 'paused' };
  if (gate === 'limit') {
    await pauseVivi(supabase, lead.id, `Llego al tope de ${VIVI_MAX_REPLIES} respuestas de Vivi`);
    await alertAdmins(`Vivi le paso la conversacion: ${lead.business_name}`, [
      `Llego al tope de ${VIVI_MAX_REPLIES} respuestas automaticas.`,
      `Telefono: ${lead.phone_e164}`,
      'Contestale tu desde WhatsApp.',
    ]);
    return { replied: false, reason: 'limit' };
  }

  const events = await loadViviHistory(supabase, leadId, lead.phone_e164);

  let out: ViviOutput;
  let agenda: ViviAgenda | null = null;
  if (process.env.ANTHROPIC_API_KEY?.trim()) {
    agenda = await getViviAgenda(supabase, lead.id);
    out = await draftViviReply(lead, events, agenda);
  } else {
    // Sin IA: solo el link de reclamo, una vez
    const alreadySent = (events || []).some(e => e.template_name === 'claim_link' || e.template_name === 'vivi');
    if (alreadySent || hasAccount(lead) || isOrganic(lead)) return { replied: false, reason: 'no_ai' };
    out = { reply: '', action: 'send_claim_link' as const, handoff_reason: '', meeting_start: '', attendee_email: '', contact_name: '', meeting_reason: '' };
  }
  // Sin agenda no se puede agendar: pasa a humano como antes
  if (out.action === 'book_meeting' && !agenda) {
    out = { ...out, action: 'handoff' as const, handoff_reason: 'Quiere una junta y la agenda no esta disponible' };
  }

  let link: string | null = null;
  // Contacto organico: nunca link de reclamo (no le armamos perfil), si el de registro
  if (out.action === 'send_claim_link' && isOrganic(lead)) out = { ...out, action: 'send_signup_link' as const };
  if (out.action === 'send_signup_link') {
    link = hasAccount(lead) ? null : signupUrl();
  } else if (out.action === 'send_claim_link' && !hasAccount(lead)) {
    const token = await ensureClaimToken(supabase, lead.id);
    link = token ? claimUrl(token) : null;
  }
  const text = out.reply ? composeReply(out.reply, out.action, link) : link ? claimLinkReply(lead.business_name, link) : '';
  if (!text) return { replied: false, reason: 'empty' };

  // Llego otro mensaje mientras se redactaba: lo contesta ese turno, con todo el contexto
  if (!(await isLatestInbound()).ok) return { replied: false, reason: 'newer_message' };

  let finalText = text;
  if (out.action === 'book_meeting' && agenda) {
    const email = normalizeEmail(out.attendee_email);
    const booked = email === 'invalid'
      ? null
      : await bookViviMeeting(
        supabase,
        { id: lead.id, business_name: lead.business_name, phone_e164: lead.phone_e164, subcategory: lead.subcategory, municipality: lead.municipality },
        out.meeting_start, agenda,
        { attendeeEmail: email, contactName: out.contact_name, reason: out.meeting_reason },
      );
    if (!booked) {
      finalText = 'Creo que el correo quedó incompleto 🙈 ¿Me lo confirmas para mandarte la invitación?';
    } else if (booked.ok) {
      // Mensaje completo armado por codigo (dia, hora, link y correo); reemplaza la frase de Vivi
      finalText = meetingConfirmation(booked.slot, booked.meetUrl, booked.invited);
      await alertAdmins(`Vivi agendo una junta: ${lead.business_name}`, [
        `Cuando: ${booked.slot.label} (hora del centro, 30 min)`,
        `Invitacion enviada a: ${booked.invited ?? 'sin correo'}`,
        `Google Meet: ${booked.meetUrl ?? 'sin link'}`,
        `Telefono: ${lead.phone_e164}`,
        'Ya esta en el calendario de admin. La conversacion esta en el Inbox WhatsApp.',
      ]);
    } else if (booked.reason === 'taken') {
      finalText = slotTakenText(agenda.offer.filter(s => s.start !== out.meeting_start));
    } else {
      finalText = 'Gracias, en un momento alguien del equipo te confirma el horario por aquí 🙌';
      out = { ...out, action: 'handoff' as const, handoff_reason: `No se pudo crear la junta en el calendario: ${booked.error ?? 'error'}` };
    }
  }

  const res = await sendKapsoText(lead.phone_e164, finalText, { source: 'vivi' });
  await logEvent(supabase, {
    lead_id: lead.id, direction: 'outbound', template_name: out.reply ? 'vivi' : 'claim_link',
    body: finalText, wa_message_id: res.messageId, status: res.ok ? 'sent' : 'failed', error: res.error,
  });

  if (out.action === 'handoff') {
    await pauseVivi(supabase, lead.id, out.handoff_reason || 'Vivi pidio ayuda humana');
    await alertAdmins(`Vivi necesita que contestes: ${lead.business_name}`, [
      `Motivo: ${out.handoff_reason || 'sin detalle'}`,
      `Telefono: ${lead.phone_e164}`,
      'Vivi ya no le contesta a este lead. Respondele desde WhatsApp y, si quieres, reactiva a Vivi en Prospeccion.',
    ]);
  }
  return { replied: res.ok, action: out.action };
}

export async function pauseVivi(supabase: SupabaseClient, leadId: string, reason: string) {
  await supabase.from('provider_leads').update({ vivi_paused_at: new Date().toISOString(), vivi_pause_reason: reason.slice(0, 300) }).eq('id', leadId);
}

/** Si Meta no entrega un paso de la cadencia, se reintenta en este tiempo */
export const FAILED_STEP_RETRY_HOURS = 48;
/** Despues de estos fallos del mismo paso, el lead sale de la cola */
export const FAILED_STEP_MAX_ATTEMPTS = 3;

/**
 * Actualiza el estado de un mensaje saliente (delivered / read / failed).
 * Si un paso de la cadencia falla (p. ej. Meta 131049, limite de mensajes de
 * marketing por usuario), el lead regresa al paso anterior y se reintenta
 * en 48 h, para no contarlo como contactado sin que le haya llegado nada.
 */
export async function handleStatusEvent(supabase: SupabaseClient, waMessageId: string, status: string, error: string | null, now = new Date()) {
  const update: Record<string, unknown> = { status };
  if (error) update.error = error.slice(0, 500);
  const { data: events } = await supabase
    .from('lead_outreach_events')
    .update(update)
    .eq('wa_message_id', waMessageId)
    .eq('direction', 'outbound')
    .select('lead_id, step');

  const failedStep = status === 'failed' ? (events || []).find(e => e.step) : null;
  if (!failedStep) return;

  const { data: lead } = await supabase
    .from('provider_leads')
    .select('id, status, outreach_step, touch_count, last_inbound_at, opt_out_at')
    .eq('id', failedStep.lead_id)
    .maybeSingle();
  if (!lead || lead.outreach_step !== failedStep.step || lead.last_inbound_at || lead.opt_out_at) return;

  const { count: failures } = await supabase
    .from('lead_outreach_events')
    .select('id', { count: 'exact', head: true })
    .eq('lead_id', lead.id)
    .eq('step', failedStep.step)
    .eq('status', 'failed');
  const revert = revertFailedStep(lead, failedStep.step as number, now, failures ?? 1);
  await supabase.from('provider_leads').update(revert).eq('id', lead.id).eq('outreach_step', failedStep.step);
}

/** Cambios para regresar un lead al paso anterior tras un envio fallido. Puro. */
export function revertFailedStep(lead: { status: string; touch_count: number }, step: number, now: Date, failures = 1) {
  const giveUp = failures >= FAILED_STEP_MAX_ATTEMPTS;
  return {
    outreach_step: step - 1,
    touch_count: Math.max(0, lead.touch_count - 1),
    status: step === 1 && lead.status === 'contacted' ? 'qualified' : lead.status,
    ...(step === 1 ? { last_contacted_at: null } : {}),
    next_action_at: giveUp ? null : new Date(now.getTime() + FAILED_STEP_RETRY_HOURS * 60 * 60 * 1000).toISOString(),
    ...(giveUp ? { outreach_approved_at: null } : {}),
  };
}

/** Link de registro para proveedores que escribieron por su cuenta */
export function signupUrl(): string {
  const base = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, '') || 'https://solovivelo.com';
  return `${base}/register?role=provider`;
}

/**
 * Historial que lee Vivi: ultimos 100 mensajes y todo lo de los ultimos 7
 * dias. Junta el historial de prospeccion con lo que el equipo contesto
 * desde la app de Kapso (solo esta en el inbox).
 */
export async function loadViviHistory(supabase: SupabaseClient, leadId: string, phone: string | null, now = new Date()): Promise<ViviEvent[]> {
  const since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const cols = 'direction, template_name, body, created_at, wa_message_id';
  const [last, recent] = await Promise.all([
    supabase.from('lead_outreach_events').select(cols).eq('lead_id', leadId).order('created_at', { ascending: false }).limit(100),
    supabase.from('lead_outreach_events').select(cols).eq('lead_id', leadId).gte('created_at', since).order('created_at', { ascending: false }).limit(300),
  ]);
  type Row = ViviEvent & { wa_message_id: string | null };
  const rows = new Map<string, Row>();
  for (const e of [...(last.data || []), ...(recent.data || [])] as Row[]) {
    rows.set(e.wa_message_id || `${e.created_at}|${e.direction}|${e.body}`, e);
  }

  if (phone) {
    const { data: conv } = await supabase.from('wa_conversations').select('id').eq('phone_e164', phone).maybeSingle();
    if (conv) {
      const { data: team } = await supabase.from('wa_messages')
        .select('body, created_at, wa_message_id')
        .eq('conversation_id', conv.id).eq('direction', 'outbound').eq('source', 'kapso')
        .order('created_at', { ascending: false }).limit(100);
      for (const m of team || []) {
        const key = m.wa_message_id || `${m.created_at}|outbound|${m.body}`;
        if (!rows.has(key)) rows.set(key, { direction: 'outbound', template_name: 'admin_reply', body: m.body, created_at: m.created_at, wa_message_id: m.wa_message_id });
      }
    }
  }
  return selectHistory([...rows.values()], now).map(({ direction, template_name, body, created_at }) => ({ direction, template_name, body, created_at }));
}
