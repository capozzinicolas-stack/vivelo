import type { SupabaseClient } from '@supabase/supabase-js';
import { mapPlaceToZone } from '@/lib/zone-mapping';
import { searchPlacesText, placeLocation, type PlaceResult } from './places';
import { toMexicoE164, e164ToNational, splitWebsite } from './normalize';
import { scoreLead, isQualified, DEFAULT_SCORE_THRESHOLD } from './scoring';
import { pickNextQueries, SOURCING_AREAS, type PlannedQuery } from './targets';

const KNOWN_MUNICIPALITIES = SOURCING_AREAS.map(a => a.municipality);

/**
 * Orquesta una busqueda: Google Places → normaliza → dedup → score → inserta
 * en provider_leads y registra el run en lead_sourcing_runs.
 * Recibe un cliente service-role (cron / API admin).
 */

export function scoreThreshold(): number {
  const n = Number(process.env.PROSPECTING_SCORE_THRESHOLD);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_SCORE_THRESHOLD;
}

/** Tope diario de llamadas facturables a Google (cada pagina = 1) */
export function dailyRequestCap(): number {
  const n = Number(process.env.PROSPECTING_DAILY_REQUESTS);
  return Number.isFinite(n) && n >= 0 ? n : 30;
}

export interface LeadRow {
  business_name: string;
  category: string;
  subcategory: string;
  zone: string | null;
  municipality: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  phone_e164: string | null;
  website: string | null;
  instagram: string | null;
  google_place_id: string;
  google_maps_url: string | null;
  google_types: string[];
  rating: number | null;
  reviews_count: number | null;
  business_status: string | null;
  score: number;
  score_reasons: string[];
  source: string;
  source_query: string;
  status: 'new' | 'qualified' | 'discarded';
}

/** Convierte un resultado de Google en fila de provider_leads. Puro. */
export function placeToLead(p: PlaceResult, planned: PlannedQuery, threshold: number): LeadRow {
  const loc = placeLocation(p, KNOWN_MUNICIPALITIES);
  const zone = loc.state
    ? mapPlaceToZone({ administrative_area_level_1: loc.state, administrative_area_level_2: loc.municipality, locality: loc.locality })
    : null;
  const phone = toMexicoE164(p.internationalPhoneNumber || p.nationalPhoneNumber);
  const { website, instagram } = splitWebsite(p.websiteUri);
  const signals = {
    businessName: p.displayName?.text || '',
    businessStatus: p.businessStatus ?? null,
    phoneE164: phone,
    rating: p.rating ?? null,
    reviewsCount: p.userRatingCount ?? null,
    website,
    instagram,
    zone,
    googleTypes: p.types || [],
    targetWeight: planned.target.weight,
  };
  const result = scoreLead(signals);
  const status = result.discard ? 'discarded' : isQualified(signals, result, threshold) ? 'qualified' : 'new';

  return {
    business_name: signals.businessName || '(sin nombre)',
    category: planned.target.category,
    subcategory: planned.target.subcategory,
    zone,
    municipality: loc.municipality || planned.area.municipality,
    address: p.formattedAddress ?? null,
    lat: p.location?.latitude ?? null,
    lng: p.location?.longitude ?? null,
    phone_e164: phone,
    website,
    instagram,
    google_place_id: p.id,
    google_maps_url: p.googleMapsUri ?? null,
    google_types: p.types || [],
    rating: p.rating ?? null,
    reviews_count: p.userRatingCount ?? null,
    business_status: p.businessStatus ?? null,
    score: result.score,
    score_reasons: result.reasons,
    source: 'google_places',
    source_query: planned.query,
    status,
  };
}

/**
 * Quita duplicados dentro del lote y contra lo existente:
 * place_id, telefono e instagram ya en provider_leads, y telefono que ya es
 * de un perfil (proveedor ya registrado).
 */
export async function filterNewLeads(supabase: SupabaseClient, rows: LeadRow[]): Promise<LeadRow[]> {
  const seen = new Set<string>();
  const batch = rows.filter(r => {
    const keys = [`p:${r.google_place_id}`, r.phone_e164 && `t:${r.phone_e164}`, r.instagram && `i:${r.instagram}`]
      .filter(Boolean) as string[];
    if (keys.some(k => seen.has(k))) return false;
    keys.forEach(k => seen.add(k));
    return true;
  });
  if (batch.length === 0) return [];

  const placeIds = batch.map(r => r.google_place_id);
  const phones = batch.map(r => r.phone_e164).filter((p): p is string => !!p);
  const igs = batch.map(r => r.instagram).filter((i): i is string => !!i);

  const [byPlace, byPhone, byIg, byProfile] = await Promise.all([
    supabase.from('provider_leads').select('google_place_id').in('google_place_id', placeIds),
    phones.length ? supabase.from('provider_leads').select('phone_e164').in('phone_e164', phones) : Promise.resolve({ data: [] }),
    igs.length ? supabase.from('provider_leads').select('instagram').in('instagram', igs) : Promise.resolve({ data: [] }),
    phones.length ? supabase.from('profiles').select('phone').in('phone', phones.map(e164ToNational)) : Promise.resolve({ data: [] }),
  ]);

  const existingPlaces = new Set((byPlace.data || []).map((r: { google_place_id: string }) => r.google_place_id));
  const existingPhones = new Set((byPhone.data || []).map((r: { phone_e164: string }) => r.phone_e164));
  const existingIgs = new Set((byIg.data || []).map((r: { instagram: string }) => r.instagram?.toLowerCase()));
  const profilePhones = new Set((byProfile.data || []).map((r: { phone: string }) => `+52${r.phone}`));

  return batch.filter(r =>
    !existingPlaces.has(r.google_place_id)
    && !(r.phone_e164 && (existingPhones.has(r.phone_e164) || profilePhones.has(r.phone_e164)))
    && !(r.instagram && existingIgs.has(r.instagram))
  );
}

