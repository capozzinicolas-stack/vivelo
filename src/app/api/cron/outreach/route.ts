import { NextResponse } from 'next/server';
import { isAuthorizedCron } from '@/lib/cron-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { processDueOutreach } from '@/lib/prospecting/outreach-runner';
import { processRecovery } from '@/lib/prospecting/recovery-runner';
import { alertAdmins } from '@/lib/alerts';

export const maxDuration = 60;

/**
 * Cron diario de la cadencia de WhatsApp (dia 0 / 7 / 14) y de los
 * recordatorios a quien se quedo a medias (abrio el link o reclamo sin terminar).
 * Solo toca leads que un admin aprobo. Con OUTREACH_SEND_ENABLED distinto
 * de 'true' no envia nada: devuelve lo que enviaria.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = createAdminSupabaseClient();
  try {
    const summary = await processDueOutreach(supabase);
    const recovery = await processRecovery(supabase, summary.remaining).catch(err => {
      console.error('[Outreach] Recordatorios fallaron:', err);
      return null;
    });
    const failed = summary.results.filter(r => r.outcome === 'failed');
    const recoveryFailed = (recovery?.results || []).filter(r => r.outcome === 'failed');
    if (failed.length || recoveryFailed.length) {
      await alertAdmins('Mensajes de prospeccion fallaron', [
        ...failed.map(f => `${f.business} (paso ${f.step}, ${f.template}): ${f.error}`),
        ...recoveryFailed.map(f => `${f.business} (recordatorio ${f.family} #${f.touch}): ${f.error}`),
      ]);
    }
    const count = (o: string) => summary.results.filter(r => r.outcome === o).length;
    const out = {
      enabled: summary.enabled,
      sent: count('sent'),
      failed: failed.length,
      wouldSend: count('would_send'),
      waitingTemplate: count('no_template'),
      markedLost: summary.markedLost,
      capRemaining: recovery?.remaining ?? summary.remaining,
      recovery: recovery
        ? {
            sent: recovery.results.filter(r => r.outcome === 'sent').length,
            failed: recoveryFailed.length,
            wouldSend: recovery.results.filter(r => r.outcome === 'would_send').length,
            waitingTemplate: recovery.results.filter(r => r.outcome === 'no_template').length,
          }
        : 'error',
    };
    console.log('[Outreach]', JSON.stringify(out));
    return NextResponse.json(out);
  } catch (err) {
    console.error('[Outreach] Error:', err);
    await alertAdmins('Cron de prospeccion por WhatsApp fallo', [(err as Error).message]);
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
