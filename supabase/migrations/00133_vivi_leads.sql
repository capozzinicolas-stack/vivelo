-- Vivi (agente de IA) contestando a leads de prospeccion por WhatsApp.
-- vivi_paused_at: Vivi deja de contestar a ese lead (handoff a humano o pausa manual).
ALTER TABLE public.provider_leads
  ADD COLUMN IF NOT EXISTS vivi_paused_at timestamptz,
  ADD COLUMN IF NOT EXISTS vivi_pause_reason text;
