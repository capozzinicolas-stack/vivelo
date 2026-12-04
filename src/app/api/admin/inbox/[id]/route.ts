import { NextResponse } from 'next/server';
import { requireRole, isAuthError } from '@/lib/auth/api-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { InboxUpdateSchema, validateBody } from '@/lib/validations/api-schemas';
import { pauseVivi } from '@/lib/prospecting/outreach-runner';
import { windowOpen } from '@/lib/wa-inbox';

type RouteContext = { params: Promise<{ id: string }> };

/** GET /api/admin/inbox/[id] — mensajes, notas y ficha del contacto. ?read=1 marca como leida. */
export async function GET(request: Request, { params }: RouteContext) {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;
  const { id } = await params;
  const supabase = createAdminSupabaseClient();

  const { data: conv } = await supabase.from('wa_conversations').select('*').eq('id', id).maybeSingle();
  if (!conv) return NextResponse.json({ error: 'Conversacion no encontrada' }, { status: 404 });

  if (new URL(request.url).searchParams.get('read') === '1' && conv.unread_count > 0) {
    await supabase.from('wa_conversations').update({ unread_count: 0 }).eq('id', id);
    conv.unread_count = 0;
  }

  const [{ data: messages }, { data: notes }, leadRes, profileRes] = await Promise.all([
    supabase.from('wa_messages')
      .select('id, direction, kind, body, template_name, template_params, status, error, source, sent_by, created_at')
      .eq('conversation_id', id).order('created_at', { ascending: false }).limit(300),
    supabase.from('wa_conversation_notes').select('id, body, author_id, created_at').eq('conversation_id', id).order('created_at'),
    conv.lead_id
      ? supabase.from('provider_leads')
        .select('id, business_name, status, category, subcategory, municipality, rating, outreach_step, claim_token, claim_opened_at, claimed_at, vivi_paused_at, vivi_pause_reason, notes')
        .eq('id', conv.lead_id).maybeSingle()
      : Promise.resolve({ data: null }),
    conv.profile_id
      ? supabase.from('profiles').select('id, full_name, email, role, created_at').eq('id', conv.profile_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const profile = profileRes.data as { id: string; full_name: string | null; email: string | null; role: string; created_at: string } | null;

  // Ficha: servicios (proveedor) o reservas (cliente)
  let services: { id: string; title: string; status: string; slug: string | null }[] = [];
  let bookings: { id: string; status: string; event_date: string; total: number }[] = [];
  if (profile?.role === 'provider') {
    const { data } = await supabase.from('services').select('id, title, status, slug').eq('provider_id', profile.id).order('created_at', { ascending: false }).limit(20);
    services = data || [];
  } else if (profile?.role === 'client') {
    const { data } = await supabase.from('bookings').select('id, status, event_date, total').eq('client_id', profile.id).order('event_date', { ascending: false }).limit(10);
    bookings = data || [];
  }

  const people = [...new Set([...(messages || []).map(m => m.sent_by), ...(notes || []).map(n => n.author_id)].filter(Boolean))] as string[];
  const { data: names } = people.length
    ? await supabase.from('profiles').select('id, full_name').in('id', people)
    : { data: [] as { id: string; full_name: string | null }[] };
  const nameMap = Object.fromEntries((names || []).map(n => [n.id, n.full_name || 'Admin']));

  return NextResponse.json({
    conversation: { ...conv, windowOpen: windowOpen(conv.last_inbound_at) },
    messages: (messages || []).reverse().map(m => ({ ...m, sentByName: m.sent_by ? nameMap[m.sent_by] ?? 'Admin' : null })),
    notes: (notes || []).map(n => ({ ...n, authorName: n.author_id ? nameMap[n.author_id] ?? 'Admin' : 'Admin', mine: n.author_id === auth.user.id })),
    lead: leadRes.data,
    profile,
    services,
    bookings,
  });
}

/** PATCH /api/admin/inbox/[id] — asignar, etiquetas, cerrar/reabrir, pausar/reactivar a Vivi */
export async function PATCH(request: Request, { params }: RouteContext) {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;
  const { id } = await params;
  const { data: body, error: validationError } = await validateBody(request, InboxUpdateSchema);
  if (validationError || !body) return NextResponse.json({ error: validationError }, { status: 400 });

  const supabase = createAdminSupabaseClient();
  const { data: conv } = await supabase.from('wa_conversations').select('id, lead_id').eq('id', id).maybeSingle();
  if (!conv) return NextResponse.json({ error: 'Conversacion no encontrada' }, { status: 404 });

  const update: Record<string, unknown> = {};
  if (body.assignedTo !== undefined) {
    if (body.assignedTo) {
      const { data: admin } = await supabase.from('profiles').select('id').eq('id', body.assignedTo).eq('role', 'admin').maybeSingle();
      if (!admin) return NextResponse.json({ error: 'Solo se asigna a admins' }, { status: 400 });
    }
    update.assigned_to = body.assignedTo;
  }
  if (body.tags !== undefined) update.tags = [...new Set(body.tags.map(t => t.toLowerCase()))];
  if (body.status !== undefined) update.status = body.status;
  if (Object.keys(update).length) {
    const { error } = await supabase.from('wa_conversations').update(update).eq('id', id);
    if (error) return NextResponse.json({ error: 'Error al actualizar' }, { status: 500 });
  }

  if (body.vivi && conv.lead_id) {
    if (body.vivi === 'pause') await pauseVivi(supabase, conv.lead_id, 'Pausada desde el inbox por un admin');
    else await supabase.from('provider_leads').update({ vivi_paused_at: null, vivi_pause_reason: null }).eq('id', conv.lead_id);
  }
  return NextResponse.json({ ok: true });
}
