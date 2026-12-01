import { NextRequest, NextResponse } from 'next/server';
import { settleOrderPayment } from '@/lib/order-settlement';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { requireRole, isAuthError } from '@/lib/auth/api-auth';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ bookingId: string }> }
) {
  try {
    const auth = await requireRole(['provider']);
    if (isAuthError(auth)) return auth;

    const { bookingId } = await params;
    const supabase = createAdminSupabaseClient();

    // 1. Fetch booking with order
    const { data: booking, error: fetchErr } = await supabase
      .from('bookings')
      .select('*, order:orders(id, stripe_payment_intent_id, status), service:services(title)')
      .eq('id', bookingId)
      .single();

    if (fetchErr || !booking) {
      return NextResponse.json({ error: 'Reserva no encontrada' }, { status: 404 });
    }

    // 2. Verify ownership
    if (booking.provider_id !== auth.user.id) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 403 });
    }

    // 3. Verify status and deadline
    if (booking.status !== 'pending') {
      return NextResponse.json({ error: 'Solo se pueden aceptar reservas pendientes' }, { status: 400 });
    }

    if (booking.provider_acceptance_deadline) {
      const deadline = new Date(booking.provider_acceptance_deadline);
      if (deadline < new Date()) {
        return NextResponse.json({ error: 'El plazo para aceptar esta reserva ya vencio' }, { status: 400 });
      }
    }

    // 4. Confirm booking
    const { error: updateErr } = await supabase
      .from('bookings')
      .update({
        status: 'confirmed',
        provider_accepted_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', bookingId)
      .eq('status', 'pending');

    if (updateErr) {
      console.error('[Provider Accept] DB update failed:', updateErr);
      return NextResponse.json({ error: 'Error actualizando la reserva' }, { status: 500 });
    }

    // 5. Liquidar el pago si todos los bookings de la orden ya estan resueltos.
    // Si Stripe falla, la orden queda 'authorized' y el cron la reintenta (F5).
    const order = booking.order as { id: string } | null;
    let captured = false;
    if (order?.id) {
      const result = await settleOrderPayment(supabase, order.id, '[Provider Accept]');
      captured = result === 'captured';
    }

    // 6. Increment campaign usage if booking has campaign_id
    const campaignId = (booking as { campaign_id?: string | null }).campaign_id;
    if (campaignId) {
      try {
        await supabase.rpc('increment_campaign_usage', { p_campaign_id: campaignId });
      } catch (err) {
        console.error(`[Provider Accept] increment_campaign_usage failed for ${campaignId}:`, err);
      }
    }

    // 7. WhatsApp notifications (non-blocking)
    try {
      const { waProviderBookingAccepted, waClientBookingConfirmed } = await import('@/lib/whatsapp');
      const serviceData = booking.service as { title: string } | null;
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
        waProviderBookingAccepted({
          providerId: booking.provider_id,
          providerPhone: providerProfile.phone,
          providerName: providerProfile.full_name || 'Proveedor',
          serviceTitle,
          serviceId: booking.service_id,
          clientName: clientProfile?.full_name || 'Cliente',
          eventDate: booking.event_date,
          bookingId,
        });
      }

      if (clientProfile?.phone) {
        waClientBookingConfirmed({
          clientId: booking.client_id,
          clientPhone: clientProfile.phone,
          clientName: clientProfile.full_name || 'Cliente',
          serviceTitle,
          serviceId: booking.service_id,
          eventDate: booking.event_date,
          startTime: booking.start_time || '',
          total: booking.total,
          bookingId,
        });
      }
    } catch (err) {
      console.error('[Provider Accept] WhatsApp notification error:', err);
    }

    return NextResponse.json({
      success: true,
      captured,
      bookingId,
    });
  } catch (error) {
    console.error('[Provider Accept] Error:', error);
    return NextResponse.json({ error: 'Error procesando la aceptacion' }, { status: 500 });
  }
}
