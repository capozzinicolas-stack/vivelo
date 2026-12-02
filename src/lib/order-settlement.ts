import Stripe from 'stripe';
import { alertAdmins, errorMessage } from '@/lib/alerts';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isStripeMock } from '@/lib/stripe-mode';

/**
 * Liquidacion del PaymentIntent de una orden (auth & capture).
 *
 * Fuente unica de verdad para decidir capturar / cancelar el hold una vez que
 * todos los bookings de la orden estan resueltos. La usan accept, reject y el
 * cron de expiracion, y el cron la reintenta para ordenes que se quedaron en
 * 'authorized' porque Stripe fallo (REACTIVACION.md F5).
 */

// Estados que implican que el proveedor acepto y el servicio se cobra.
const BILLABLE_STATUSES = new Set(['confirmed', 'in_progress', 'completed', 'in_review']);
const VOID_STATUSES = new Set(['rejected', 'cancelled']);

export type SettlementDecision =
  | { action: 'wait' }
  | { action: 'cancel' }
  | { action: 'capture'; amountCents: number };

export function decideSettlement(bookings: { status: string; total: number | null }[]): SettlementDecision {
  if (bookings.length === 0) return { action: 'wait' };
  if (bookings.some(b => !BILLABLE_STATUSES.has(b.status) && !VOID_STATUSES.has(b.status))) {
    return { action: 'wait' }; // algun booking sigue pending
  }
  const billable = bookings
    .filter(b => BILLABLE_STATUSES.has(b.status))
    .reduce((sum, b) => sum + (b.total || 0), 0);
  if (billable <= 0) return { action: 'cancel' };
  return { action: 'capture', amountCents: Math.round(billable * 100) };
}

export type SettlementResult =
  | 'waiting'
  | 'captured'
  | 'cancelled'
  | 'already_settled'
  | 'no_payment_intent'
  | 'error';

export async function settleOrderPayment(
  supabase: SupabaseClient,
  orderId: string,
  logPrefix = '[Settlement]'
): Promise<SettlementResult> {
  const { data: order, error: orderErr } = await supabase
    .from('orders')
    .select('id, status, stripe_payment_intent_id')
    .eq('id', orderId)
    .single();

  if (orderErr || !order) {
    console.error(`${logPrefix} Orden ${orderId} no encontrada:`, orderErr);
    return 'error';
  }
  if (order.status !== 'authorized') return 'already_settled';

  const { data: bookings, error: bErr } = await supabase
    .from('bookings')
    .select('status, total')
    .eq('order_id', orderId);

  if (bErr || !bookings) {
    console.error(`${logPrefix} No se pudieron leer bookings de ${orderId}:`, bErr);
    return 'error';
  }

  const decision = decideSettlement(bookings);
  if (decision.action === 'wait') return 'waiting';

  const markOrder = (status: 'cancelled' | 'paid') =>
    supabase
      .from('orders')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', orderId)
      .eq('status', 'authorized');

  if (isStripeMock()) {
    if (decision.action === 'cancel') await markOrder('cancelled');
    return decision.action === 'cancel' ? 'cancelled' : 'captured';
  }

  const piId = order.stripe_payment_intent_id as string | null;
  if (!piId) {
    console.error(`${logPrefix} Orden ${orderId} authorized sin PaymentIntent`);
    return 'no_payment_intent';
  }

  try {
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!.trim());
    const pi = await stripe.paymentIntents.retrieve(piId);

    // Estado ya resuelto en Stripe: solo alinear la DB (el webhook tambien lo hace).
    if (pi.status === 'succeeded') {
      await markOrder('paid');
      return 'already_settled';
    }
    if (pi.status === 'canceled') {
      await markOrder('cancelled');
      return 'already_settled';
    }
    if (pi.status !== 'requires_capture') {
      console.error(`${logPrefix} PI ${piId} en estado inesperado '${pi.status}'`);
      return 'error';
    }

    if (decision.action === 'cancel') {
      await stripe.paymentIntents.cancel(piId, {}, { idempotencyKey: `settle-cancel-${orderId}` });
      await markOrder('cancelled');
      console.log(`${logPrefix} PI ${piId} cancelado (orden ${orderId})`);
      return 'cancelled';
    }

    let amount = decision.amountCents;
    if (amount > pi.amount_capturable) {
      console.error(
        `${logPrefix} Monto a capturar ${amount} > capturable ${pi.amount_capturable} en PI ${piId}; se captura lo autorizado`
      );
      amount = pi.amount_capturable;
    }

    await stripe.paymentIntents.capture(
      piId,
      amount === pi.amount_capturable ? {} : { amount_to_capture: amount },
      { idempotencyKey: `settle-capture-${orderId}-${amount}` }
    );
    console.log(`${logPrefix} PI ${piId} capturado: ${amount / 100} MXN (orden ${orderId})`);
    // order → 'paid' lo hace el webhook payment_intent.succeeded
    return 'captured';
  } catch (err) {
    console.error(`${logPrefix} Fallo liquidando orden ${orderId} (se reintenta por cron):`, err);
    await alertAdmins('Fallo la captura/liberacion de un pago', [
      `Orden: ${orderId}`,
      `Error: ${errorMessage(err)}`,
      'El cron expire-pending-bookings la reintenta; si la autorizacion vence (~7 dias) el proveedor no cobra.',
    ]);
    return 'error';
  }
}

/**
 * Reintenta ordenes 'authorized' cuyos bookings ya estan todos resueltos.
 * Si la captura fallo al aceptar, aqui se vuelve a intentar.
 */
export async function retryStuckSettlements(supabase: SupabaseClient): Promise<Record<SettlementResult, number>> {
  const counts: Record<SettlementResult, number> = {
    waiting: 0, captured: 0, cancelled: 0, already_settled: 0, no_payment_intent: 0, error: 0,
  };

  const { data: orders, error } = await supabase
    .from('orders')
    .select('id')
    .eq('status', 'authorized')
    .limit(100);

  if (error || !orders) {
    console.error('[Settlement Retry] Error leyendo ordenes authorized:', error);
    return counts;
  }

  for (const o of orders) {
    const result = await settleOrderPayment(supabase, o.id, '[Settlement Retry]');
    counts[result]++;
  }
  return counts;
}
