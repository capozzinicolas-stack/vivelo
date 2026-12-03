-- Migration 00131: cola de aprobacion + cadencia de WhatsApp (fase P2)
--
-- Un admin aprueba cada lead calificado antes de escribirle. La cadencia es
-- dia 0 / 7 / 14 por plantilla de WhatsApp (Kapso). Cualquier respuesta corta
-- la cadencia; BAJA/STOP marca opt-out.
--
-- Solo toca provider_leads (tabla aislada de P1) y crea tablas nuevas.
-- No toca profiles, services, bookings ni snapshots.

ALTER TABLE public.provider_leads
  ADD COLUMN outreach_step smallint NOT NULL DEFAULT 0,       -- mensajes de la cadencia ya enviados (0-3)
  ADD COLUMN outreach_approved_at timestamptz,
  ADD COLUMN outreach_approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN last_inbound_at timestamptz,
  ADD COLUMN last_inbound_text text;

CREATE INDEX provider_leads_outreach_due_idx
  ON public.provider_leads (next_action_at)
  WHERE outreach_approved_at IS NOT NULL AND opt_out_at IS NULL;

-- Bitacora de mensajes (enviados y recibidos) por lead
CREATE TABLE public.lead_outreach_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES public.provider_leads(id) ON DELETE CASCADE,
  direction text NOT NULL CHECK (direction IN ('outbound', 'inbound')),
  channel text NOT NULL DEFAULT 'whatsapp',
  step smallint,
  template_name text,
  body text,
  wa_message_id text,
  status text NOT NULL,            -- sent | failed | received | delivered | read
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX lead_outreach_events_lead_idx ON public.lead_outreach_events (lead_id, created_at DESC);
CREATE INDEX lead_outreach_events_wamid_idx ON public.lead_outreach_events (wa_message_id) WHERE wa_message_id IS NOT NULL;
CREATE INDEX lead_outreach_events_day_idx ON public.lead_outreach_events (created_at) WHERE direction = 'outbound';

-- Idempotencia de webhooks de Kapso (header X-Idempotency-Key)
CREATE TABLE public.kapso_webhook_events (
  idempotency_key text PRIMARY KEY,
  event_type text,
  received_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.lead_outreach_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kapso_webhook_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins read outreach events" ON public.lead_outreach_events
  FOR SELECT TO authenticated USING (public.is_admin());

REVOKE ALL ON public.lead_outreach_events FROM anon;
REVOKE ALL ON public.kapso_webhook_events FROM anon, authenticated;
