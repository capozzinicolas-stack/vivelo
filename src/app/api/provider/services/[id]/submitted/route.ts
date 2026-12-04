import { NextResponse, after } from 'next/server';
import { z } from 'zod';
import { requireRole, isAuthError } from '@/lib/auth/api-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { validateBody } from '@/lib/validations/api-schemas';
import { sendProviderTouch } from '@/lib/prospecting/touchpoints-runner';

export const maxDuration = 30;

const Schema = z.object({ kind: z.enum(['created', 'resubmitted']) });

/**
 * POST /api/provider/services/[id]/submitted { kind }
 *
 * Lo llama el panel del proveedor despues de crear un servicio o reenviarlo a
 * revision. Le mandamos gracias + evaluacion de mejoras por WhatsApp: texto si
 * su ventana esta abierta, plantilla si no (si se registro solo, se le crea su
 * lead para que reciba los avisos). Responde de inmediato.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole(['provider']);
  if (isAuthError(auth)) return auth;
  const { data: body, error } = await validateBody(request, Schema);
  if (error || !body) return NextResponse.json({ error }, { status: 400 });

  const { id: serviceId } = await params;
  const supabase = createAdminSupabaseClient();
  const { data: service } = await supabase
    .from('services')
    .select('id, provider_id, status, created_at, updated_at')
    .eq('id', serviceId)
    .maybeSingle();
  if (!service) return NextResponse.json({ error: 'Servicio no encontrado' }, { status: 404 });
  if (service.provider_id !== auth.user.id) return NextResponse.json({ error: 'No autorizado' }, { status: 403 });
  if (service.status !== 'pending_review') return NextResponse.json({ ok: true, skipped: 'not_pending_review' });

  // Solo eventos recientes: evita mensajes por llamadas repetidas o viejas
  const ref = body.kind === 'created' ? service.created_at : service.updated_at;
  if (Date.now() - new Date(ref).getTime() > 15 * 60 * 1000) return NextResponse.json({ ok: true, skipped: 'stale' });

  after(async () => {
    const r = await sendProviderTouch(createAdminSupabaseClient(), { profileId: auth.user.id, serviceId, kind: body.kind });
    console.log('[Touchpoint]', body.kind, serviceId, r.reason);
  });
  return NextResponse.json({ ok: true });
}
