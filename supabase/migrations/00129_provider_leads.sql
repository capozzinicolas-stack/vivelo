-- Migration 00129: prospeccion de proveedores (fase P1)
--
-- Tablas aisladas para el sistema de prospeccion (REACTIVACION.md seccion 4).
-- No toca profiles, bookings, orders ni snapshots.
--
--   provider_leads       negocios encontrados (Google Places por ahora) con
--                        score y estado de pipeline.
--   lead_sourcing_runs   log de cada busqueda: que se busco, cuantos
--                        resultados/nuevos/duplicados y cuantas llamadas
--                        facturables a Google se hicieron (control de costo).
--
-- Acceso: solo admin (is_admin()) desde el navegador; crons y APIs usan
-- service-role.

CREATE TYPE public.lead_status AS ENUM (
  'new',                -- encontrado, score bajo el umbral
  'qualified',          -- score >= umbral, listo para outreach
  'contacted',
  'replied',
  'meeting',
  'registered',
  'service_published',
  'first_sale',
  'lost',
  'opted_out',
  'discarded'           -- no es proveedor de eventos / cadena / cerrado
);

CREATE TABLE public.provider_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_name text NOT NULL,
  category text,
  subcategory text,
  zone text,                       -- slug de VIVELO_ZONES
  municipality text,
  address text,
  lat double precision,
  lng double precision,
  phone_e164 text,
  email text,
  website text,
  instagram text,
  google_place_id text UNIQUE,
  google_maps_url text,
  google_types text[] NOT NULL DEFAULT '{}',
  rating numeric(2,1),
  reviews_count integer,
  followers integer,
  business_status text,
  score integer NOT NULL DEFAULT 0,
  score_reasons text[] NOT NULL DEFAULT '{}',
  source text NOT NULL DEFAULT 'google_places',
  source_query text,
  status public.lead_status NOT NULL DEFAULT 'new',
  next_action_at timestamptz,
  touch_count integer NOT NULL DEFAULT 0,
  last_channel text,
  last_contacted_at timestamptz,
  opt_out_at timestamptz,
  notes text,
  profile_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Dedup: un telefono / un instagram = un lead
CREATE UNIQUE INDEX provider_leads_phone_uniq ON public.provider_leads (phone_e164)
  WHERE phone_e164 IS NOT NULL;
CREATE UNIQUE INDEX provider_leads_instagram_uniq ON public.provider_leads (lower(instagram))
  WHERE instagram IS NOT NULL;
CREATE INDEX provider_leads_status_idx ON public.provider_leads (status, score DESC);
CREATE INDEX provider_leads_category_idx ON public.provider_leads (category, zone);

CREATE TRIGGER provider_leads_updated_at
  BEFORE UPDATE ON public.provider_leads
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE public.lead_sourcing_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  query text NOT NULL,
  category text,
  subcategory text,
  municipality text,
  results_count integer NOT NULL DEFAULT 0,
  new_leads integer NOT NULL DEFAULT 0,
  duplicates integer NOT NULL DEFAULT 0,
  api_requests integer NOT NULL DEFAULT 0,
  error text,
  triggered_by text NOT NULL DEFAULT 'cron',   -- 'cron' | 'admin'
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX lead_sourcing_runs_query_idx ON public.lead_sourcing_runs (query, created_at DESC);
CREATE INDEX lead_sourcing_runs_created_idx ON public.lead_sourcing_runs (created_at DESC);

-- RLS: solo admins
ALTER TABLE public.provider_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_sourcing_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins manage provider leads" ON public.provider_leads
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "Admins read sourcing runs" ON public.lead_sourcing_runs
  FOR SELECT TO authenticated USING (public.is_admin());

REVOKE ALL ON public.provider_leads FROM anon;
REVOKE ALL ON public.lead_sourcing_runs FROM anon;
