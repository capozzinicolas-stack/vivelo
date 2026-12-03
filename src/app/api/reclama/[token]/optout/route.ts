import { NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { ClaimOptOutSchema, validateBody } from '@/lib/validations/api-schemas';
import { getLeadByClaimToken } from '@/lib/prospecting/claims';

interface RouteContext {
  params: Promise<{ token: string }>;
}

/**
 * POST /api/reclama/[token]/optout { reason }
 * Publico (el token es el secreto). "No es mi negocio" descarta el lead;
 * "No me interesa" lo marca opted_out para que no reciba mas mensajes.
 */
export async function POST(request: Request, { params }: RouteContext) {
  const { token } = await params;
  const { data: body, error: validationError } = await validateBody(request, ClaimOptOutSchema);
  if (validationError || !body) return NextResponse.json({ error: validationError }, { status: 400 });

  const supabase = createAdminSupabaseClient();
  const lead = await getLeadByClaimToken(supabase, token);
  if (!lead) return NextResponse.json({ error: 'Link no valido' }, { status: 404 });
  if (lead.claimed_at) return NextResponse.json({ error: 'Este perfil ya fue reclamado' }, { status: 409 });

  const now = new Date().toISOString();
  const update = body.reason === 'not_my_business'
    ? { status: 'discarded', notes: `[${now.slice(0, 10)}] Desde /reclama: "no es mi negocio"` }
    : { status: 'opted_out', opt_out_at: now };

  const { error } = await supabase.from('provider_leads').update(update).eq('id', lead.id);
  if (error) {
    console.error('[ClaimOptOut]', error.message);
    return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
