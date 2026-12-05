import { NextResponse } from 'next/server';
import { isAuthorizedCron } from '@/lib/cron-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { processRecovery } from '@/lib/prospecting/recovery-runner';
import { alertAdmins } from '@/lib/alerts';

export const maxDuration = 60;

/**
 * Cron de la manana (9:00 CDMX): recordatorios de texto libre a los leads que
 * escribieron despues del envio de las 11:00 del dia anterior, antes de que
 * se cierre su ventana de 24 h: los "estoy en un evento / ocupado" y los que
 * mostraron interes pero no avanzaron (con oferta de videollamada si hay
 * agenda). El cron de las 11:00 (outreach) cubre a los que escribieron en la manana.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const { enabled, results } = await processRecovery(createAdminSupabaseClient(), 0, new Date(), { onlyText: true });
    const failed = results.filter(r => r.outcome === 'failed');
    if (failed.length) {
      await alertAdmins('Seguimiento de la manana: fallaron envios', failed.map(f => `${f.business}: ${f.error}`));
    }
    return NextResponse.json({
      enabled,
      sent: results.filter(r => r.outcome === 'sent').length,
      wouldSend: results.filter(r => r.outcome === 'would_send').length,
      failed: failed.length,
    });
  } catch (err) {
    console.error('[BusyFollowup] Error:', err);
    return NextResponse.json({ error: 'Error en seguimiento a ocupados' }, { status: 500 });
  }
}
