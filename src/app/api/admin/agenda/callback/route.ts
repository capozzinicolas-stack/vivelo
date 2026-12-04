import { NextResponse } from 'next/server';
import { requireRole, isAuthError } from '@/lib/auth/api-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { storeAgendaConnection } from '@/lib/vivi-agenda/google';
import { verifyAgendaState } from '@/lib/vivi-agenda/state';

/** GET /api/admin/agenda/callback — Google regresa aqui con el codigo */
export async function GET(request: Request) {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;
  const url = new URL(request.url);
  const back = (q: string) => NextResponse.redirect(new URL(`/dashboard/agenda?${q}`, request.url));
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (url.searchParams.get('error') || !code || !state) return back('error=denied');
  if (!verifyAgendaState(state, auth.user.id)) return back('error=state');
  try {
    await storeAgendaConnection(createAdminSupabaseClient(), code, auth.user.id);
    return back('connected=1');
  } catch (err) {
    console.error('[Agenda] Error al conectar:', err);
    return back('error=exchange');
  }
}
