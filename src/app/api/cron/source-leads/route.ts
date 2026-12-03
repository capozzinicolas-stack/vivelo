import { NextResponse } from 'next/server';
import { isAuthorizedCron } from '@/lib/cron-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { runDailySourcing } from '@/lib/prospecting/sourcing';
import { getPlacesApiKey } from '@/lib/prospecting/places';
import { alertAdmins } from '@/lib/alerts';

export const maxDuration = 60;

/**
 * Cron diario de sourcing de proveedores (REACTIVACION.md 4.1).
 * Corre las proximas busquedas pendientes (categoria x municipio) en Google
 * Places hasta el tope diario PROSPECTING_DAILY_REQUESTS.
 * PROSPECTING_ENABLED=false lo pausa sin redeploy de codigo.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (process.env.PROSPECTING_ENABLED === 'false') {
    return NextResponse.json({ skipped: 'PROSPECTING_ENABLED=false' });
  }
  if (!getPlacesApiKey()) {
    return NextResponse.json({ skipped: 'Sin llave de Google Places' });
  }

  const supabase = createAdminSupabaseClient();
  const { runs, capRemaining } = await runDailySourcing(supabase);

  const totals = runs.reduce(
    (a, r) => ({ newLeads: a.newLeads + r.newLeads, qualified: a.qualified + r.qualified, requests: a.requests + r.requests }),
    { newLeads: 0, qualified: 0, requests: 0 }
  );
  const failed = runs.find(r => r.error);
  if (failed) {
    await alertAdmins('Sourcing de proveedores fallo', [
      `Busqueda: ${failed.query}`,
      `Error: ${failed.error}`,
      'El cron se detuvo para no gastar llamadas. Revisa la llave GOOGLE_PLACES_API_KEY y la cuota en Google Cloud.',
    ]);
  }

  console.log('[SourceLeads]', JSON.stringify({ queries: runs.length, ...totals, capRemaining }));
  return NextResponse.json({ queries: runs.length, ...totals, capRemaining, error: failed?.error ?? null });
}
