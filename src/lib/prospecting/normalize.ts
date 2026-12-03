/**
 * Normalizacion de datos de contacto de leads. Funciones puras.
 */

/** Convierte un telefono mexicano a E.164 (+52 + 10 digitos). null si no es valido. */
export function toMexicoE164(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let digits = raw.replace(/\D/g, '');
  // +52 1 55... (formato viejo de celular) → quitar el 1
  if (digits.length === 13 && digits.startsWith('521')) digits = '52' + digits.slice(3);
  if (digits.length === 12 && digits.startsWith('52')) digits = digits.slice(2);
  if (digits.length !== 10) return null;
  if (digits.startsWith('0')) return null;
  return `+52${digits}`;
}

/** Los 10 digitos nacionales (formato de profiles.phone) */
export function e164ToNational(e164: string): string {
  return e164.replace(/^\+52/, '');
}

/**
 * Separa la URL "web" que da Google: muchos negocios ponen su Instagram o
 * Facebook como sitio. Devuelve el handle de IG si aplica.
 */
export function splitWebsite(url: string | null | undefined): { website: string | null; instagram: string | null } {
  if (!url) return { website: null, instagram: null };
  const m = url.match(/instagram\.com\/([A-Za-z0-9_.]+)/i);
  if (m && !['p', 'reel', 'explore', 'stories'].includes(m[1].toLowerCase())) {
    return { website: null, instagram: m[1].toLowerCase() };
  }
  return { website: url, instagram: null };
}
