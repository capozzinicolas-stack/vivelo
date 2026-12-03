/**
 * Score de un lead (0-100) con reglas simples y explicables.
 * Funcion pura: se testea sin red ni DB.
 *
 * Requisitos duros (si fallan, el lead se descarta o queda en 'new'):
 *  - negocio operando (businessStatus OPERATIONAL o desconocido)
 *  - telefono (sin telefono no hay outreach por WhatsApp)
 *  - zona objetivo (CDMX / EdoMex)
 */

export const DEFAULT_SCORE_THRESHOLD = 60;

/**
 * Nombres que suenan a venue (salon/jardin/quinta). No se descartan (venues
 * son una categoria futura) pero no pasan a outreach automatico.
 */
const VENUE_WORDS = /\b(jardin|jardines|salon|quinta|hacienda|terraza|finca|rancho)\b|casa de eventos/;

export function looksLikeVenue(businessName: string): boolean {
  return VENUE_WORDS.test(normalize(businessName || ''));
}

/** Nombres de cadenas / tiendas que no son proveedor de eventos independiente */
const CHAIN_PATTERNS = [
  'walmart', 'liverpool', 'sams club', "sam's", 'costco', 'soriana', 'chedraui',
  'home depot', 'party city', 'oxxo', 'palacio de hierro', 'sears', 'coppel',
  'elektra', 'bodega aurrera', 'office depot', 'la comer', 'city market',
];

/** Tipos de Google que indican que NO es lo que buscamos */
const EXCLUDED_TYPES = [
  'supermarket', 'department_store', 'shopping_mall', 'gas_station',
  'hospital', 'school', 'university', 'church', 'bank', 'atm',
  'government_office', 'park', 'tourist_attraction',
];

export interface LeadSignals {
  businessName: string;
  businessStatus?: string | null;
  phoneE164?: string | null;
  rating?: number | null;
  reviewsCount?: number | null;
  website?: string | null;
  instagram?: string | null;
  zone?: string | null;
  googleTypes?: string[];
  /** Peso del target (categoria prioritaria) */
  targetWeight?: number;
}

export interface ScoreResult {
  score: number;
  reasons: string[];
  /** true = no es un proveedor util (cerrado, cadena, tipo excluido) */
  discard: boolean;
}

const TARGET_ZONES = new Set(['ciudad-de-mexico', 'estado-de-mexico']);

function normalize(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

export function scoreLead(s: LeadSignals): ScoreResult {
  const reasons: string[] = [];
  let score = 0;

  if (s.businessStatus && s.businessStatus !== 'OPERATIONAL') {
    return { score: 0, reasons: [`no operando (${s.businessStatus})`], discard: true };
  }
  const name = normalize(s.businessName || '');
  if (CHAIN_PATTERNS.some(c => name.includes(c))) {
    return { score: 0, reasons: ['cadena / tienda grande'], discard: true };
  }
  const excluded = (s.googleTypes || []).find(t => EXCLUDED_TYPES.includes(t));
  if (excluded) {
    return { score: 0, reasons: [`tipo excluido (${excluded})`], discard: true };
  }

  if (s.phoneE164) { score += 25; reasons.push('tiene telefono'); }
  else reasons.push('sin telefono');

  const rating = s.rating ?? 0;
  if (rating >= 4.3) { score += 20; reasons.push(`rating ${rating}`); }
  else if (rating >= 4.0) { score += 10; reasons.push(`rating ${rating}`); }
  else if (rating > 0) { score -= 15; reasons.push(`rating bajo ${rating}`); }

  const reviews = s.reviewsCount ?? 0;
  if (reviews >= 50) { score += 20; reasons.push(`${reviews} resenas`); }
  else if (reviews >= 10) { score += 15; reasons.push(`${reviews} resenas`); }
  else if (reviews >= 3) { score += 5; reasons.push(`${reviews} resenas`); }
  else reasons.push('pocas resenas');

  if (reviews > 1500) { score -= 20; reasons.push('demasiado grande'); }

  if (s.website || s.instagram) { score += 10; reasons.push('web/IG'); }

  if ((s.targetWeight ?? 0) >= 12) { score += 10; reasons.push('categoria prioritaria'); }
  else if ((s.targetWeight ?? 0) > 0) { score += 5; reasons.push('categoria objetivo'); }

  if (s.zone && TARGET_ZONES.has(s.zone)) { score += 10; reasons.push('zona objetivo'); }
  else reasons.push('fuera de zona');

  if (looksLikeVenue(s.businessName)) reasons.push('parece venue: revisar a mano');

  score = Math.max(0, Math.min(100, score));
  return { score, reasons, discard: false };
}

/** El lead puede pasar a outreach */
export function isQualified(s: LeadSignals, result: ScoreResult, threshold = DEFAULT_SCORE_THRESHOLD): boolean {
  return !result.discard
    && !!s.phoneE164
    && !!s.zone && TARGET_ZONES.has(s.zone)
    && !looksLikeVenue(s.businessName)
    && result.score >= threshold;
}
