-- Agenda de Vivi: el calendario de Google de la cuenta admin y las juntas que agenda Vivi
CREATE TABLE IF NOT EXISTS public.admin_calendar_connection (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  google_email text NOT NULL,
  refresh_token_encrypted text NOT NULL,
  calendar_id text NOT NULL DEFAULT 'primary',
  connected_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  connected_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.vivi_meetings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid REFERENCES public.provider_leads(id) ON DELETE SET NULL,
  phone_e164 text NOT NULL,
  business_name text,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  google_event_id text,
  meet_url text,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_vivi_meetings_starts ON public.vivi_meetings (starts_at);
CREATE INDEX IF NOT EXISTS idx_vivi_meetings_lead ON public.vivi_meetings (lead_id);

DROP TRIGGER IF EXISTS trg_admin_calendar_connection_updated ON public.admin_calendar_connection;
CREATE TRIGGER trg_admin_calendar_connection_updated BEFORE UPDATE ON public.admin_calendar_connection
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.admin_calendar_connection ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vivi_meetings ENABLE ROW LEVEL SECURITY;
-- El token solo se lee con service-role; los admins ven las juntas
DROP POLICY IF EXISTS "Admins read vivi meetings" ON public.vivi_meetings;
CREATE POLICY "Admins read vivi meetings" ON public.vivi_meetings
  FOR SELECT TO authenticated USING (public.is_admin());
REVOKE ALL ON public.admin_calendar_connection, public.vivi_meetings FROM anon;
REVOKE ALL ON public.admin_calendar_connection FROM authenticated;
