import { NextResponse, after } from 'next/server';
import { requireRole, isAuthError } from '@/lib/auth/api-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { sendProviderTouch } from '@/lib/prospecting/touchpoints-runner';

export const maxDuration = 30;

/**
 * POST /api/admin/providers/[providerId]/banking-notify
 *
 * Lo llama el panel de admin despues de verificar o rechazar los datos
 * bancarios. Avisa al proveedor por WhatsApp segun el estado que tiene
 * guardado (no confia en lo que mande el navegador). Responde de inmediato.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ providerId: string }> }) {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;

  const { providerId } = await params;
  const supabase = createAdminSupabaseClient();
  const { data: profile } = await supabase
    .from('profiles')
    .select('role, banking_status, banking_rejection_reason')
    .eq('id', providerId)
    .maybeSingle();
  if (!profile || profile.role !== 'provider') return NextResponse.json({ error: 'Proveedor no encontrado' }, { status: 404 });

  const kind = profile.banking_status === 'verified' ? 'banking_verified'
    : profile.banking_status === 'rejected' ? 'banking_rejected' : null;
  if (!kind) return NextResponse.json({ ok: true, skipped: 'status' });

  after(async () => {
    const r = await sendProviderTouch(createAdminSupabaseClient(), {
      profileId: providerId, kind, notes: profile.banking_rejection_reason ?? null,
    });
    console.log('[Touchpoint]', kind, providerId, r.reason);
  });
  return NextResponse.json({ ok: true });
}
