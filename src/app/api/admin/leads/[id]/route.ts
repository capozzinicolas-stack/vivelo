import { NextResponse } from 'next/server';
import { requireRole, isAuthError } from '@/lib/auth/api-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { UpdateLeadSchema, validateBody } from '@/lib/validations/api-schemas';
import { buildTimeline } from '@/lib/prospecting/pipeline';

const DETAIL_COLUMNS = 'id, business_name, status, source, category, subcategory, municipality, phone_e164, website, google_maps_url, rating, notes, touch_count, last_contacted_at, last_inbound_at, claim_opened_at, claimed_at, profile_id, opt_out_at, vivi_paused_at, vivi_pause_reason, next_action_at, created_at';

/** GET /api/admin/leads/[id] — ficha del lead con su historial (mensajes, juntas, hitos) */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;
  const { id } = await params;
  const supabase = createAdminSupabaseClient();
  const { data: lead } = await supabase.from('provider_leads').select(DETAIL_COLUMNS).eq('id', id).maybeSingle();
  if (!lead) return NextResponse.json({ error: 'Lead no encontrado' }, { status: 404 });
  const [ev, mt, conv] = await Promise.all([
    supabase.from('lead_outreach_events').select('direction, template_name, body, status, created_at')
      .eq('lead_id', id).order('created_at', { ascending: false }).limit(300),
    supabase.from('vivi_meetings').select('starts_at, status, meet_url, created_at').eq('lead_id', id).order('starts_at'),
    supabase.from('wa_conversations').select('id').eq('lead_id', id).maybeSingle(),
  ]);
  return NextResponse.json({
    data: {
      lead,
      meetings: mt.data || [],
      conversationId: conv.data?.id ?? null,
      timeline: buildTimeline((ev.data || []).reverse(), mt.data || [], lead),
    },
  });
}

/** PATCH /api/admin/leads/[id] — cambia status y/o notas de un lead */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;

  const { id } = await params;
  const { data: body, error: validationError } = await validateBody(request, UpdateLeadSchema);
  if (validationError || !body) return NextResponse.json({ error: validationError }, { status: 400 });

  const update: Record<string, unknown> = {};
  if (body.status !== undefined) {
    update.status = body.status;
    if (body.status === 'opted_out') update.opt_out_at = new Date().toISOString();
  }
  if (body.notes !== undefined) update.notes = body.notes;

  const supabase = createAdminSupabaseClient();
  const { data, error } = await supabase
    .from('provider_leads')
    .update(update)
    .eq('id', id)
    .select('*')
    .maybeSingle();

  if (error) {
    console.error('[Admin Leads] Error actualizando:', error.message);
    return NextResponse.json({ error: 'Error al actualizar el lead' }, { status: 500 });
  }
  if (!data) return NextResponse.json({ error: 'Lead no encontrado' }, { status: 404 });
  return NextResponse.json({ data });
}
