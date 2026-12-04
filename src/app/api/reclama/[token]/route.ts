import { NextResponse, after } from 'next/server';
import { sendProviderTouch } from '@/lib/prospecting/touchpoints-runner';
import { requireRole, isAuthError } from '@/lib/auth/api-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { ClaimProfileSchema, validateBody } from '@/lib/validations/api-schemas';
import { getLeadByClaimToken } from '@/lib/prospecting/claims';
import { VIVELO_ZONES } from '@/lib/constants';
import { generateSlug } from '@/lib/slug';
import { alertAdmins } from '@/lib/alerts';

interface RouteContext {
  params: Promise<{ token: string }>;
}

/**
 * POST /api/reclama/[token] { price, description?, extras[] }
 *
 * El proveedor ya creo su cuenta (signUp normal en el navegador). Aqui se
 * crea su servicio a partir del borrador del lead, en pending_review como
 * cualquier alta, y el lead queda ligado al perfil.
 *
 * Orden: primero se "aparta" el lead (claimed_at condicional) para que dos
 * pestañas no creen dos servicios; si falla el insert se libera.
 */
export async function POST(request: Request, { params }: RouteContext) {
  const auth = await requireRole(['provider']);
  if (isAuthError(auth)) return auth;
  const { user } = auth;

  const { token } = await params;
  const { data: body, error: validationError } = await validateBody(request, ClaimProfileSchema);
  if (validationError || !body) return NextResponse.json({ error: validationError }, { status: 400 });

  const supabase = createAdminSupabaseClient();
  const lead = await getLeadByClaimToken(supabase, token);
  if (!lead) return NextResponse.json({ error: 'Link no valido' }, { status: 404 });
  if (lead.claimed_at) return NextResponse.json({ error: 'Este perfil ya fue reclamado' }, { status: 409 });
  if (lead.status === 'opted_out' || lead.status === 'discarded') {
    return NextResponse.json({ error: 'Este link ya no esta activo' }, { status: 410 });
  }

  const claimedAt = new Date().toISOString();
  const { data: locked } = await supabase
    .from('provider_leads')
    .update({ claimed_at: claimedAt })
    .eq('id', lead.id)
    .is('claimed_at', null)
    .select('id');
  if (!locked?.length) return NextResponse.json({ error: 'Este perfil ya fue reclamado' }, { status: 409 });

  const draft = lead.draft;
  try {
    const slug = await uniqueSlug(supabase, draft.title);
    const zoneLabel = VIVELO_ZONES.find(z => z.slug === lead.zone)?.label;

    const { data: service, error: svcError } = await supabase
      .from('services')
      .insert({
        provider_id: user.id,
        title: draft.title,
        slug,
        description: body.description || draft.description,
        category: draft.category,
        subcategory: draft.subcategory || null,
        base_price: body.price,
        price_unit: draft.price_unit,
        min_guests: draft.min_guests,
        max_guests: draft.max_guests,
        zones: zoneLabel ? [zoneLabel] : [],
        images: [],
        status: 'pending_review',
      })
      .select('id')
      .single();
    if (svcError || !service) throw new Error(svcError?.message || 'insert sin resultado');

    // Solo extras que vienen del borrador y con precio > 0
    const extras = body.extras
      .map(e => ({ e, def: draft.extras.find(d => d.key === e.key) }))
      .filter(({ e, def }) => def && e.price > 0)
      .map(({ e, def }) => ({
        service_id: service.id,
        name: def!.name,
        description: null,
        price: e.price,
        price_type: def!.price_type,
        max_quantity: def!.price_type === 'fixed' ? 1 : 500,
      }));
    if (extras.length) {
      const { error: extError } = await supabase.from('extras').insert(extras);
      if (extError) console.error('[Claim] Extras no guardados:', extError.message);
    }

    await supabase
      .from('provider_leads')
      .update({ status: 'registered', profile_id: user.id, claimed_service_id: service.id })
      .eq('id', lead.id);

    // Aviso al equipo: hay que revisar el servicio y dar seguimiento (no bloquea)
    await alertAdmins(`Reclamo su perfil: ${lead.business_name}`, [
      `Servicio: "${draft.title}" a $${body.price} ${draft.price_unit}, en revision (sin fotos).`,
      `Telefono: ${lead.phone_e164 || 'sin dato'}`,
      'Revisalo en Admin → Servicios y, si le falta algo (fotos, descripcion), escribele.',
      'Si se le ofrecio Early Adopter, registralo para respetar el 0% de comision.',
    ]).catch(err => console.error('[Claim] No se pudo enviar la alerta:', err));

    // Gracias por WhatsApp + que le falta para activarse (si la ventana esta abierta)
    const serviceId = service.id as string;
    after(async () => {
      const r = await sendProviderTouch(createAdminSupabaseClient(), { profileId: user.id, serviceId, kind: 'claimed' });
      console.log('[Claim] WhatsApp de gracias:', r.reason);
    });

    return NextResponse.json({ serviceId: service.id });
  } catch (err) {
    await supabase.from('provider_leads').update({ claimed_at: null }).eq('id', lead.id).eq('claimed_at', claimedAt);
    console.error('[Claim] Error creando servicio:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'No se pudo publicar tu perfil. Intenta de nuevo.' }, { status: 500 });
  }
}

async function uniqueSlug(supabase: ReturnType<typeof createAdminSupabaseClient>, title: string): Promise<string> {
  const base = generateSlug(title) || 'servicio';
  for (let i = 1; i < 50; i++) {
    const candidate = i === 1 ? base : `${base}-${i}`;
    const { count } = await supabase.from('services').select('id', { count: 'exact', head: true }).eq('slug', candidate);
    if (!count) return candidate;
  }
  return `${base}-${Date.now()}`;
}
