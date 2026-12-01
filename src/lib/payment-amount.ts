/**
 * Recalculo server-side del monto a autorizar en Stripe.
 *
 * Los bookings se insertan desde el cliente (RLS owner), por lo que su `total`
 * no es confiable. Antes de crear el PaymentIntent recomputamos el total
 * esperado de cada booking con los precios ACTUALES del servicio y sus extras,
 * replicando la formula de service-detail-client / carrito:
 *
 *   base_total   = base_price                 (por evento)
 *                = base_price × guest_count   (por persona / default)
 *                = base_price × event_hours   (por hora)
 *   extras_total = Σ extra.price × quantity
 *   pre_discount = base_total + extras_total
 *   discount     = Math.round(pre_discount × discount_pct / 100)
 *   total        = pre_discount - discount
 *
 * NO modifica commission.ts ni la logica de snapshots.
 */

export const AMOUNT_TOLERANCE_MXN = 1;

export interface PricingService {
  base_price: number;
  price_unit: string;
}

export interface PricingBooking {
  guest_count: number;
  event_hours: number;
  total: number;
  selected_extras?: { extra_id: string; quantity: number }[] | null;
}

export interface PricingExtra {
  id: string;
  price: number;
}

export function computeExpectedBookingTotal(
  service: PricingService,
  booking: PricingBooking,
  extras: PricingExtra[],
  discountPct: number,
): { expected: number; missingExtra: boolean } {
  let base = service.base_price;
  if (service.price_unit === 'por hora') base = service.base_price * booking.event_hours;
  else if (service.price_unit !== 'por evento') base = service.base_price * booking.guest_count;

  let missingExtra = false;
  let extrasTotal = 0;
  for (const sel of booking.selected_extras || []) {
    const extra = extras.find(e => e.id === sel.extra_id);
    if (!extra) {
      missingExtra = true;
      continue;
    }
    extrasTotal += extra.price * sel.quantity;
  }

  const pre = base + extrasTotal;
  const discount = discountPct > 0 ? Math.round(pre * (discountPct / 100)) : 0;
  return { expected: Math.round((pre - discount) * 100) / 100, missingExtra };
}

/** true si el total guardado esta por debajo de lo esperado (fuera de tolerancia). */
export function isUnderpriced(storedTotal: number, expected: number): boolean {
  return storedTotal < expected - AMOUNT_TOLERANCE_MXN;
}
