import Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isStripeMock } from '@/lib/stripe-mode';

/**
 * Ordenes abandonadas en checkout (REACTIVACION.md F4).
 *
 * En auth & capture los bookings se crean ANTES del pago con status 'pending'
 * y sin provider_acceptance_deadline (lo setea el webhook al autorizar). Si el
 * cliente abandona el pago, esos bookings bloqueaban la agenda del proveedor
 * para siempre (la RPC de disponibilidad cuenta 'pending').
 *
 * Regla: orden 'pending' con mas de ORPHAN_AFTER_HOURS → se cancelan sus PIs
 * abiertos en Stripe (para cerrar la carrera con un pago tardio) y se cancelan
 * orden + bookings pending. No hubo cobro, asi que refund = 0.
 */
export const ORPHAN_AFTER_HOURS = 12;

const CANCELLABLE_PI = new Set([
  'requires_payment_method', 'requires_confirmation', 'requires_action', 'processing', 'requires_capture',
]);

export async function cleanupOrphanPendingOrders(supabase: SupabaseClient): Promise<{ orders: number; bookings: number; skipped: number }> {
  const cutoff = new Date(Date.now() - ORPHAN_AFTER_HOURS * 3600 * 1000).toISOString();
  const nowIso = new Date().toISOString();

  const { data: orders, error } = await supabase
    .from('orders')
    .select('id')
    .eq('status', 'pending')
    .lt('created_at', cutoff)
    .limit(200);

  if (error || !orders || orders.length === 0) {
    if (error) console.error('[OrphanOrders] Error buscando ordenes:', error.message);
    return { orders: 0, bookings: 0, skipped: 0 };
  }

  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  const stripe = !isStripeMock() && secretKey ? new Stripe(secretKey) : null;

  let cancelledOrders = 0;
  let cancelledBookings = 0;
  let skipped = 0;

  for (const order of orders) {
    // 1. Cerrar PIs abiertos de esta orden. Si alguno ya fue autorizado/capturado
    //    pero la orden sigue 'pending' (webhook atrasado), NO tocamos nada.
    if (stripe) {
      try {
        const res = await stripe.paymentIntents.search({ query: `metadata['orderId']:'${order.id}'` });
        if (res.data.some(pi => pi.status === 'succeeded')) {
          console.warn(`[OrphanOrders] Orden ${order.id} tiene PI capturado con orden pending — revisar manualmente`);
          skipped++;
          continue;
        }
        for (const pi of res.data) {
          if (CANCELLABLE_PI.has(pi.status)) {
            await stripe.paymentIntents.cancel(pi.id, { cancellation_reason: 'abandoned' });
          }
        }
      } catch (err) {
        console.error(`[OrphanOrders] Error con Stripe para orden ${order.id}, se omite:`, err);
        skipped++;
        continue;
      }
    }

    // 2. Cancelar bookings pending de la orden
    const { data: updated, error: bErr } = await supabase
      .from('bookings')
      .update({ status: 'cancelled', cancelled_at: nowIso, refund_amount: 0, refund_percent: 0, commission: 0, updated_at: nowIso })
      .eq('order_id', order.id)
      .eq('status', 'pending')
      .is('provider_acceptance_deadline', null)
      .select('id');
    if (bErr) {
      console.error(`[OrphanOrders] Error cancelando bookings de ${order.id}:`, bErr.message);
      skipped++;
      continue;
    }
    cancelledBookings += updated?.length ?? 0;

    // 3. Cancelar la orden (solo si sigue pending)
    const { error: oErr } = await supabase
      .from('orders')
      .update({ status: 'cancelled', updated_at: nowIso })
      .eq('id', order.id)
      .eq('status', 'pending');
    if (oErr) {
      console.error(`[OrphanOrders] Error cancelando orden ${order.id}:`, oErr.message);
      continue;
    }
    cancelledOrders++;
  }

  console.log(`[OrphanOrders] Ordenes canceladas=${cancelledOrders} bookings=${cancelledBookings} omitidas=${skipped}`);
  return { orders: cancelledOrders, bookings: cancelledBookings, skipped };
}
