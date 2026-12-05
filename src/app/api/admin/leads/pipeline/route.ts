import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requireRole, isAuthError } from '@/lib/auth/api-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { buildPipeline, type PipelineLead, type PipelineFacts } from '@/lib/prospecting/pipeline';

const LEAD_COLUMNS = 'id, business_name, status, source, category, subcategory, municipality, touch_count, last_contacted_at, last_inbound_at, claim_opened_at, claimed_at, profile_id, opt_out_at, vivi_paused_at, vivi_pause_reason, next_action_at';
const CHUNK = 150;

/** .in() por partes para no pasarse del largo de la URL */
async function inChunks<T>(ids: string[], run: (part: string[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data, error } = await run(ids.slice(i, i + CHUNK));
    if (error) throw new Error(error.message);
    out.push(...(data || []));
  }
  return out;
}

async function loadPipeline(supabase: SupabaseClient, now: Date) {
  const { data: leadRows, error } = await supabase.from('provider_leads').select(LEAD_COLUMNS)
    .or('touch_count.gt.0,last_contacted_at.not.is.null,last_inbound_at.not.is.null')
    .order('updated_at', { ascending: false })
    .limit(2000);
  if (error) throw new Error(error.message);
  const leads = (leadRows || []) as PipelineLead[];
  const ids = leads.map(l => l.id);
  const profileIds = [...new Set(leads.map(l => l.profile_id).filter((x): x is string => !!x))];

  const [meetings, convs, active, sales] = await Promise.all([
    inChunks<{ lead_id: string; starts_at: string; status: string }>(ids, part =>
      supabase.from('vivi_meetings').select('lead_id, starts_at, status').in('lead_id', part).neq('status', 'cancelled')),
    inChunks<{ id: string; lead_id: string; last_message_at: string | null; last_message_preview: string | null; last_direction: string | null }>(ids, part =>
      supabase.from('wa_conversations').select('id, lead_id, last_message_at, last_message_preview, last_direction').in('lead_id', part)),
    inChunks<{ provider_id: string }>(profileIds, part =>
      supabase.from('services').select('provider_id').in('provider_id', part).eq('status', 'active')),
    inChunks<{ provider_id: string }>(profileIds, part =>
      supabase.from('bookings').select('provider_id').in('provider_id', part).in('status', ['confirmed', 'in_progress', 'completed'])),
  ]);

  const nowIso = now.toISOString();
  const nextMeeting = new Map<string, string>();
  const hadMeeting = new Set<string>();
  for (const m of meetings) {
    hadMeeting.add(m.lead_id);
    if (m.status === 'scheduled' && m.starts_at > nowIso) {
      const cur = nextMeeting.get(m.lead_id);
      if (!cur || m.starts_at < cur) nextMeeting.set(m.lead_id, m.starts_at);
    }
  }
  const convByLead = new Map(convs.map(c => [c.lead_id, c]));
  const activeSet = new Set(active.map(s => s.provider_id));
  const saleSet = new Set(sales.map(s => s.provider_id));

  const facts = (l: PipelineLead): PipelineFacts => ({
    meetingAt: nextMeeting.get(l.id) ?? null,
    hadMeeting: hadMeeting.has(l.id),
    hasActiveService: !!l.profile_id && activeSet.has(l.profile_id),
    hasSale: !!l.profile_id && saleSet.has(l.profile_id),
  });
  return buildPipeline(leads, facts, l => convByLead.get(l.id) ?? null, now);
}

/**
 * GET /api/admin/leads/pipeline — leads contactados con su columna del
 * pipeline (calculada con hechos), ultimo mensaje y banderas.
 */
export async function GET() {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;
  try {
    const cards = await loadPipeline(createAdminSupabaseClient(), new Date());
    return NextResponse.json({ data: cards });
  } catch (err) {
    console.error('[Pipeline] Error:', err);
    return NextResponse.json({ error: 'No se pudo cargar el pipeline' }, { status: 500 });
  }
}