export interface RunSummary {
  query: string;
  results: number;
  newLeads: number;
  qualified: number;
  duplicates: number;
  requests: number;
  error: string | null;
}

export async function runPlannedQuery(
  supabase: SupabaseClient,
  planned: PlannedQuery,
  opts: { triggeredBy: 'cron' | 'admin'; createdBy?: string; maxPages?: number } = { triggeredBy: 'cron' }
): Promise<RunSummary> {
  const summary: RunSummary = {
    query: planned.query, results: 0, newLeads: 0, qualified: 0, duplicates: 0, requests: 0, error: null,
  };

  try {
    const { places, requests } = await searchPlacesText(planned.query, opts.maxPages ?? 3);
    summary.requests = requests;
    summary.results = places.length;

    const threshold = scoreThreshold();
    // Un resultado raro de Google no debe tirar el lote completo
    const rows: LeadRow[] = [];
    for (const p of places) {
      try {
        rows.push(placeToLead(p, planned, threshold));
      } catch (err) {
        console.error('[Prospecting] Resultado ignorado', p.id, err instanceof Error ? err.message : err);
      }
    }
    const fresh = await filterNewLeads(supabase, rows);
    summary.duplicates = rows.length - fresh.length;

    if (fresh.length > 0) {
      // ignoreDuplicates: si otro run inserto el mismo lead en paralelo no falla
      const { data, error } = await supabase
        .from('provider_leads')
        .upsert(fresh, { onConflict: 'google_place_id', ignoreDuplicates: true })
        .select('id, status');
      if (error) throw new Error(`Insert leads: ${error.message}`);
      summary.newLeads = data?.length ?? 0;
      summary.qualified = (data || []).filter(r => r.status === 'qualified').length;
    }
  } catch (err) {
    summary.error = err instanceof Error ? err.message : String(err);
    const reqs = (err as { requests?: number })?.requests;
    if (typeof reqs === 'number') summary.requests = reqs;
  }

  const { error: logError } = await supabase.from('lead_sourcing_runs').insert({
    query: planned.query,
    category: planned.target.category,
    subcategory: planned.target.subcategory,
    municipality: planned.area.municipality,
    results_count: summary.results,
    new_leads: summary.newLeads,
    duplicates: summary.duplicates,
    api_requests: summary.requests,
    error: summary.error,
    triggered_by: opts.triggeredBy,
    created_by: opts.createdBy ?? null,
  });
  if (logError) console.error('[Prospecting] No se pudo registrar el run:', logError.message);

  return summary;
}

/** Llamadas facturables ya hechas hoy (UTC) */
export async function requestsUsedToday(supabase: SupabaseClient): Promise<number> {
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  const { data } = await supabase
    .from('lead_sourcing_runs')
    .select('api_requests')
    .gte('created_at', start.toISOString());
  return (data || []).reduce((s, r: { api_requests: number }) => s + (r.api_requests || 0), 0);
}

/**
 * Corrida diaria: elige las proximas busquedas pendientes y las ejecuta hasta
 * agotar el tope diario de llamadas. Se detiene al primer error de Google
 * (llave invalida, cuota) para no quemar intentos.
 */
export async function runDailySourcing(supabase: SupabaseClient): Promise<{ runs: RunSummary[]; capRemaining: number }> {
  const cap = dailyRequestCap();
  let remaining = cap - (await requestsUsedToday(supabase));
  const runs: RunSummary[] = [];
  if (remaining <= 0) return { runs, capRemaining: 0 };

  const since = new Date(Date.now() - 60 * 86400_000).toISOString();
  const { data: past } = await supabase
    .from('lead_sourcing_runs')
    .select('query, created_at, error')
    .gte('created_at', since)
    .is('error', null);
  const lastRun = new Map<string, Date>();
  for (const r of past || []) {
    const d = new Date(r.created_at);
    const prev = lastRun.get(r.query);
    if (!prev || d > prev) lastRun.set(r.query, d);
  }

  // Cada busqueda usa de 1 a 3 llamadas: pedir `remaining` busquedas alcanza
  const planned = pickNextQueries(lastRun, remaining);
  for (const q of planned) {
    if (remaining <= 0) break;
    const summary = await runPlannedQuery(supabase, q, { triggeredBy: 'cron', maxPages: Math.min(3, remaining) });
    runs.push(summary);
    remaining -= summary.requests;
    if (summary.error) break;
  }
  return { runs, capRemaining: Math.max(0, remaining) };
}
