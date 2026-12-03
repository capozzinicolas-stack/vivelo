/**
 * Que buscar y donde (REACTIVACION.md 0.1 y 4.1).
 *
 * Cada target es un termino de busqueda en Google Maps ligado a una
 * categoria/subcategoria real del catalogo. `weight` reparte la meta de 100
 * proveedores: taquiza/catering 30, dulces/globos 20, mobiliario 20,
 * staff 15, DJ 15, fotografia 8 (los pesos son relativos, no tienen que
 * sumar 100).
 */

export interface SourcingTarget {
  key: string;
  category: string;      // service_categories.slug
  subcategory: string;   // service_subcategories.slug
  term: string;          // texto que se manda a Google
  weight: number;
}

export const SOURCING_TARGETS: SourcingTarget[] = [
  { key: 'taquiza', category: 'FOOD_DRINKS', subcategory: 'TAQUIZA', term: 'taquizas para eventos', weight: 18 },
  { key: 'banquetes', category: 'FOOD_DRINKS', subcategory: 'CATERING_POR_TIEMPOS', term: 'banquetes para eventos', weight: 12 },
  { key: 'mesa-dulces', category: 'FOOD_DRINKS', subcategory: 'REPOSTERIA', term: 'mesa de dulces para fiestas', weight: 10 },
  { key: 'globos', category: 'DECORATION', subcategory: 'GLOBOS_BACKDROPS', term: 'decoracion con globos para fiestas', weight: 10 },
  { key: 'sillas-mesas', category: 'FURNITURE', subcategory: 'SILLAS_MESAS', term: 'renta de sillas y mesas', weight: 14 },
  { key: 'carpas', category: 'FURNITURE', subcategory: 'CARPAS', term: 'renta de carpas para eventos', weight: 6 },
  { key: 'meseros', category: 'STAFF', subcategory: 'MESEROS', term: 'meseros para eventos', weight: 9 },
  { key: 'bartender', category: 'STAFF', subcategory: 'BARTENDER', term: 'bartender para eventos', weight: 6 },
  { key: 'dj', category: 'AUDIO', subcategory: 'DJ', term: 'dj para fiestas', weight: 15 },
  { key: 'fotografo', category: 'PHOTO_VIDEO', subcategory: 'FOTOGRAFIA', term: 'fotografo para eventos', weight: 8 },
];

export interface SourcingArea {
  municipality: string;
  zone: 'ciudad-de-mexico' | 'estado-de-mexico';
  /** Sufijo que se agrega a la busqueda para ubicarla */
  suffix: string;
}

const CDMX = [
  'Iztapalapa', 'Gustavo A. Madero', 'Coyoacán', 'Tlalpan', 'Benito Juárez',
  'Álvaro Obregón', 'Cuauhtémoc', 'Miguel Hidalgo', 'Azcapotzalco', 'Iztacalco',
  'Venustiano Carranza', 'Xochimilco', 'Tláhuac', 'Magdalena Contreras',
  'Cuajimalpa', 'Milpa Alta',
];

const EDOMEX = [
  'Naucalpan', 'Ecatepec', 'Tlalnepantla', 'Nezahualcóyotl', 'Huixquilucan',
  'Atizapán de Zaragoza', 'Cuautitlán Izcalli', 'Tecámac', 'Coacalco',
  'Chalco', 'Texcoco', 'La Paz', 'Chimalhuacán', 'Ixtapaluca',
];

export const SOURCING_AREAS: SourcingArea[] = [
  ...CDMX.map(m => ({ municipality: m, zone: 'ciudad-de-mexico' as const, suffix: `${m}, Ciudad de México` })),
  ...EDOMEX.map(m => ({ municipality: m, zone: 'estado-de-mexico' as const, suffix: `${m}, Estado de México` })),
];

export interface PlannedQuery {
  target: SourcingTarget;
  area: SourcingArea;
  query: string;
}

export function buildQuery(target: SourcingTarget, area: SourcingArea): string {
  return `${target.term} en ${area.suffix}`;
}

/**
 * Ordena todas las combinaciones target x area intercalando targets segun su
 * peso (weighted round-robin), para que un dia de busquedas no se vaya entero
 * en una sola categoria. Determinista.
 */
export function orderedQueries(
  targets: SourcingTarget[] = SOURCING_TARGETS,
  areas: SourcingArea[] = SOURCING_AREAS
): PlannedQuery[] {
  const queues = targets.map(t => ({
    target: t,
    remaining: areas.map(a => ({ target: t, area: a, query: buildQuery(t, a) })),
    credit: 0,
  }));
  const totalWeight = targets.reduce((s, t) => s + t.weight, 0) || 1;
  const out: PlannedQuery[] = [];

  while (queues.some(q => q.remaining.length > 0)) {
    // Smooth weighted round-robin (estilo nginx)
    let best: (typeof queues)[number] | null = null;
    for (const q of queues) {
      if (q.remaining.length === 0) continue;
      q.credit += q.target.weight;
      if (!best || q.credit > best.credit) best = q;
    }
    if (!best) break;
    best.credit -= totalWeight;
    out.push(best.remaining.shift()!);
  }
  return out;
}

/**
 * Elige las proximas `limit` busquedas: las que nunca se corrieron o se
 * corrieron hace mas de `rerunAfterDays`, en el orden de `orderedQueries`.
 */
export function pickNextQueries(
  lastRunByQuery: Map<string, Date>,
  limit: number,
  now: Date = new Date(),
  rerunAfterDays = 45
): PlannedQuery[] {
  const cutoff = now.getTime() - rerunAfterDays * 86400_000;
  return orderedQueries()
    .filter(q => {
      const last = lastRunByQuery.get(q.query);
      return !last || last.getTime() < cutoff;
    })
    .slice(0, limit);
}

export function findTarget(category: string, subcategory: string): SourcingTarget | undefined {
  return SOURCING_TARGETS.find(t => t.category === category && t.subcategory === subcategory);
}
