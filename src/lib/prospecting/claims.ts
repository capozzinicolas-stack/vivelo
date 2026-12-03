import type { SupabaseClient } from '@supabase/supabase-js';
import { buildClaimDraft, newClaimToken, type ClaimDraft } from './claim-draft';

/**
 * Acceso server-side (service-role) a los leads por claim_token.
 * provider_leads es solo-admin por RLS; nunca exponer el cliente admin al
 * navegador ni devolver columnas internas (score, notas, place_id).
 */

export interface PublicClaimLead {
  id: string;
  business_name: string;
  municipality: string | null;
  zone: string | null;
  rating: number | null;
  reviews_count: number | null;
  phone_e164: string | null;
  claimed_at: string | null;
  status: string;
  draft: ClaimDraft;
}

const CLAIM_COLUMNS = 'id, business_name, category, subcategory, municipality, zone, rating, reviews_count, phone_e164, status, claim_draft, claimed_at, claim_opened_at';

interface LeadRow {
  id: string;
  business_name: string;
  category: string | null;
  subcategory: string | null;
  municipality: string | null;
  zone: string | null;
  rating: number | null;
  reviews_count: number | null;
  phone_e164: string | null;
  status: string;
  claim_draft: ClaimDraft | null;
  claimed_at: string | null;
  claim_opened_at: string | null;
}

/** Formato basico del token (base64url de 24 bytes = 32 chars) */
export function isValidClaimToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{32}$/.test(token);
}

export async function getLeadByClaimToken(
  supabase: SupabaseClient,
  token: string,
  opts: { markOpened?: boolean } = {}
): Promise<PublicClaimLead | null> {
  if (!isValidClaimToken(token)) return null;
  const { data } = await supabase
    .from('provider_leads')
    .select(CLAIM_COLUMNS)
    .eq('claim_token', token)
    .maybeSingle<LeadRow>();
  if (!data) return null;

  if (opts.markOpened && !data.claim_opened_at) {
    await supabase.from('provider_leads').update({ claim_opened_at: new Date().toISOString() }).eq('id', data.id);
  }

  return {
    id: data.id,
    business_name: data.business_name,
    municipality: data.municipality,
    zone: data.zone,
    rating: data.rating,
    reviews_count: data.reviews_count,
    phone_e164: data.phone_e164,
    claimed_at: data.claimed_at,
    status: data.status,
    // El titulo se recalcula: los borradores guardados antes podian repetir el giro
    draft: { ...(data.claim_draft || buildClaimDraft(data)), title: buildClaimDraft(data).title },
  };
}

/**
 * Asegura que el lead tenga token y borrador; devuelve el token.
 * Idempotente: si ya existe no lo cambia (el link enviado sigue sirviendo).
 */
export async function ensureClaimToken(supabase: SupabaseClient, leadId: string): Promise<string | null> {
  const { data: lead } = await supabase
    .from('provider_leads')
    .select('id, business_name, category, subcategory, municipality, rating, reviews_count, claim_token, claim_draft')
    .eq('id', leadId)
    .maybeSingle();
  if (!lead) return null;
  if (lead.claim_token) return lead.claim_token as string;

  const token = newClaimToken();
  const { error } = await supabase
    .from('provider_leads')
    .update({ claim_token: token, claim_draft: lead.claim_draft || buildClaimDraft(lead) })
    .eq('id', leadId)
    .is('claim_token', null);
  if (error) throw new Error(`No se pudo generar el link: ${error.message}`);

  // Si otro request lo genero en paralelo, devolver el que quedo guardado
  const { data: saved } = await supabase.from('provider_leads').select('claim_token').eq('id', leadId).single();
  return (saved?.claim_token as string) ?? token;
}

export function claimUrl(token: string): string {
  const base = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, '') || 'https://solovivelo.com';
  return `${base}/reclama/${token}`;
}
