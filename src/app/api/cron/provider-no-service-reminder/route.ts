import { NextResponse } from 'next/server';
import { isAuthorizedCron } from '@/lib/cron-auth';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { sendProviderTouch } from '@/lib/prospecting/touchpoints-runner';
import { TOUCH_EVENT } from '@/lib/prospecting/service-feedback';
import { pickStaleRevisions, NEEDS_REVISION_MAX_TOUCHES, NEEDS_REVISION_EVERY_DAYS } from '@/lib/prospecting/provider-followups';

/**
 * Seguimiento diario a proveedores registrados (incluye cuentas anteriores a
 * la prospeccion), por el numero de Kapso:
 *  - sin ningun servicio a los 3 dias → un solo recordatorio
 *  - servicio en "necesita ajustes" sin moverse 2+ dias → recordatorio cada
 *    7 dias, maximo 3 (contando el aviso original)
 * Cada aviso usa su plantilla en cuanto Meta la aprueba; mientras tanto se
 * salta sin registrarse y se reintenta al dia siguiente.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_PER_RUN = 25;
const isTestName = (name: string | null) => /prueba|test/i.test(name || '');

export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const supabase = createAdminSupabaseClient();
  const now = new Date();
  const threeDaysAgo = new Date(now.getTime() - 3 * DAY_MS).toISOString();

  const { data: providers, error } = await supabase
    .from('profiles')
    .select('id, full_name, created_at')
    .eq('role', 'provider')
    .not('phone', 'is', null);
  if (error) {
    console.error('[ProviderFollowups] Error leyendo proveedores:', error.message);
    return NextResponse.json({ error: 'Error fetching providers' }, { status: 500 });
  }
  const real = (providers || []).filter(p => !isTestName(p.full_name));
  const ids = real.map(p => p.id);
  if (!ids.length) return NextResponse.json({ noService: [], needsRevision: [] });

  const [{ data: services }, { data: leads }] = await Promise.all([
    supabase.from('services').select('id, provider_id, status, updated_at, admin_notes').in('provider_id', ids),
    supabase.from('provider_leads').select('id, profile_id, claimed_at').in('profile_id', ids),
  ]);
  const withService = new Set((services || []).map(s => s.provider_id));
  const leadByProfile = new Map((leads || []).map(l => [l.profile_id as string, l]));

  // 1) Sin servicio (el aviso es de una sola vez; sendProviderTouch evita repetirlo)
  const noService: { id: string; reason: string }[] = [];
  for (const p of real.filter(p => !withService.has(p.id) && p.created_at <= threeDaysAgo).slice(0, MAX_PER_RUN)) {
    const r = await sendProviderTouch(supabase, { profileId: p.id, kind: 'no_service' }, now);
    noService.push({ id: p.id, reason: r.reason });
  }

  // 2) Ajustes pendientes. Los que reclamaron su perfil los cubre el recordatorio de prospeccion.
  const candidates = (services || []).filter(s => !leadByProfile.get(s.provider_id)?.claimed_at);
  const leadIds = [...leadByProfile.values()].map(l => l.id);
  const { data: touches } = leadIds.length
    ? await supabase.from('lead_outreach_events').select('lead_id, created_at')
      .in('lead_id', leadIds).eq('template_name', TOUCH_EVENT.needs_revision).neq('status', 'failed')
    : { data: [] as { lead_id: string; created_at: string }[] };
  const touchesByProfile = new Map<string, string[]>();
  for (const l of leadByProfile.values()) {
    touchesByProfile.set(l.profile_id as string, (touches || []).filter(t => t.lead_id === l.id).map(t => t.created_at));
  }

  const needsRevision: { id: string; reason: string }[] = [];
  for (const s of pickStaleRevisions(candidates, touchesByProfile, now).slice(0, MAX_PER_RUN)) {
    const r = await sendProviderTouch(supabase, {
      profileId: s.provider_id, kind: 'needs_revision', serviceId: s.id, notes: s.admin_notes ?? null,
    }, now);
    needsRevision.push({ id: s.provider_id, reason: r.reason });
  }

  console.log('[ProviderFollowups]', JSON.stringify({ noService, needsRevision, maxTouches: NEEDS_REVISION_MAX_TOUCHES, everyDays: NEEDS_REVISION_EVERY_DAYS }));
  return NextResponse.json({ noService, needsRevision });
}
