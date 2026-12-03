import type { SupabaseClient } from '@supabase/supabase-js';
import { draftPost, type ContentAudience, type ContentFormat } from './copywriter';
import { falSubmit, falStatus, falResult, FAL_MODELS, FAL_COST } from './fal';
import { textToSpeech } from './elevenlabs';

/**
 * Pipeline del generador de posts. Avanza por pasos porque el video tarda minutos:
 *
 *   image_pending  → imagen lista → (feed) ready
 *                                 → (reel) voz + submit video → video_pending
 *   video_pending  → video listo → submit merge con la voz → merging
 *   merging        → video final → ready
 *
 * El admin hace polling a GET /api/admin/content/[id], que llama advancePost.
 * Todos los archivos se copian al bucket publico content-generated porque
 * las URLs de fal.ai expiran.
 */

export interface ContentPost {
  id: string;
  audience: ContentAudience;
  format: ContentFormat;
  brief: string;
  status: 'image_pending' | 'video_pending' | 'merging' | 'ready' | 'failed';
  headline: string | null;
  caption: string | null;
  hashtags: string[];
  image_prompt: string | null;
  video_prompt: string | null;
  voice_script: string | null;
  image_url: string | null;
  audio_url: string | null;
  video_url: string | null;
  final_video_url: string | null;
  fal_status_url: string | null;
  fal_response_url: string | null;
  advancing_at: string | null;
  error: string | null;
  cost_usd: number;
  created_at: string;
}

const BUCKET = 'content-generated';
const LOCK_MS = 2 * 60 * 1000;

