import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';

/**
 * Redacta el paquete de un post (copy + prompts de imagen/video + guion de voz)
 * con las reglas de marca de Vivelo (vivelo-social-engine).
 */

export type ContentAudience = 'clientes' | 'proveedores';
export type ContentFormat = 'feed' | 'reel';

const PostDraftSchema = z.object({
  headline: z.string().describe('Titular corto para la imagen, max 7 palabras, español mexicano'),
  caption: z.string().describe('Copy completo del post: hook, 2-3 lineas de valor, un solo CTA. 2-4 emojis. Sin hashtags.'),
  hashtags: z.array(z.string()).describe('8 a 15 hashtags sin espacios, incluyendo #Vivelo y #SoloVivelo'),
  image_prompt: z.string().describe('Prompt en ingles para una foto fotorrealista. Sin texto, letras, logos ni marcas de agua en la imagen.'),
  video_prompt: z.string().describe('Prompt en ingles de 1-2 frases describiendo movimiento sutil de camara y escena para animar la imagen 5 segundos'),
  voice_script: z.string().describe('Locucion en español mexicano para 5 segundos: maximo 14 palabras, termina mencionando Vivelo'),
});

export type PostDraft = z.infer<typeof PostDraftSchema>;

const SYSTEM = `Eres el equipo de contenido de Vivelo (solovivelo.com), marketplace mexicano de servicios para eventos (taquizas, banquetes, DJ, foto, decoracion, mobiliario, meseros, belleza) en CDMX y alrededores.

Reglas de marca:
- Español mexicano, tuteo siempre. Cercano, energico, profesional sin ser corporativo. Frases cortas.
- Nunca vendedor agresivo. Evita "¡No te lo pierdas!", "¡Increible oportunidad!" y clickbait.
- Estructura del caption: hook en la primera linea (pregunta, dato o pain point), valor concreto en 2-3 lineas, un solo CTA.
- No inventes cifras, precios, testimonios ni nombres de clientes o proveedores.
- Colores de marca para inspirar la direccion de arte: dorado #ECBE38, morado profundo #43276C, off-white #FCF7F4.

Audiencias (nunca mezclarlas):
- clientes: personas organizando bodas, XV años, cumpleaños, bautizos, posadas, eventos de empresa. Promesa: "Todo para tu evento en un solo lugar. Compara, reserva y disfruta." CTA tipico: link en bio / solovivelo.com.
- proveedores: negocios de eventos que buscan mas clientes. Promesa: "Mas eventos, menos esfuerzo. Tu siguiente cliente ya esta buscando." Publicar es gratis y solo pagan comision cuando venden. Early Adopter: 0% de comision los 3 meses posteriores al lanzamiento oficial. CTA tipico: nuevosproveedores.solovivelo.com o escribir por WhatsApp.

Direccion de arte para image_prompt: escenas reales de eventos mexicanos (salones, jardines, patios, comida, montajes, gente celebrando, proveedores trabajando), luz calida natural, look de foto de celular de buena calidad o editorial, personas latinas, nada de estetica de stock generica. Nunca texto en la imagen.`;

export async function draftPost(input: { audience: ContentAudience; format: ContentFormat; brief: string }): Promise<PostDraft> {
  const client = new Anthropic();
  const response = await client.messages.parse({
    model: 'claude-opus-5-5',
    max_tokens: 16000,
    output_config: { effort: 'low', format: zodOutputFormat(PostDraftSchema) },
    system: SYSTEM,
    messages: [{
      role: 'user',
      content: `Audiencia: ${input.audience}\nFormato: ${input.format === 'reel' ? 'reel/historia vertical 9:16 con video y voz' : 'post de feed 4:5 (solo imagen)'}\nTema / brief: ${input.brief}`,
    }],
  });
  if (response.stop_reason === 'refusal' || !response.parsed_output) {
    throw new Error('No se pudo redactar el post. Prueba con otro brief.');
  }
  const d = response.parsed_output;
  return {
    ...d,
    hashtags: d.hashtags.map(h => (h.startsWith('#') ? h : `#${h}`).replace(/\s+/g, '')).slice(0, 15),
  };
}
