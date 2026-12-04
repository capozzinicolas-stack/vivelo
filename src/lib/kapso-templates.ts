/**
 * Que plantillas de WhatsApp ya aprobo Meta, consultado directo a Kapso.
 * Con esto cada aviso usa su plantilla en cuanto Meta la aprueba, sin
 * prender interruptores en Vercel.
 *
 * La lista se guarda en memoria 10 min por instancia. Si Kapso falla se usa
 * la ultima lista buena; si nunca hubo una, se asume "no aprobada" (no se
 * manda nada que Meta vaya a rechazar).
 */

const BASE = 'https://api.kapso.ai/meta/whatsapp/v24.0';
const DEFAULT_WABA_ID = '1464136942372261';
const TTL_MS = 10 * 60 * 1000;
const RETRY_MS = 60 * 1000;

interface TemplateRow { name?: unknown; language?: unknown; status?: unknown }

/** "nombre|idioma" de cada plantilla APPROVED en una respuesta de la API */
export function approvedKeys(json: unknown): string[] {
  const rows = (json as { data?: unknown })?.data;
  if (!Array.isArray(rows)) return [];
  return (rows as TemplateRow[])
    .filter(r => typeof r?.name === 'string' && String(r.status).toUpperCase() === 'APPROVED')
    .map(r => `${r.name}|${typeof r.language === 'string' ? r.language : ''}`);
}

/** ¿Esta nombre (+ idioma, si se da) en la lista de aprobadas? */
export function isApprovedIn(keys: Set<string>, name: string, language?: string): boolean {
  if (language) return keys.has(`${name}|${language}`);
  for (const k of keys) if (k.startsWith(`${name}|`)) return true;
  return false;
}

let cache: { keys: Set<string>; at: number } | null = null;
let lastFailAt = -Infinity;

async function fetchApproved(apiKey: string): Promise<Set<string>> {
  const waba = process.env.KAPSO_WABA_ID?.trim() || DEFAULT_WABA_ID;
  const keys = new Set<string>();
  const pageUrl = (after?: string) =>
    `${BASE}/${waba}/message_templates?limit=200&fields=name,language,status${after ? `&after=${encodeURIComponent(after)}` : ''}`;
  let url: string | null = pageUrl();
  for (let page = 0; url && page < 10; page++) {
    const res: Response = await fetch(url, { headers: { 'X-API-Key': apiKey }, cache: 'no-store' });
    const json: any = await res.json().catch(() => ({})); // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!res.ok) throw new Error(json?.error?.message || `HTTP ${res.status}`);
    for (const k of approvedKeys(json)) keys.add(k);
    // Siguiente pagina por cursor (el "next" de Meta apunta a graph.facebook.com)
    const after = json?.paging?.cursors?.after;
    url = json?.paging?.next && after ? pageUrl(String(after)) : null;
  }
  return keys;
}

/**
 * ¿Meta ya aprobo esta plantilla? Sin KAPSO_API_KEY (modo mock) responde
 * true: el envio tambien es mock, asi se puede probar el flujo completo.
 */
export async function isTemplateApproved(name: string, language?: string, now = Date.now()): Promise<boolean> {
  const apiKey = process.env.KAPSO_API_KEY?.trim();
  if (!apiKey) return true;

  const fresh = cache && now - cache.at < TTL_MS;
  if (!fresh && now - lastFailAt >= RETRY_MS) {
    try {
      cache = { keys: await fetchApproved(apiKey), at: now };
    } catch (err) {
      lastFailAt = now;
      console.error('[KapsoTemplates] No se pudo leer la lista de plantillas:', (err as Error).message);
    }
  }
  return cache ? isApprovedIn(cache.keys, name, language) : false;
}

/** Solo para pruebas */
export function resetTemplateCache() {
  cache = null;
  lastFailAt = -Infinity;
}

/**
 * Interruptor de emergencia: poner la variable en 'false' apaga ese grupo de
 * plantillas aunque Meta las haya aprobado. Sin variable → automatico.
 */
export function templatesKillSwitchOff(envVar: string): boolean {
  return process.env[envVar]?.trim().toLowerCase() === 'false';
}

export interface WaTemplateDetail {
  id: string;
  name: string;
  language: string;
  status: string;
  category: string;
  header: string | null;
  body: string;
  footer: string | null;
  buttons: { type: string; text: string; url?: string }[];
  params: string[];
  rejectedReason: string | null;
}

interface RawComponent { type?: string; text?: string; format?: string; buttons?: { type?: string; text?: string; url?: string }[] }

/** Convierte una plantilla de la API de Meta a algo facil de mostrar */
export function toTemplateDetail(raw: Record<string, unknown>): WaTemplateDetail {
  const comps = (Array.isArray(raw.components) ? raw.components : []) as RawComponent[];
  const byType = (t: string) => comps.find(c => String(c.type).toUpperCase() === t);
  const body = byType('BODY')?.text || '';
  const header = byType('HEADER');
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    language: String(raw.language ?? ''),
    status: String(raw.status ?? '').toUpperCase(),
    category: String(raw.category ?? '').toUpperCase(),
    header: header?.text ?? (header?.format ? `[${String(header.format).toLowerCase()}]` : null),
    body,
    footer: byType('FOOTER')?.text ?? null,
    buttons: (byType('BUTTONS')?.buttons || []).map(b => ({ type: String(b.type ?? ''), text: String(b.text ?? ''), ...(b.url ? { url: b.url } : {}) })),
    params: [...new Set([...body.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map(m => m[1]))],
    rejectedReason: typeof raw.rejected_reason === 'string' && raw.rejected_reason !== 'NONE' ? raw.rejected_reason : null,
  };
}

/** Todas las plantillas del numero (con texto), directo de Kapso. [] en modo mock. */
export async function listTemplateDetails(): Promise<WaTemplateDetail[]> {
  const apiKey = process.env.KAPSO_API_KEY?.trim();
  if (!apiKey) return [];
  const waba = process.env.KAPSO_WABA_ID?.trim() || DEFAULT_WABA_ID;
  const fields = 'id,name,language,status,category,components,rejected_reason';
  const out: WaTemplateDetail[] = [];
  let after: string | null = null;
  for (let page = 0; page < 10; page++) {
    const url: string = `${BASE}/${waba}/message_templates?limit=200&fields=${fields}${after ? `&after=${encodeURIComponent(after)}` : ''}`;
    const res: Response = await fetch(url, { headers: { 'X-API-Key': apiKey }, cache: 'no-store' });
    const json: any = await res.json().catch(() => ({})); // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!res.ok) throw new Error(json?.error?.message || `HTTP ${res.status}`);
    for (const r of (Array.isArray(json?.data) ? json.data : [])) out.push(toTemplateDetail(r));
    after = json?.paging?.next && json?.paging?.cursors?.after ? String(json.paging.cursors.after) : null;
    if (!after) break;
  }
  // La lista nueva tambien refresca el cache de aprobadas
  cache = { keys: new Set(out.filter(t => t.status === 'APPROVED').map(t => `${t.name}|${t.language}`)), at: Date.now() };
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
