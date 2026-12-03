/**
 * Cliente minimo de Google Places API (New) — Text Search.
 * https://developers.google.com/maps/documentation/places/web-service/text-search
 *
 * Llave: GOOGLE_PLACES_API_KEY (server-side, restringida a Places API New).
 * Fallback a NEXT_PUBLIC_GOOGLE_MAPS_API_KEY, que normalmente esta restringida
 * por referrer y Google la rechaza desde el servidor (queda logueado en el run).
 *
 * Costo: pedir telefono/web/rating cae en el SKU "Text Search Enterprise".
 * Cada pagina (hasta 20 resultados) es una llamada facturable.
 */

const ENDPOINT = 'https://places.googleapis.com/v1/places:searchText';

const FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.addressComponents',
  'places.location',
  'places.nationalPhoneNumber',
  'places.internationalPhoneNumber',
  'places.websiteUri',
  'places.rating',
  'places.userRatingCount',
  'places.businessStatus',
  'places.googleMapsUri',
  'places.types',
  'nextPageToken',
].join(',');

export interface PlaceAddressComponent {
  longText: string;
  shortText: string;
  /** Google a veces omite `types` en algun componente */
  types?: string[];
}

export interface PlaceResult {
  id: string;
  displayName?: { text: string };
  formattedAddress?: string;
  addressComponents?: PlaceAddressComponent[];
  location?: { latitude: number; longitude: number };
  nationalPhoneNumber?: string;
  internationalPhoneNumber?: string;
  websiteUri?: string;
  rating?: number;
  userRatingCount?: number;
  businessStatus?: string;
  googleMapsUri?: string;
  types?: string[];
}

export function getPlacesApiKey(): string | null {
  return process.env.GOOGLE_PLACES_API_KEY?.trim()
    || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY?.trim()
    || null;
}

export interface TextSearchResult {
  places: PlaceResult[];
  requests: number;
}

/**
 * Busca y pagina hasta `maxPages` (max 3 = 60 resultados segun Google).
 * Lanza Error con el mensaje de Google si la llamada falla.
 */
export async function searchPlacesText(query: string, maxPages = 3): Promise<TextSearchResult> {
  const key = getPlacesApiKey();
  if (!key) throw new Error('GOOGLE_PLACES_API_KEY no configurada');

  const places: PlaceResult[] = [];
  let pageToken: string | undefined;
  let requests = 0;

  for (let page = 0; page < maxPages; page++) {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': FIELD_MASK,
      },
      body: JSON.stringify({
        textQuery: query,
        languageCode: 'es',
        regionCode: 'MX',
        pageSize: 20,
        ...(pageToken ? { pageToken } : {}),
      }),
    });
    requests++;

    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = json?.error?.message || `HTTP ${res.status}`;
      throw Object.assign(new Error(`Places: ${msg}`), { requests });
    }
    places.push(...((json.places as PlaceResult[]) || []));
    pageToken = json.nextPageToken;
    if (!pageToken) break;
  }

  return { places, requests };
}

const fold = (x: string) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

/**
 * Saca estado / municipio (alcaldia) / localidad.
 * En CDMX Google casi nunca manda administrative_area_level_2 y
 * sublocality_level_1 es la COLONIA, no la alcaldia. Por eso el municipio sale
 * de: level_2 → un segmento de formattedAddress que sea un municipio conocido
 * → vacio (el caller usa el municipio de la busqueda).
 */
export function placeLocation(
  p: PlaceResult,
  knownMunicipalities: string[] = [],
): { state: string; municipality: string; locality: string } {
  const comps = p.addressComponents || [];
  const get = (type: string) => comps.find(c => c.types?.includes(type))?.longText || '';
  const locality = get('locality');

  let municipality = get('administrative_area_level_2');
  if (!municipality && p.formattedAddress && knownMunicipalities.length) {
    const known = new Map(knownMunicipalities.map(m => [fold(m), m]));
    const segment = p.formattedAddress
      .split(',')
      .map(seg => fold(seg.replace(/^\s*(c\.?p\.?\s*)?\d{5}\s*/i, '')))
      .find(seg => known.has(seg));
    if (segment) municipality = known.get(segment)!;
  }

  return { state: get('administrative_area_level_1'), municipality, locality };
}
