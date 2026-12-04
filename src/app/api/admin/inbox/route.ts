import { NextResponse } from 'next/server';
import { requireRole, isAuthError } from '@/lib/auth/api-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';

/**
 * GET /api/admin/inbox — conversaciones del numero de Kapso.
 * ?filter=all|mine|unassigned|unread|closed  &q=texto  &tag=etiqueta
 */
export async function GET(request: Request) {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;
  const url = new URL(request.url);
  const filter = url.searchParams.get('filter') || 'all';
  const q = url.searchParams.get('q')?.trim() || '';
  const tag = url.searchParams.get('tag')?.trim() || '';

  const supabase = createAdminSupabaseClient();
  let query = supabase
    .from('wa_conversations')
    .select('id, phone_e164, contact_name, lead_id, profile_id, assigned_to, tags, status, last_message_at, last_inbound_at, last_message_preview, last_direction, unread_count')
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(200);
  if (filter === 'closed') query = query.eq('status', 'closed');
  else query = query.eq('status', 'open');
  if (filter === 'mine') query = query.eq('assigned_to', auth.user.id);
  if (filter === 'unassigned') query = query.is('assigned_to', null);
  if (filter === 'unread') query = query.gt('unread_count', 0);
  if (tag) query = query.contains('tags', [tag]);
  if (q) {
    const safe = q.replace(/[%,()]/g, ' ');
    query = query.or(`contact_name.ilike.%${safe}%,phone_e164.ilike.%${safe.replace(/\D/g, '') || safe}%,last_message_preview.ilike.%${safe}%`);
  }

  const [{ data: rows, error }, { data: admins }, { data: tagRows }, unread, mine, unassigned] = await Promise.all([
    query,
    supabase.from('profiles').select('id, full_name, email').eq('role', 'admin').order('full_name'),
    supabase.from('wa_conversations').select('tags').neq('tags', '{}').limit(1000),
    supabase.from('wa_conversations').select('id', { count: 'exact', head: true }).eq('status', 'open').gt('unread_count', 0),
    supabase.from('wa_conversations').select('id', { count: 'exact', head: true }).eq('status', 'open').eq('assigned_to', auth.user.id),
    supabase.from('wa_conversations').select('id', { count: 'exact', head: true }).eq('status', 'open').is('assigned_to', null),
  ]);
  if (error) {
    console.error('[Admin Inbox]', error.message);
    return NextResponse.json({ error: 'Error al leer conversaciones' }, { status: 500 });
  }

  const leadIds = [...new Set((rows || []).map(r => r.lead_id).filter(Boolean))] as string[];
  const profileIds = [...new Set((rows || []).map(r => r.profile_id).filter(Boolean))] as string[];
  const [{ data: leads }, { data: profiles }] = await Promise.all([
    leadIds.length
      ? supabase.from('provider_leads').select('id, business_name, status, vivi_paused_at').in('id', leadIds)
      : Promise.resolve({ data: [] as { id: string; business_name: string; status: string; vivi_paused_at: string | null }[] }),
    profileIds.length
      ? supabase.from('profiles').select('id, full_name, role').in('id', profileIds)
      : Promise.resolve({ data: [] as { id: string; full_name: string | null; role: string }[] }),
  ]);
  const leadMap = new Map((leads || []).map(l => [l.id, l]));
  const profileMap = new Map((profiles || []).map(p => [p.id, p]));

  const data = (rows || []).map(r => {
    const lead = r.lead_id ? leadMap.get(r.lead_id) ?? null : null;
    const profile = r.profile_id ? profileMap.get(r.profile_id) ?? null : null;
    return {
      ...r,
      kind: profile?.role === 'client' ? 'client' : profile?.role === 'provider' ? 'provider' : lead ? 'lead' : 'unknown',
      leadStatus: lead?.status ?? null,
      viviPaused: lead ? !!lead.vivi_paused_at : null,
      displayName: r.contact_name || lead?.business_name || profile?.full_name || r.phone_e164,
    };
  });

  const tags = [...new Set((tagRows || []).flatMap(t => t.tags as string[]))].sort();
  return NextResponse.json({
    data,
    admins: admins || [],
    tags,
    counts: { unread: unread.count ?? 0, mine: mine.count ?? 0, unassigned: unassigned.count ?? 0 },
    me: auth.user.id,
  });
}
