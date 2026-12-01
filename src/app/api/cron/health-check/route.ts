import { NextResponse } from 'next/server';
import { isAuthorizedCron } from '@/lib/cron-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { alertAdmins } from '@/lib/alerts';

/**
 * Chequeo diario de salud. Si encuentra algo atascado o fallido manda un
 * email a los admins (ver src/lib/alerts.ts). Si todo esta bien no envia nada.
 *
 * Revisa:
 *  - Ordenes 'authorized' con mas de 3 dias: riesgo de que venza la
 *    autorizacion de Stripe (~7 dias) y el proveedor no cobre.
 *  - Bookings 'pending' con deadline de aceptacion vencido hace mas de 26 h:
 *    el cron expire-pending-bookings no esta corriendo.
 *  - Emails fallidos (failed_emails) en las ultimas 24 h.
 *  - WhatsApp fallidos (whatsapp_events.status='failed') en las ultimas 24 h.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = createAdminSupabaseClient();
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
  const issues: string[] = [];

  const [stuckOrders, overdueBookings, failedEmails, failedWa] = await Promise.all([
    supabase.from('orders').select('id', { count: 'exact', head: true })
      .eq('status', 'authorized').lt('created_at', hoursAgo(72)),
    supabase.from('bookings').select('id', { count: 'exact', head: true })
      .eq('status', 'pending').not('provider_acceptance_deadline', 'is', null)
      .lt('provider_acceptance_deadline', hoursAgo(26)),
    supabase.from('failed_emails').select('id', { count: 'exact', head: true })
      .gte('created_at', hoursAgo(24)),
    supabase.from('whatsapp_events').select('id', { count: 'exact', head: true })
      .eq('status', 'failed').gte('created_at', hoursAgo(24)),
  ]);

  const checks: [string, { count: number | null; error: { message: string } | null }, string][] = [
    ['ordenes autorizadas hace mas de 3 dias sin cobrar', stuckOrders, 'Revisar en admin; la autorizacion vence ~7 dias'],
    ['reservas pending con deadline vencido hace mas de 26 h', overdueBookings, 'El cron expire-pending-bookings no esta corriendo'],
    ['emails fallidos en 24 h', failedEmails, 'Ver tabla failed_emails'],
    ['WhatsApp fallidos en 24 h', failedWa, 'Ver admin → WhatsApp → Actividad'],
  ];

  const result: Record<string, number | string> = {};
  for (const [label, res, hint] of checks) {
    if (res.error) {
      issues.push(`No se pudo revisar "${label}": ${res.error.message}`);
      result[label] = 'error';
      continue;
    }
    const n = res.count ?? 0;
    result[label] = n;
    if (n > 0) issues.push(`${n} ${label}. ${hint}.`);
  }

  if (issues.length > 0) {
    await alertAdmins(`Chequeo de salud: ${issues.length} pendiente(s)`, issues);
  }

  console.log('[HealthCheck]', JSON.stringify(result));
  return NextResponse.json({ ok: issues.length === 0, result });
}
