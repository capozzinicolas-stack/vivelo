import { NextResponse } from 'next/server';
import { requireRole, isAuthError } from '@/lib/auth/api-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { UpdateLeadSchema, validateBody } from '@/lib/validations/api-schemas';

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
