/**
 * Texto a voz con ElevenLabs (voz de marca: Angelica).
 * Plan Free: sin licencia comercial — pasar a Starter antes de usar el audio en anuncios.
 */

export const VIVELO_VOICE_ID = process.env.ELEVENLABS_VOICE_ID?.trim() || 'twZzvyYIl5ntDHC1Vatv';

export function elevenLabsConfigured(): boolean {
  return !!process.env.ELEVENLABS_API_KEY?.trim();
}

export async function textToSpeech(text: string): Promise<Buffer> {
  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  if (!apiKey) throw new Error('Falta ELEVENLABS_API_KEY');
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${VIVELO_VOICE_ID}?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
    body: JSON.stringify({
      text,
      model_id: 'eleven_multilingual_v2',
      voice_settings: { stability: 0.45, similarity_boost: 0.8, style: 0.3 },
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    if (res.status === 402) {
      throw new Error('ElevenLabs: el plan Free no permite usar esta voz por API. Sube a Starter (5 USD) o cambia ELEVENLABS_VOICE_ID a una voz predeterminada, y dale Reintentar.');
    }
    throw new Error(`ElevenLabs HTTP ${res.status}: ${detail.slice(0, 300)}`);
  }
  return Buffer.from(await res.arrayBuffer());
}