async function store(supabase: SupabaseClient, path: string, data: Buffer, contentType: string): Promise<string> {
  const { error } = await supabase.storage.from(BUCKET).upload(path, data, { contentType, upsert: true });
  if (error) throw new Error(`No se pudo guardar ${path}: ${error.message}`);
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

async function download(url: string): Promise<Buffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`No se pudo descargar el archivo generado (HTTP ${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

export async function createPost(
  supabase: SupabaseClient,
  input: { audience: ContentAudience; format: ContentFormat; brief: string },
  userId: string
): Promise<ContentPost> {
  const draft = await draftPost(input);

  const { data: row, error } = await supabase
    .from('content_posts')
    .insert({
      audience: input.audience,
      format: input.format,
      brief: input.brief,
      status: 'image_pending',
      headline: draft.headline,
      caption: draft.caption,
      hashtags: draft.hashtags,
      image_prompt: draft.image_prompt,
      video_prompt: input.format === 'reel' ? draft.video_prompt : null,
      voice_script: input.format === 'reel' ? draft.voice_script : null,
      created_by: userId,
    })
    .select('*')
    .single<ContentPost>();
  if (error || !row) throw new Error(`No se pudo guardar el post: ${error?.message}`);

  try {
    const job = await falSubmit(FAL_MODELS.image, {
      prompt: draft.image_prompt,
      aspect_ratio: input.format === 'reel' ? '9:16' : '4:5',
      num_images: 1,
      output_format: 'jpeg',
      resolution: '1K',
    });
    const { data } = await supabase
      .from('content_posts')
      .update({ fal_status_url: job.statusUrl, fal_response_url: job.responseUrl, cost_usd: FAL_COST.image })
      .eq('id', row.id)
      .select('*')
      .single<ContentPost>();
    return data ?? row;
  } catch (err) {
    await supabase.from('content_posts').update({ status: 'failed', error: (err as Error).message }).eq('id', row.id);
    throw err;
  }
}

/** Revisa el paso en curso y, si termino, lanza el siguiente. Idempotente y con lock. */
export async function advancePost(supabase: SupabaseClient, id: string): Promise<ContentPost | null> {
  const { data: post } = await supabase.from('content_posts').select('*').eq('id', id).maybeSingle<ContentPost>();
  if (!post || post.status === 'ready' || post.status === 'failed' || !post.fal_status_url || !post.fal_response_url) return post;

  const now = new Date();
  const { data: locked } = await supabase
    .from('content_posts')
    .update({ advancing_at: now.toISOString() })
    .eq('id', id)
    .eq('status', post.status)
    .or(`advancing_at.is.null,advancing_at.lt.${new Date(now.getTime() - LOCK_MS).toISOString()}`)
    .select('id');
  if (!locked?.length) return post;

  const update: Record<string, unknown> = { advancing_at: null };
  try {
    const st = await falStatus(post.fal_status_url);
    if (st.status !== 'COMPLETED') {
      await supabase.from('content_posts').update(update).eq('id', id);
      return post;
    }
    if (st.error) throw new Error(st.error);

    if (post.status === 'image_pending') {
      if (post.image_url) {
        update.image_url = post.image_url; // reintento: la imagen ya estaba guardada
      } else {
        const result = await falResult<{ images?: { url: string }[] }>(post.fal_response_url);
        const url = result.images?.[0]?.url;
        if (!url) throw new Error('fal no regreso imagen');
        update.image_url = await store(supabase, `${id}/imagen.jpg`, await download(url), 'image/jpeg');
      }

      if (post.format === 'feed') {
        update.status = 'ready';
      } else {
        update.audio_url = post.audio_url
          ?? await store(supabase, `${id}/voz.mp3`, await textToSpeech(post.voice_script || post.headline || 'Vivelo'), 'audio/mpeg');
        const job = await falSubmit(FAL_MODELS.imageToVideo, {
          prompt: post.video_prompt || 'Subtle slow camera push-in, natural movement',
          image_url: update.image_url,
          duration: '5',
        });
        Object.assign(update, {
          status: 'video_pending',
          fal_status_url: job.statusUrl,
          fal_response_url: job.responseUrl,
          cost_usd: Number(post.cost_usd) + FAL_COST.video5s,
        });
      }
    } else if (post.status === 'video_pending') {
      if (post.video_url) {
        update.video_url = post.video_url; // reintento: el video ya estaba guardado
      } else {
        const result = await falResult<{ video?: { url: string } }>(post.fal_response_url);
        const url = result.video?.url;
        if (!url) throw new Error('fal no regreso video');
        update.video_url = await store(supabase, `${id}/video-sin-voz.mp4`, await download(url), 'video/mp4');
      }
      const job = await falSubmit(FAL_MODELS.mergeAudioVideo, { video_url: update.video_url, audio_url: post.audio_url });
      Object.assign(update, {
        status: 'merging',
        fal_status_url: job.statusUrl,
        fal_response_url: job.responseUrl,
        cost_usd: Number(post.cost_usd) + FAL_COST.merge,
      });
    } else if (post.status === 'merging') {
      const result = await falResult<{ video?: { url: string } }>(post.fal_response_url);
      const url = result.video?.url;
      if (!url) throw new Error('fal no regreso el video con voz');
      update.final_video_url = await store(supabase, `${id}/reel.mp4`, await download(url), 'video/mp4');
      update.status = 'ready';
    }
  } catch (err) {
    console.error('[ContentPipeline]', id, err);
    update.status = 'failed';
    update.error = (err as Error).message.slice(0, 500);
  }

  const { data } = await supabase.from('content_posts').update(update).eq('id', id).select('*').single<ContentPost>();
  return data ?? post;
}

/**
 * Reintenta un post fallido desde el paso donde se quedo. Lo que ya se guardo
 * en el bucket (imagen, voz, video) se reutiliza, asi que no se vuelve a pagar.
 */
export async function retryPost(supabase: SupabaseClient, id: string): Promise<ContentPost | null> {
  const { data: post } = await supabase.from('content_posts').select('*').eq('id', id).maybeSingle<ContentPost>();
  if (!post || post.status !== 'failed') return post;
  if (!post.fal_status_url || !post.fal_response_url) throw new Error('Este post no se puede reintentar; genera uno nuevo.');

  const step: ContentPost['status'] = post.format === 'reel' && post.video_url ? 'video_pending' : 'image_pending';
  const { data } = await supabase
    .from('content_posts')
    .update({ status: step, error: null, advancing_at: null })
    .eq('id', id)
    .eq('status', 'failed')
    .select('id');
  return data?.length ? advancePost(supabase, id) : post;
}
