import { NextResponse } from 'next/server';
import { requireRole, isAuthError } from '@/lib/auth/api-auth';
import { agendaAuthUrl, agendaConfigured } from '@/lib/vivi-agenda/google';
import { makeAgendaState } from '@/lib/vivi-agenda/state';

/** GET /api/admin/agenda/connect — manda al admin a Google para conectar el calendario */
export async function GET(request: Request) {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;
  if (!agendaConfigured()) {
    return NextResponse.redirect(new URL('/dashboard/agenda?error=config', request.url));
  }
  return NextResponse.redirect(agendaAuthUrl(makeAgendaState(auth.user.id)));
}
