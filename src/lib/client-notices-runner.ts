import type { SupabaseClient } from '@supabase/supabase-js';
import { sendKapsoTemplate } from '@/lib/kapso';
import { isTemplateApproved } from '@/lib/kapso-templates';
import { outreachSendEnabled } from '@/lib/prospecting/outreach';
import { toMexicoE164 } from '@/lib/prospecting/normalize';
import {
  clientNoticeTemplate, clientTemplatesEnabled, CLIENT_EVENT_TYPE,
  type ClientNoticeInput, type ClientNoticeKind,
} from '@/lib/client-notices';

export interface ClientNoticeArgs {
  profileId: string;
  kind: ClientNoticeKind;
  bookingId?: string | null;
  total?: number | null;
  refundAmount?: number | null;
  refundPercent?: number | null;
  wasPending?: boolean;
}

/**
 * Manda al cliente el aviso `kind` por el numero de Kapso (plantilla) y lo
 * registra en whatsapp_events. Nunca lanza.
 */
export async function sendClientNotice(supabase: SupabaseClient, args: ClientNoticeArgs): Promise<{ sent: boolean; reason: string }> {
  try {
    if (!outreachSendEnabled()) return { sent: false, reason: 'send_disabled' };
    if (!clientTemplatesEnabled()) return { sent: false, reason: 'templates_disabled' };

    const { data: profile } = await supabase.from('profiles').select('full_name, phone').eq('id', args.profileId).maybeSingle();
    const phone = toMexicoE164(profile?.phone);
    if (!phone) return { sent: false, reason: 'no_phone' };

    const input: ClientNoticeInput = {
      kind: args.kind,
      clientName: profile?.full_name ?? null,
      total: args.total ?? null,
      refundAmount: args.refundAmount ?? null,
      refundPercent: args.refundPercent ?? null,
      wasPending: args.wasPending,
    };

    if (args.bookingId) {
      const { data: booking } = await supabase
        .from('bookings')
        .select('client_id, event_date, start_time, service:services(title)')
        .eq('id', args.bookingId)
        .maybeSingle();
      if (!booking || booking.client_id !== args.profileId) return { sent: false, reason: 'booking_not_found' };
      const service = Array.isArray(booking.service) ? booking.service[0] : booking.service;
      input.serviceTitle = (service as { title?: string } | null)?.title ?? null;
      input.eventDate = booking.event_date ?? null;
      input.startTime = booking.start_time ?? null;

      // Un aviso de cada tipo por reserva
      const { count } = await supabase
        .from('whatsapp_events').select('id', { count: 'exact', head: true })
        .eq('booking_id', args.bookingId).eq('event_type', CLIENT_EVENT_TYPE[args.kind]).neq('status', 'failed');
      if (count) return { sent: false, reason: 'already_sent' };
    }

    const tpl = clientNoticeTemplate(input);
    if (!tpl) return { sent: false, reason: 'missing_data' };
    if (!(await isTemplateApproved(tpl.name, tpl.language))) return { sent: false, reason: 'template_not_approved' };

    const res = await sendKapsoTemplate(phone, tpl);
    const { error } = await supabase.from('whatsapp_events').insert({
      event_type: CLIENT_EVENT_TYPE[args.kind],
      profile_id: args.profileId,
      phone,
      template_name: tpl.name,
      variables: Object.fromEntries(tpl.params.map(p => [p.name, p.value])),
      mirlo_message_id: res.messageId,
      status: res.ok ? 'sent' : 'failed',
      error_message: res.error,
      booking_id: args.bookingId ?? null,
    });
    if (error) console.error('[ClientNotice] No se pudo registrar el envio:', error.message);
    return { sent: res.ok, reason: res.ok ? 'sent' : `failed: ${res.error}` };
  } catch (err) {
    console.error('[ClientNotice]', args.kind, err);
    return { sent: false, reason: 'error' };
  }
}
