import type { SupabaseClient } from '@supabase/supabase-js';
import { sendKapsoTemplate, sendKapsoText } from '@/lib/kapso';
import { logEvent } from './outreach-runner';
import { outreachSendEnabled } from './outreach';
import { toMexicoE164 } from './normalize';
import {
  touchMessage, touchTemplate, touchWindowOpen, providerTemplatesEnabled,
  TOUCH_EVENT, TOUCH_REPEAT_HOURS, SERVICE_KINDS, type TouchKind,
} from './service-feedback';

interface ProviderLead {
  id: string;
  business_name: string;
  phone_e164: string | null;
  last_inbound_at: string | null;
  opt_out_at: string | null;
}

const LEAD_COLS = 'id, business_name, phone_e164, last_inbound_at, opt_out_at';
const EARLY_STAGES = ['new', 'qualified', 'contacted', 'replied', 'meeting', 'lost'];

/**
 * Devuelve el lead del proveedor. Si se registro solo, lo liga al lead que ya
 * teniamos con su telefono (y detiene la cadencia: ya es proveedor) o le crea
 * uno con source='self_signup', para que reciba los mismos avisos por Kapso.
 */
export async function ensureProviderLead(supabase: SupabaseClient, profileId: string): Promise<ProviderLead | null> {
  const { data: linked } = await supabase
    .from('provider_leads').select(LEAD_COLS)
    .eq('profile_id', profileId)
    .order('claimed_at', { ascending: false, nullsFirst: false })
    .limit(1).maybeSingle<ProviderLead>();
  if (linked) return linked;

  const { data: profile } = await supabase
    .from('profiles').select('role, full_name, company_name, phone, email')
    .eq('id', profileId).maybeSingle();
  if (!profile || profile.role !== 'provider') return null;
  const phone = toMexicoE164(profile.phone);
  if (!phone) return null;

  const { data: byPhone } = await supabase
    .from('provider_leads').select(`${LEAD_COLS}, profile_id, status`)
    .eq('phone_e164', phone).maybeSingle();
  if (byPhone) {
    if (byPhone.profile_id && byPhone.profile_id !== profileId) return null; // telefono de otra cuenta
    const update: Record<string, unknown> = { profile_id: profileId };
    if (EARLY_STAGES.includes(byPhone.status)) { update.status = 'registered'; update.next_action_at = null; }
    await supabase.from('provider_leads').update(update).eq('id', byPhone.id);
    return byPhone;
  }

  const { data: created, error } = await supabase
    .from('provider_leads')
    .insert({
      business_name: (profile.company_name || profile.full_name || 'Proveedor').trim().slice(0, 200),
      phone_e164: phone,
      email: profile.email ?? null,
      source: 'self_signup',
      status: 'registered',
      profile_id: profileId,
    })
    .select(LEAD_COLS).single<ProviderLead>();
  if (error) {
    // Carrera con otra llamada: el lead ya existe
    const { data: again } = await supabase.from('provider_leads').select(LEAD_COLS).eq('phone_e164', phone).maybeSingle<ProviderLead>();
    return again ?? null;
  }
  return created;
}

export interface TouchArgs {
  profileId: string;
  kind: TouchKind;
  serviceId?: string | null;
  notes?: string | null;
  rating?: number | null;
}

/**
 * Manda por WhatsApp (numero de Kapso) el aviso `kind` al proveedor: texto si su
 * ventana de 24 h esta abierta; si no, la plantilla aprobada equivalente.
 * Nunca lanza: los fallos se registran y se devuelve el motivo.
 */
