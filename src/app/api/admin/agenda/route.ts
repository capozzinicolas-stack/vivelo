import { NextResponse } from 'next/server';
import { requireRole, isAuthError } from '@/lib/auth/api-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { agendaConfigured, getAgendaConnection, disconnectAgenda } from '@/lib/vivi-agenda/google';

/** GET /api/admin/agenda — estado de la conexion y proximas juntas de Vivi */
export async function GET() {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;
  const supabase = createAdminSupabaseClient();
  const [connection, meetings] = await Promise.all([
    getAgendaConnection(supabase),
    supabase.from('vivi_meetings')
      .select('id, business_name, phone_e164, starts_at, ends_at, meet_url, status, lead_id')
      .gte('ends_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
      .order('starts_at').limit(50),
  ]);
  return NextResponse.json({ configured: agendaConfigured(), connection, meetings: meetings.data ?? [] });
}

/** DELETE /api/admin/agenda — desconecta el calendario (Vivi deja de agendar) */
export async function DELETE() {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;
  await disconnectAgenda(createAdminSupabaseClient());
  return NextResponse.json({ ok: true });
}
