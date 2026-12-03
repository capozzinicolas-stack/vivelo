import { NextResponse } from 'next/server';
import { requireRole, isAuthError } from '@/lib/auth/api-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { buildFunnel, goalProgress, attentionItems, FUNNEL_GOAL, type FunnelLead } from '@/lib/prospecting/funnel';
import { sentToday } from '@/lib/prospecting/outreach-runner';
import { outreachDailyCap } from '@/lib/prospecting/outreach';

const LEAD_COLUMNS = 'id, business_name, status, category, municipality, outreach_approved_at, touch_count, last_contacted_at, last_inbound_at, claim_opened_at, claimed_at, profile_id, opt_out_at, vivi_paused_at, vivi_pause_reason';

/**
 * GET /api/admin/leads/funnel — embudo de prospeccion, avance contra la meta,
 * desglose por categoria y municipio, y pendientes que necesitan a alguien.
 */
export async function GET() {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;

  const supabase = createAdminSupabaseClient();
  const now = new Date();
  const since = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString();

  const [leads, activeServices, contactsToday, failedRuns] = await Promise.all([
    supabase.from('provider_leads').select(LEAD_COLUMNS).range(0, 19999),
    supabase.from('services').select('provider_id').eq('status', 'active').range(0, 19999),
    sentToday(supabase, now),
    supabase.from('lead_sourcing_runs').select('id, query, error, created_at').not('error', 'is', null).gte('created_at', since).order('created_at', { ascending: false }).limit(10),
  ]);

  if (leads.error || activeServices.error) {
    console.error('[Admin Funnel] Error:', leads.error?.message || activeServices.error?.message);
    return NextResponse.json({ error: 'Error al calcular el embudo' }, { status: 500 });
  }

  const activeProfiles = new Set((activeServices.data || []).map(s => s.provider_id as string));
  const rows = (leads.data || []) as FunnelLead[];

  return NextResponse.json({
    funnel: buildFunnel(rows, activeProfiles),
    goal: goalProgress(activeProfiles.size, now),
    targets: FUNNEL_GOAL,
    contactsToday,
    dailyCap: outreachDailyCap(),
    attention: attentionItems(rows),
    failedRuns: failedRuns.data || [],
  });
}
