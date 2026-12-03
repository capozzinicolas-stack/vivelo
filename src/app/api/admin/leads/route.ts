import { NextResponse } from 'next/server';
import { requireRole, isAuthError } from '@/lib/auth/api-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { LEAD_STATUSES } from '@/lib/validations/api-schemas';
import { SOURCING_TARGETS, SOURCING_AREAS } from '@/lib/prospecting/targets';
import { getPlacesApiKey } from '@/lib/prospecting/places';
import { dailyRequestCap, scoreThreshold } from '@/lib/prospecting/sourcing';
import { outreachSendEnabled, outreachTemplateSet, outreachDailyCap } from '@/lib/prospecting/outreach';

const PAGE_SIZE = 50;

/**
 * GET /api/admin/leads?status=&category=&zone=&q=&page=
 * Lista de leads + conteos del embudo + ultimas busquedas + uso de la cuota.
 */
export async function GET(request: Request) {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;

  const url = new URL(request.url);
  const status = url.searchParams.get('status');
  const category = url.searchParams.get('category');
  const zone = url.searchParams.get('zone');
  const q = url.searchParams.get('q')?.trim();
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);

  const supabase = createAdminSupabaseClient();

  let query = supabase.from('provider_leads').select('*', { count: 'exact' });
  if (status && (LEAD_STATUSES as readonly string[]).includes(status)) query = query.eq('status', status);
  if (category) query = query.eq('category', category);
  if (zone) query = query.eq('zone', zone);
  if (q) {
    const safe = q.replace(/[%,()]/g, ' ');
    query = query.or(`business_name.ilike.%${safe}%,phone_e164.ilike.%${safe}%,municipality.ilike.%${safe}%`);
  }
  query = query
    .order('score', { ascending: false })
    .order('created_at', { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);

  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);

  const [list, all, runs, monthRuns] = await Promise.all([
    query,
    supabase.from('provider_leads').select('status, category').range(0, 19999),
    supabase.from('lead_sourcing_runs').select('*').order('created_at', { ascending: false }).limit(20),
    supabase.from('lead_sourcing_runs').select('api_requests, created_at').gte('created_at', monthStart.toISOString()),
  ]);

  if (list.error) {
    console.error('[Admin Leads] Error listando:', list.error.message);
    return NextResponse.json({ error: 'Error al listar leads' }, { status: 500 });
  }

  const statusCounts: Record<string, number> = {};
  const categoryCounts: Record<string, { total: number; qualified: number }> = {};
  for (const r of all.data || []) {
    statusCounts[r.status] = (statusCounts[r.status] || 0) + 1;
    const c = r.category || 'SIN_CATEGORIA';
    categoryCounts[c] ??= { total: 0, qualified: 0 };
    categoryCounts[c].total++;
    if (r.status === 'qualified') categoryCounts[c].qualified++;
  }

  const requestsMonth = (monthRuns.data || []).reduce((s, r) => s + (r.api_requests || 0), 0);
  const requestsToday = (monthRuns.data || [])
    .filter(r => new Date(r.created_at) >= dayStart)
    .reduce((s, r) => s + (r.api_requests || 0), 0);

  return NextResponse.json({
    data: list.data,
    total: list.count ?? 0,
    page,
    pageSize: PAGE_SIZE,
    statusCounts,
    categoryCounts,
    recentRuns: runs.data || [],
    usage: { requestsToday, requestsMonth, dailyCap: dailyRequestCap() },
    config: {
      keyConfigured: !!getPlacesApiKey(),
      enabled: process.env.PROSPECTING_ENABLED !== 'false',
      scoreThreshold: scoreThreshold(),
      targets: SOURCING_TARGETS,
      areas: SOURCING_AREAS.map(a => ({ municipality: a.municipality, zone: a.zone })),
      outreach: {
        sendEnabled: outreachSendEnabled(),
        templateSet: outreachTemplateSet(),
        dailyCap: outreachDailyCap(),
        kapsoConfigured: !!process.env.KAPSO_API_KEY && !!process.env.KAPSO_PHONE_NUMBER_ID,
        webhookConfigured: !!process.env.KAPSO_WEBHOOK_SECRET,
      },
    },
  });
}
