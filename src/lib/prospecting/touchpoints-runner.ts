import type { SupabaseClient } from '@supabase/supabase-js';
import { sendKapsoText } from '@/lib/kapso';
import { logEvent } from './outreach-runner';
import { outreachSendEnabled } from './outreach';
import { touchMessage, touchWindowOpen, TOUCH_EVENT, type TouchKind } from './service-feedback';

/**
 * Manda por WhatsApp (numero de prospeccion) el mensaje de gracias + evaluacion
 * a un proveedor que vino de un lead, solo si la ventana de 24 h esta abierta.
 * Nunca lanza: los fallos se registran y se devuelve el motivo.
 */
export async function sendProviderTouch(
  supabase: SupabaseClient,
  args: { profileId: string; serviceId: string; kind: TouchKind },
  now = new Date()
): Promise<{ sent: boolean; reason: string }> {
  try {
    if (!outreachSendEnabled()) return { sent: false, reason: 'send_disabled' };

    const { data: lead } = await supabase
      .from('provider_leads')
      .select('id, business_name, phone_e164, last_inbound_at, opt_out_at')
      .eq('profile_id', args.profileId)
      .order('claimed_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!lead) return { sent: false, reason: 'not_a_lead' };
    if (!lead.phone_e164 || lead.opt_out_at) return { sent: false, reason: 'no_phone_or_opt_out' };
    if (!touchWindowOpen(lead.last_inbound_at, now)) return { sent: false, reason: 'window_closed' };

    // Un solo mensaje por servicio y tipo (reenvios: uno cada 6 h como maximo)
    const { data: previous } = await supabase
      .from('lead_outreach_events')
      .select('body, created_at')
      .eq('lead_id', lead.id)
      .eq('template_name', TOUCH_EVENT[args.kind])
      .neq('status', 'failed');

    const [{ data: service }, { data: profile }, { count: extrasCount }] = await Promise.all([
      supabase.from('services').select('id, title, description, price_unit, base_event_hours, images, zones, cancellation_policy_id, provider_id')
        .eq('id', args.serviceId).maybeSingle(),
      supabase.from('profiles').select('full_name').eq('id', args.profileId).maybeSingle(),
      supabase.from('extras').select('id', { count: 'exact', head: true }).eq('service_id', args.serviceId),
    ]);
    if (!service || service.provider_id !== args.profileId) return { sent: false, reason: 'service_not_found' };
    const marker = `"${String(service.title).trim()}"`;
    const sixHoursAgo = now.getTime() - 6 * 60 * 60 * 1000;
    const dup = (previous || []).some(e => e.body?.includes(marker)
      && (args.kind !== 'resubmitted' || new Date(e.created_at).getTime() > sixHoursAgo));
    if (dup) return { sent: false, reason: 'already_sent' };

    const base = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, '') || 'https://solovivelo.com';
    const text = touchMessage({
      kind: args.kind,
      providerName: profile?.full_name ?? null,
      businessName: lead.business_name,
      service: { ...service, extrasCount: extrasCount ?? 0 },
      panelUrl: `${base}/dashboard/proveedor/servicios`,
    });

    const res = await sendKapsoText(lead.phone_e164, text);
    await logEvent(supabase, {
      lead_id: lead.id, direction: 'outbound', template_name: TOUCH_EVENT[args.kind],
      body: text, wa_message_id: res.messageId, status: res.ok ? 'sent' : 'failed', error: res.error,
    });
    return { sent: res.ok, reason: res.ok ? 'sent' : `failed: ${res.error}` };
  } catch (err) {
    console.error('[Touchpoint]', args.kind, err);
    return { sent: false, reason: 'error' };
  }
}
