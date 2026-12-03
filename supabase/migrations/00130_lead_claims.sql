-- Migration 00130: "Reclama tu perfil" (fase P2 de prospeccion)
--
-- Cada lead calificado puede recibir un link unico /reclama/{claim_token}
-- con un borrador de servicio armado a partir de sus datos de Google. Al
-- reclamarlo, el proveedor crea su cuenta y el servicio queda en
-- pending_review como cualquier alta normal.
--
-- Solo agrega columnas a provider_leads (tabla aislada de P1). No toca
-- profiles, services, bookings ni snapshots. El acceso publico por token se
-- hace desde el servidor con service-role; RLS sigue siendo solo admin.

ALTER TABLE public.provider_leads
  ADD COLUMN claim_token text,
  ADD COLUMN claim_draft jsonb,
  ADD COLUMN claim_opened_at timestamptz,
  ADD COLUMN claimed_at timestamptz,
  ADD COLUMN claimed_service_id uuid REFERENCES public.services(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX provider_leads_claim_token_uniq
  ON public.provider_leads (claim_token)
  WHERE claim_token IS NOT NULL;
