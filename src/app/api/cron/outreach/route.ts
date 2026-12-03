import { NextResponse } from 'next/server';
import { isAuthorizedCron } from '@/lib/cron-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { processDueOutreach } from '@/lib/prospecting/outreach-runner';
import { alertAdmins } from '@/lib/alerts';

export const maxDuration = 60;

/**
 * Cron diario de la cadencia de WhatsApp (dia 0 / 7 / 14).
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
    const failed = summary.results.filter(r => r.outcome === 'failed');
    if (failed.length) {
      await alertAdmins('Mensajes de prospeccion fallaron', failed.map(f => `${f.business} (paso ${f.step}, ${f.template}): ${f.error}`));
    }
    const count = (o: string) => summary.results.filter(r => r.outcome === o).length;
    const out = {
      enabled: summary.enabled,
      sent: count('sent'),
      failed: failed.length,
      wouldSend: count('would_send'),
      waitingTemplate: count('no_template'),
      markedLost: summary.markedLost,
      capRemaining: summary.remaining,
    };
    console.log('[Outreach]', JSON.stringify(out));
    return NextResponse.json(out);
  } catch (err) {
    console.error('[Outreach] Error:', err);
    await alertAdmins('Cron de prospeccion por WhatsApp fallo', [(err as Error).message]);
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
