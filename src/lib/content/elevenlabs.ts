/**
 * Texto a voz con ElevenLabs.
 *
 * La voz de marca (ELEVENLABS_VOICE_ID, por defecto Angelica) viene de la Voice
 * Library, que el plan Free no permite usar por API. Si ElevenLabs responde 402,
 * se usa automaticamente una voz predeterminada de la cuenta (premade), de
 * preferencia femenina. Al subir a Starter la voz de marca vuelve a usarse sola.
 * Plan Free: sin licencia comercial — no usar el audio en anuncios pagados.
 */

export const VIVELO_VOICE_ID = process.env.ELEVENLABS_VOICE_ID?.trim() || 'twZzvyYIl5ntDHC1Vatv';

const API = 'https://api.elevenlabs.io/v1';

export function elevenLabsConfigured(): boolean {
  return !!process.env.ELEVENLABS_API_KEY?.trim();
}

interface ElevenVoice {
  voice_id: string;
  name: string;
  category?: string;
  labels?: Record<string, string>;
}

/** Elige la voz predeterminada de respaldo: femenina y joven primero. Funcion pura. */
export function pickFallbackVoice(voices: ElevenVoice[]): ElevenVoice | null {
  const premade = voices.filter(v => v.category === 'premade');
  const score = (v: ElevenVoice) =>
    (v.labels?.gender === 'female' ? 2 : 0) + (v.labels?.age === 'young' ? 1 : 0);
  return [...premade].sort((a, b) => score(b) - score(a))[0] ?? null;
}

let fallbackVoiceId: string | null = null;

async function getFallbackVoiceId(apiKey: string): Promise<string> {
  if (fallbackVoiceId) return fallbackVoiceId;
  const res = await fetch(`${API}/voices`, { headers: { 'xi-api-key': apiKey } });
  if (!res.ok) throw new Error(`ElevenLabs: no se pudieron listar las voces (HTTP ${res.status})`);
  const json = (await res.json()) as { voices?: ElevenVoice[] };
  const voice = pickFallbackVoice(json.voices ?? []);
  if (!voice) throw new Error('ElevenLabs: la cuenta no tiene voces predeterminadas para el respaldo.');
  console.warn(`[ElevenLabs] Voz de marca no disponible en el plan actual; usando respaldo "${voice.name}" (${voice.voice_id})`);
  fallbackVoiceId = voice.voice_id;
  return voice.voice_id;
}

async function synthesize(apiKey: string, voiceId: string, text: string): Promise<Response> {
  return fetch(`${API}/text-to-speech/${voiceId}?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
    body: JSON.stringify({
      text,
      model_id: 'eleven_multilingual_v2',
      voice_settings: { stability: 0.45, similarity_boost: 0.8, style: 0.3 },
    }),
  });
}

export async function textToSpeech(text: string): Promise<Buffer> {
  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  if (!apiKey) throw new Error('Falta ELEVENLABS_API_KEY');

  let res = await synthesize(apiKey, VIVELO_VOICE_ID, text);
  if (res.status === 402) {
    res = await synthesize(apiKey, await getFallbackVoiceId(apiKey), text);
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`ElevenLabs HTTP ${res.status}: ${detail.slice(0, 300)}`);
  }
  return Buffer.from(await res.arrayBuffer());
}
