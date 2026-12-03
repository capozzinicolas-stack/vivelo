/**
 * Cliente HTTP minimo de la cola de fal.ai (https://queue.fal.run).
 * Usar siempre las status_url / response_url que regresa el submit:
 * los modelos con subrutas no aceptan la ruta completa en esas URLs.
 */

const QUEUE = 'https://queue.fal.run';

export const FAL_MODELS = {
  image: 'fal-ai/nano-banana-pro',
  imageToVideo: 'fal-ai/kling-video/v2.5-turbo/standard/image-to-video',
  mergeAudioVideo: 'fal-ai/ffmpeg-api/merge-audio-video',
} as const;

/** Costos aproximados en USD (paginas de fal.ai, dic 2026) */
export const FAL_COST = { image: 0.15, video5s: 0.21, merge: 0.01 } as const;

function key(): string {
  const k = process.env.FAL_KEY?.trim();
  if (!k) throw new Error('Falta FAL_KEY');
  return k;
}

export function falConfigured(): boolean {
  return !!process.env.FAL_KEY?.trim();
}

export interface FalJob {
  statusUrl: string;
  responseUrl: string;
}

export async function falSubmit(model: string, input: Record<string, unknown>): Promise<FalJob> {
  const res = await fetch(`${QUEUE}/${model}`, {
    method: 'POST',
    headers: { Authorization: `Key ${key()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`fal ${model}: ${json?.detail ? JSON.stringify(json.detail) : `HTTP ${res.status}`}`.slice(0, 500));
  if (!json.status_url || !json.response_url) throw new Error(`fal ${model}: respuesta sin status_url`);
  return { statusUrl: json.status_url, responseUrl: json.response_url };
}

export type FalStatus = 'IN_QUEUE' | 'IN_PROGRESS' | 'COMPLETED';

export async function falStatus(statusUrl: string): Promise<{ status: FalStatus; error: string | null }> {
  const res = await fetch(statusUrl, { headers: { Authorization: `Key ${key()}` } });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`fal status: HTTP ${res.status}`);
  return { status: json.status, error: json.error ? String(json.error).slice(0, 500) : null };
}

export async function falResult<T = Record<string, unknown>>(responseUrl: string): Promise<T> {
  const res = await fetch(responseUrl, { headers: { Authorization: `Key ${key()}` } });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`fal result: ${json?.detail ? JSON.stringify(json.detail) : `HTTP ${res.status}`}`.slice(0, 500));
  return json as T;
}
