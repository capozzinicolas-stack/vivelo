import { NextResponse } from 'next/server';
import { requireRole, isAuthError } from '@/lib/auth/api-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { ensureClaimToken, claimUrl } from '@/lib/prospecting/claims';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/admin/leads/[id]/claim-link
 * Genera (o devuelve el existente) link /reclama/{token} de un lead.
 */
export async function POST(_request: Request, { params }: RouteContext) {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;

  const { id } = await params;
  try {
    const token = await ensureClaimToken(createAdminSupabaseClient(), id);
    if (!token) return NextResponse.json({ error: 'Lead no encontrado' }, { status: 404 });
    return NextResponse.json({ url: claimUrl(token) });
  } catch (err) {
    console.error('[ClaimLink]', err);
    return NextResponse.json({ error: 'No se pudo generar el link' }, { status: 500 });
  }
}
