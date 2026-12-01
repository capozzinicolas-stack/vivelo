/**
 * Valida que la peticion venga del cron de Vercel.
 * Si CRON_SECRET no esta definido se RECHAZA (antes `Bearer undefined` pasaba).
 */
export function isAuthorizedCron(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    console.error('[Cron] CRON_SECRET no configurado — peticion rechazada');
    return false;
  }
  return request.headers.get('authorization') === `Bearer ${secret}`;
}
