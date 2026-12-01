import { NextRequest, NextResponse } from 'next/server';
import { isStripeMock } from '@/lib/stripe-mode';
import Stripe from 'stripe';
import { requireAuth, isAuthError } from '@/lib/auth/api-auth';
import { validateBody, CreatePaymentIntentSchema } from '@/lib/validations/api-schemas';
import { MIN_BOOKING_ADVANCE_HOURS } from '@/lib/constants';
import { mexicoCityDateTime } from '@/lib/timezone';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { computeExpectedBookingTotal, isUnderpriced, AMOUNT_TOLERANCE_MXN } from '@/lib/payment-amount';

/**
 * Suma los totales de los bookings de la orden tras verificar cada uno contra
 * los precios actuales del servicio/extras/campana. Usa service-role para leer
 * servicios aunque esten pausados (y detectarlo).
 */
async function computeServerAmount(
  orderId: string | undefined,
  bookingId: string | undefined,
): Promise<{ amount: number } | { error: string }> {
  const admin = createAdminSupabaseClient();
  let query = admin
    .from('bookings')
    .select('id, service_id, guest_count, event_hours, total, selected_extras, campaign_id, status')
    .neq('status', 'cancelled')
    .neq('status', 'rejected');
  query = orderId ? query.eq('order_id', orderId) : query.eq('id', bookingId!);
  const { data: bookings, error } = await query;
  if (error || !bookings || bookings.length === 0) {
    return { error: 'No se encontraron reservas para esta orden.' };
  }

  let amount = 0;
  for (const b of bookings) {
    const [{ data: service }, { data: extras }] = await Promise.all([
      admin.from('services').select('base_price, price_unit, status').eq('id', b.service_id).single(),
      admin.from('extras').select('id, price').eq('service_id', b.service_id),
    ]);
    if (!service || service.status !== 'active') {
      return { error: 'Uno de los servicios ya no esta disponible. Actualiza tu carrito.' };
    }

    let discountPct = 0;
    if (b.campaign_id) {
      const { data: campaign } = await admin.from('campaigns').select('discount_pct').eq('id', b.campaign_id).maybeSingle();
      discountPct = campaign?.discount_pct ?? 0;
    }

    const { expected, missingExtra } = computeExpectedBookingTotal(service, b, extras || [], discountPct);
    if (missingExtra) {
      return { error: 'Uno de los extras seleccionados ya no existe. Actualiza tu carrito.' };
    }
    if (isUnderpriced(Number(b.total), expected)) {
      console.error(`[Stripe] Booking ${b.id} total=${b.total} < esperado=${expected}`);
      return { error: 'El precio de uno de los servicios cambio. Actualiza tu carrito e intenta de nuevo.' };
    }
    amount += Number(b.total);
  }

  return { amount: Math.round(amount * 100) / 100 };
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth();
    if (isAuthError(auth)) return auth;

    const validation = await validateBody(request, CreatePaymentIntentSchema);
    if (validation.error !== null) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }
    const { bookingId, orderId, amount: clientAmount, metadata } = validation.data!

    // Verify the order/booking belongs to this user
    const { supabase } = auth;
    if (orderId) {
      const { data: order } = await supabase.from('orders').select('client_id, discount_total').eq('id', orderId).single();
      if (!order || order.client_id !== auth.user.id) {
        return NextResponse.json({ error: 'Orden no encontrada o no autorizada' }, { status: 403 });
      }

      // Validate 24h minimum advance for all bookings in the order
      const { data: orderBookings } = await supabase
        .from('bookings')
        .select('id, event_date, start_time')
        .eq('order_id', orderId);

      if (orderBookings && orderBookings.length > 0) {
        const now = new Date();
        for (const b of orderBookings) {
          const eventStart = mexicoCityDateTime(b.event_date, b.start_time);
          const hoursUntilEvent = (eventStart.getTime() - now.getTime()) / (1000 * 60 * 60);
          if (hoursUntilEvent < MIN_BOOKING_ADVANCE_HOURS) {
            return NextResponse.json(
              { error: `Todas las reservas deben tener al menos ${MIN_BOOKING_ADVANCE_HOURS}h de antelacion. Ajusta la fecha u hora.` },
              { status: 400 }
            );
          }
        }
      }

      // Validate campaign discounts server-side.
      // For each booking with a campaign_id snapshotted:
      //   - Fetch the actual campaign by id (not by service lookup, to cover provider promos)
      //   - Verify status='active', dates in range, usage_limit not exceeded
      //   - Verify the service is still subscribed to the campaign
      //   - For provider promos, verify coupon_code matches the snapshot
      // Siempre se valida (no solo si order.discount_total > 0): el cliente controla
      // order.discount_total, asi que no puede ser la condicion de entrada.
      {
        const { data: bookings } = await supabase
          .from('bookings')
          .select('service_id, campaign_id, coupon_code')
          .eq('order_id', orderId)
          .not('campaign_id', 'is', null);

        if (bookings && bookings.length > 0) {
          const now = new Date().toISOString();
          for (const b of bookings) {
            const { data: campaign } = await supabase
              .from('campaigns')
              .select('*')
              .eq('id', b.campaign_id)
              .maybeSingle();

            if (!campaign) {
              return NextResponse.json({ error: 'Una campana de descuento ya no existe. Vuelve a crear la orden.' }, { status: 400 });
            }
            if (campaign.status !== 'active' || campaign.start_date > now || campaign.end_date < now) {
              return NextResponse.json({ error: 'Una campana de descuento ya no es valida. Vuelve a crear la orden.' }, { status: 400 });
            }
            if (campaign.usage_limit != null && (campaign.used_count ?? 0) >= campaign.usage_limit) {
              return NextResponse.json({ error: 'Un cupon ya alcanzo su limite de usos. Vuelve a crear la orden.' }, { status: 400 });
            }

            // Verify subscription still active for this service
            const { data: sub } = await supabase
              .from('campaign_subscriptions')
              .select('id')
              .eq('campaign_id', campaign.id)
              .eq('service_id', b.service_id)
              .eq('status', 'active')
              .maybeSingle();
            if (!sub) {
              return NextResponse.json({ error: 'Un descuento ya no aplica a uno de tus servicios. Vuelve a crear la orden.' }, { status: 400 });
            }

            // Provider promos: verify coupon code matches
            if (campaign.source === 'provider') {
              if (!b.coupon_code || !campaign.coupon_code || b.coupon_code.toUpperCase() !== campaign.coupon_code.toUpperCase()) {
                return NextResponse.json({ error: 'El cupon ya no es valido. Vuelve a crear la orden.' }, { status: 400 });
              }
            }
          }
        }
      }
    } else if (bookingId) {
      const { data: booking } = await supabase.from('bookings').select('client_id').eq('id', bookingId).single();
      if (!booking || booking.client_id !== auth.user.id) {
        return NextResponse.json({ error: 'Reserva no encontrada o no autorizada' }, { status: 403 });
      }
    }

    // ── Monto calculado en servidor (nunca confiar en `amount` del body) ──
    const serverAmount = await computeServerAmount(orderId, bookingId);
    if ('error' in serverAmount) {
      return NextResponse.json({ error: serverAmount.error }, { status: 400 });
    }
    const amount = serverAmount.amount;
    if (Math.abs(amount - clientAmount) > AMOUNT_TOLERANCE_MXN) {
      console.warn(`[Stripe] Monto del cliente (${clientAmount}) difiere del servidor (${amount}) ref=${orderId || bookingId}`);
    }

    const amountInCents = Math.round(amount * 100);
    const refId = orderId || bookingId || 'unknown';

    const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
    const isMock = isStripeMock();

    if (isMock) {
      console.log('[Stripe] Mock mode — no secret key or placeholder');
      const fakeId = `pi_mock_${Date.now()}_${refId.slice(0, 8)}`;
      return NextResponse.json({ clientSecret: `${fakeId}_secret_mock`, paymentIntentId: fakeId });
    }

    if (!secretKey) {
      console.error("[Stripe] STRIPE_SECRET_KEY no configurada en produccion");
      return NextResponse.json({ error: "Pagos no disponibles temporalmente" }, { status: 503 });
    }

    console.log(`[Stripe] Creating PaymentIntent: amount=${amountInCents} currency=mxn ref=${refId} keyPrefix=${secretKey.substring(0, 12)}...`);

    const stripe = new Stripe(secretKey);

    const paymentIntent = await stripe.paymentIntents.create({
      amount: amountInCents,
      currency: 'mxn',
      capture_method: 'manual',
      metadata: {
        ...(orderId ? { orderId } : {}),
        ...(bookingId ? { bookingId } : {}),
        ...metadata,
      },
      automatic_payment_methods: { enabled: true },
    });

    console.log(`[Stripe] PaymentIntent created: ${paymentIntent.id}`);

    return NextResponse.json({ clientSecret: paymentIntent.client_secret, paymentIntentId: paymentIntent.id });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Error desconocido';
    const stripeError = error as { type?: string; code?: string; statusCode?: number };
    console.error('[Stripe] Error creando PaymentIntent:', {
      message,
      type: stripeError.type,
      code: stripeError.code,
      statusCode: stripeError.statusCode,
    });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
