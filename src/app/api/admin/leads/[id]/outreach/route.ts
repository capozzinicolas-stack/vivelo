import { NextResponse } from 'next/server';
import { requireRole, isAuthError } from '@/lib/auth/api-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { LeadOutreachActionSchema, validateBody } from '@/lib/validations/api-schemas';
import { ensureClaimToken } from '@/lib/prospecting/claims';
import { getOutreachLead, sendOutreachStep, pauseVivi } from '@/lib/prospecting/outreach-runner';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * GET  /api/admin/leads/[id]/outreach — bitacora de mensajes del lead
 * POST /api/admin/leads/[id]/outreach { action: 'approve' | 'stop' }
 *   approve: lo mete a la cadencia. Si el envio esta prendido, el primer
 *            mensaje sale de inmediato; si no, queda en cola.
 *   stop:    saca al lead de la cadencia (no borra lo enviado).
 *   vivi_pause / vivi_resume: Vivi deja de / vuelve a contestarle.
 */
export async function GET(_request: Request, { params }: RouteContext) {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;
  const { id } = await params;
  const { data, error } = await createAdminSupabaseClient()
    .from('lead_outreach_events')
    .select('*')
    .eq('lead_id', id)
    .order('created_at', { ascending: true })
    .limit(100);
  if (error) return NextResponse.json({ error: 'Error al leer mensajes' }, { status: 500 });
  return NextResponse.json({ data });
}

export async function POST(request: Request, { params }: RouteContext) {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;

  const { id } = await params;
  const { data: body, error: validationError } = await validateBody(request, LeadOutreachActionSchema);
  if (validationError || !body) return NextResponse.json({ error: validationError }, { status: 400 });

  const supabase = createAdminSupabaseClient();
  const lead = await getOutreachLead(supabase, id);
  if (!lead) return NextResponse.json({ error: 'Lead no encontrado' }, { status: 404 });

  if (body.action === 'vivi_pause') {
    await pauseVivi(supabase, id, 'Pausada manualmente por un admin');
    return NextResponse.json({ ok: true, viviPaused: true });
  }
  if (body.action === 'vivi_resume') {
    await supabase.from('provider_leads').update({ vivi_paused_at: null, vivi_pause_reason: null }).eq('id', id);
    return NextResponse.json({ ok: true, viviPaused: false });
  }

  if (body.action === 'stop') {
    await supabase.from('provider_leads').update({ outreach_approved_at: null, next_action_at: null }).eq('id', id);
    return NextResponse.json({ ok: true, stopped: true });
  }

  if (lead.status !== 'qualified') return NextResponse.json({ error: 'Solo se aprueban leads calificados' }, { status: 409 });
  if (!lead.phone_e164) return NextResponse.json({ error: 'El lead no tiene telefono' }, { status: 409 });
  if (lead.opt_out_at) return NextResponse.json({ error: 'El lead pidio no recibir mensajes' }, { status: 409 });
  if (lead.outreach_approved_at) return NextResponse.json({ error: 'Ya esta aprobado' }, { status: 409 });

  await ensureClaimToken(supabase, id);
  const now = new Date();
  const { error } = await supabase
    .from('provider_leads')
    .update({ outreach_approved_at: now.toISOString(), outreach_approved_by: auth.user.id, next_action_at: now.toISOString() })
    .eq('id', id)
    .is('outreach_approved_at', null);
  if (error) return NextResponse.json({ error: 'No se pudo aprobar' }, { status: 500 });

  const fresh = await getOutreachLead(supabase, id);
  const result = fresh ? await sendOutreachStep(supabase, fresh, 1, now) : null;
  return NextResponse.json({ ok: true, result });
}
