import { NextResponse } from 'next/server';
import { requireRole, isAuthError } from '@/lib/auth/api-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { RunLeadSearchSchema, validateBody } from '@/lib/validations/api-schemas';
import { SOURCING_TARGETS, SOURCING_AREAS, buildQuery } from '@/lib/prospecting/targets';
import { getPlacesApiKey } from '@/lib/prospecting/places';
import { runPlannedQuery, requestsUsedToday, dailyRequestCap } from '@/lib/prospecting/sourcing';

export const maxDuration = 60;

/**
 * POST /api/admin/leads/search { targetKey, municipality }
 * Corre una busqueda puntual desde el panel. Cuenta contra el mismo tope
 * diario que el cron.
 */
export async function POST(request: Request) {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;

  const { data: body, error: validationError } = await validateBody(request, RunLeadSearchSchema);
  if (validationError || !body) return NextResponse.json({ error: validationError }, { status: 400 });

  const target = SOURCING_TARGETS.find(t => t.key === body.targetKey);
  const area = SOURCING_AREAS.find(a => a.municipality === body.municipality);
  if (!target || !area) {
    return NextResponse.json({ error: 'Categoria o municipio invalido' }, { status: 400 });
  }
  if (!getPlacesApiKey()) {
    return NextResponse.json({ error: 'Falta configurar GOOGLE_PLACES_API_KEY' }, { status: 503 });
  }

  const supabase = createAdminSupabaseClient();
  const remaining = dailyRequestCap() - (await requestsUsedToday(supabase));
  if (remaining <= 0) {
    return NextResponse.json({ error: 'Se alcanzo el tope diario de busquedas' }, { status: 429 });
  }

  const summary = await runPlannedQuery(
    supabase,
    { target, area, query: buildQuery(target, area) },
    { triggeredBy: 'admin', createdBy: auth.user.id, maxPages: Math.min(3, remaining) }
  );

  if (summary.error) {
    return NextResponse.json({ error: summary.error, summary }, { status: 502 });
  }
  return NextResponse.json({ summary });
}
