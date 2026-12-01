/**
 * Modo mock de Stripe SOLO fuera de produccion.
 * En produccion, si falta STRIPE_SECRET_KEY, las rutas deben fallar ruidosamente
 * (nunca simular un cobro). Ver REACTIVACION.md F2.
 */
export function isStripeMock(): boolean {
  if (process.env.NODE_ENV === 'production') return false;
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  return !key || key === 'sk_test_placeholder';
}
