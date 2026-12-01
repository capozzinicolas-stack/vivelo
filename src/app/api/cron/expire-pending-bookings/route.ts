import { NextResponse } from 'next/server';
import { cleanupOrphanPendingOrders } from '@/lib/orphan-orders';
import { isAuthorizedCron } from '@/lib/cron-auth';
import { retryStuckSettlements } from '@/lib/order-settlement';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';

export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = createAdminSupabaseClient();
  const now = new Date().toISOString();

  console.log(`[ExpirePendingBookings] Running at ${now}`);

  // Limpia ordenes abandonadas en checkout (bookings pending sin deadline)
  const orphans = await cleanupOrphanPendingOrders(supabase);

  // Find bookings with expired acceptance deadline
  const { data: expiredBookings, error } = await supabase
    .from('bookings')
    .select('id, order_id, provider_id, client_id, service_id, campaign_id, total, service:services(title)')
    .eq('status', 'pending')
    .not('provider_acceptance_deadline', 'is', null)
    .lt('provider_acceptance_deadline', now);

  if (error) {
    console.error('[ExpirePendingBookings] Error fetching:', error);
    return NextResponse.json({ error: 'Error fetching expired bookings' }, { status: 500 });
  }

  if (!expiredBookings || expiredBookings.length === 0) {
    console.log('[ExpirePendingBookings] No expired bookings found');
    const settlements = await retryStuckSettlements(supabase);
    return NextResponse.json({ processed: 0, orphans, settlements });
  }

  console.log(`[ExpirePendingBookings] Found ${expiredBookings.length} expired bookings`);

  let processed = 0;
  const reason = 'Tiempo de aceptacion vencido (48h)';

  for (const booking of expiredBookings) {
    // Reject the booking
    const { error: updateErr } = await supabase
      .from('bookings')
      .update({
        status: 'rejected',
        provider_rejected_at: now,
        provider_rejection_reason: reason,
        updated_at: now,
      })
      .eq('id', booking.id)
      .eq('status', 'pending');

    if (updateErr) {
      console.error(`[ExpirePendingBookings] Failed to reject booking ${booking.id}:`, updateErr);
      continue;
    }

    // Decrement campaign usage
    if (booking.campaign_id) {
      try {
        await supabase.rpc('decrement_campaign_usage', { p_campaign_id: booking.campaign_id });
      } catch (err) {
        console.error(`[ExpirePendingBookings] decrement_campaign_usage failed for ${booking.campaign_id}:`, err);
      }
    }

    // La liquidacion del PI se hace abajo, una vez por orden (retryStuckSettlements)

    // WhatsApp notifications (non-blocking)
    try {
      const { waProviderBookingRejected, waClientBookingRejected } = await import('@/lib/whatsapp');
      const serviceData = booking.service as unknown as { title: string } | null;
      const serviceTitle = serviceData?.title || 'Servicio';

      const { data: clientProfile } = await supabase
        .from('profiles')
        .select('full_name, phone')
        .eq('id', booking.client_id)
        .single();

      const { data: providerProfile } = await supabase
        .from('profiles')
        .select('full_name, phone')
        .eq('id', booking.provider_id)
        .single();

      if (providerProfile?.phone) {
        waProviderBookingRejected({
          providerId: booking.provider_id,
          providerPhone: providerProfile.phone,
          providerName: providerProfile.full_name || 'Proveedor',
          serviceTitle,
          serviceId: booking.service_id,
          clientName: clientProfile?.full_name || 'Cliente',
          bookingId: booking.id,
        });
      }

      if (clientProfile?.phone) {
        waClientBookingRejected({
          clientId: booking.client_id,
          clientPhone: clientProfile.phone,
          clientName: clientProfile.full_name || 'Cliente',
          serviceTitle,
          serviceId: booking.service_id,
          bookingId: booking.id,
        });
      }
    } catch (err) {
      console.error(`[ExpirePendingBookings] WhatsApp failed for booking ${booking.id}:`, err);
    }

    processed++;
  }

  console.log(`[ExpirePendingBookings] Processed ${processed} bookings`);

  // Captura/cancela ordenes cuyos bookings ya se resolvieron, incluidas las que
  // fallaron en Stripe al aceptar/rechazar (reintento F5).
  const settlements = await retryStuckSettlements(supabase);
  return NextResponse.json({ processed, orphans, settlements });
}
