import { NextResponse } from 'next/server';
import { requireRole, isAuthError } from '@/lib/auth/api-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';

/**
 * GET /api/admin/providers/banking-pending
 * Proveedores con datos bancarios en revision. Los datos bancarios (rfc, clabe,
 * documento) no son legibles desde el navegador (migracion 00126), por eso el
 * admin los obtiene por aqui con service-role.
 */
export async function GET() {
  const auth = await requireRole(['admin']);
  if (isAuthError(auth)) return auth;

  const supabase = createAdminSupabaseClient();
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('role', 'provider')
    .eq('banking_status', 'pending_review')
    .order('updated_at', { ascending: false });

  if (error) {
    console.error('[Admin Banking] Error listando pendientes:', error);
    return NextResponse.json({ error: 'Error al listar datos bancarios pendientes' }, { status: 500 });
  }

  return NextResponse.json({ providers: data || [] });
}
