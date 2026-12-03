-- Migration 00132: generador de posts con IA (imagen + video + voz)
--
-- Cada fila es un "paquete" de post: copy (Claude), imagen (fal.ai),
-- y opcionalmente video vertical con voz (fal.ai + ElevenLabs).
-- La generacion avanza por pasos (status) porque el video tarda minutos.
-- Tabla aislada: no toca profiles, services, bookings ni snapshots.

CREATE TABLE public.content_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  audience text NOT NULL CHECK (audience IN ('clientes', 'proveedores')),
  format text NOT NULL CHECK (format IN ('feed', 'reel')),
  brief text NOT NULL,
  status text NOT NULL DEFAULT 'image_pending'
    CHECK (status IN ('image_pending', 'video_pending', 'merging', 'ready', 'failed')),
  headline text,
  caption text,
  hashtags text[] NOT NULL DEFAULT '{}',
  image_prompt text,
  video_prompt text,
  voice_script text,
  image_url text,
  audio_url text,
  video_url text,
  final_video_url text,
  fal_status_url text,
  fal_response_url text,
  advancing_at timestamptz,          -- lock para que dos polls no avancen el mismo paso
  error text,
  cost_usd numeric(6,3) NOT NULL DEFAULT 0,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX content_posts_created_idx ON public.content_posts (created_at DESC);

CREATE TRIGGER content_posts_updated_at
  BEFORE UPDATE ON public.content_posts
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.content_posts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins manage content posts" ON public.content_posts
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
REVOKE ALL ON public.content_posts FROM anon;

-- Bucket publico para los archivos generados (las URLs de fal.ai expiran)
INSERT INTO storage.buckets (id, name, public)
VALUES ('content-generated', 'content-generated', true)
ON CONFLICT (id) DO NOTHING;