export async function sendProviderTouch(
  supabase: SupabaseClient,
  args: TouchArgs,
  now = new Date()
): Promise<{ sent: boolean; reason: string }> {
  try {
    if (!outreachSendEnabled()) return { sent: false, reason: 'send_disabled' };
    const needsService = SERVICE_KINDS.includes(args.kind);
    if (needsService && !args.serviceId) return { sent: false, reason: 'missing_service' };

    // Al reclamar, el lead ya esta ligado; en los demas casos puede ser autorregistro
    const lead = await ensureProviderLead(supabase, args.profileId);
    if (!lead) return { sent: false, reason: 'no_lead_or_phone' };
    if (!lead.phone_e164 || lead.opt_out_at) return { sent: false, reason: 'no_phone_or_opt_out' };

    const [{ data: service }, { data: profile }, { count: extrasCount }, { data: previous }] = await Promise.all([
      needsService
        ? supabase.from('services').select('id, title, description, price_unit, base_event_hours, images, zones, cancellation_policy_id, provider_id')
          .eq('id', args.serviceId!).maybeSingle()
        : Promise.resolve({ data: null }),
      supabase.from('profiles').select('full_name, banking_status').eq('id', args.profileId).maybeSingle(),
      needsService
        ? supabase.from('extras').select('id', { count: 'exact', head: true }).eq('service_id', args.serviceId!)
        : Promise.resolve({ count: 0 }),
      supabase.from('lead_outreach_events').select('body, created_at')
        .eq('lead_id', lead.id).eq('template_name', TOUCH_EVENT[args.kind]).neq('status', 'failed'),
    ]);
    if (needsService && (!service || service.provider_id !== args.profileId)) return { sent: false, reason: 'service_not_found' };

    // No repetir: por servicio (marca = titulo entre comillas) o por proveedor
    const repeat = TOUCH_REPEAT_HOURS[args.kind];
    if (repeat !== 0) {
      const marker = service ? `"${String(service.title).trim()}"` : null;
      const since = repeat === null ? 0 : now.getTime() - repeat * 60 * 60 * 1000;
      const dup = (previous || []).some(e => (!marker || e.body?.includes(marker)) && new Date(e.created_at).getTime() > since);
      if (dup) return { sent: false, reason: 'already_sent' };
    }

    const base = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, '') || 'https://solovivelo.com';
    const input = {
      kind: args.kind,
      providerName: profile?.full_name ?? null,
      businessName: lead.business_name,
      service: service ? { ...service, extrasCount: extrasCount ?? 0 } : null,
      panelUrl: `${base}/dashboard/proveedor/servicios`,
      paymentsUrl: `${base}/dashboard/proveedor/datos-fiscales`,
      notes: args.notes ?? null,
      rating: args.rating ?? null,
      paymentsReady: profile?.banking_status === 'verified',
    };

    // Ventana abierta → texto libre
    if (touchWindowOpen(lead.last_inbound_at, now)) {
      const text = touchMessage(input);
      const res = await sendKapsoText(lead.phone_e164, text);
      await logEvent(supabase, {
        lead_id: lead.id, direction: 'outbound', template_name: TOUCH_EVENT[args.kind],
        body: text, wa_message_id: res.messageId, status: res.ok ? 'sent' : 'failed', error: res.error,
      });
      return { sent: res.ok, reason: res.ok ? 'sent_text' : `failed: ${res.error}` };
    }

    // Ventana cerrada → plantilla (si existe y ya estan aprobadas)
    const tpl = touchTemplate(input);
    if (!tpl) return { sent: false, reason: 'window_closed' };
    if (!providerTemplatesEnabled()) return { sent: false, reason: 'templates_disabled' };
    const res = await sendKapsoTemplate(lead.phone_e164, tpl);
    // El cuerpo guarda la marca del servicio para no repetir el aviso
    const body = `[${tpl.name}]${service ? ` "${String(service.title).trim()}"` : ''} ${tpl.params.map(p => `${p.name}=${p.value}`).join(' ')}`;
    await logEvent(supabase, {
      lead_id: lead.id, direction: 'outbound', template_name: TOUCH_EVENT[args.kind],
      body, wa_message_id: res.messageId, status: res.ok ? 'sent' : 'failed', error: res.error,
    });
    return { sent: res.ok, reason: res.ok ? 'sent_template' : `failed: ${res.error}` };
  } catch (err) {
    console.error('[Touchpoint]', args.kind, err);
    return { sent: false, reason: 'error' };
  }
}
