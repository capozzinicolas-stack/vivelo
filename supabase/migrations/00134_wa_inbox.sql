-- Inbox de WhatsApp (numero de Kapso) dentro del admin de Vivelo:
-- conversaciones, mensajes, notas internas, etiquetas y asignaciones.
-- Solo el servidor escribe (service-role); los admins leen.

CREATE TABLE IF NOT EXISTS public.wa_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_e164 text NOT NULL UNIQUE,
  contact_name text,
  lead_id uuid REFERENCES public.provider_leads(id) ON DELETE SET NULL,
  profile_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  assigned_to uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  tags text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  last_message_at timestamptz,
  last_inbound_at timestamptz,
  last_message_preview text,
  last_direction text,
  unread_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wa_conv_last ON public.wa_conversations (last_message_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_wa_conv_assigned ON public.wa_conversations (assigned_to);
CREATE INDEX IF NOT EXISTS idx_wa_conv_lead ON public.wa_conversations (lead_id);
CREATE INDEX IF NOT EXISTS idx_wa_conv_profile ON public.wa_conversations (profile_id);

CREATE TABLE IF NOT EXISTS public.wa_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.wa_conversations(id) ON DELETE CASCADE,
  direction text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  kind text NOT NULL DEFAULT 'text',
  body text,
  template_name text,
  template_params jsonb,
  wa_message_id text UNIQUE,
  status text NOT NULL DEFAULT 'sent',
  error text,
  source text,
  sent_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wa_msg_conv ON public.wa_messages (conversation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.wa_conversation_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.wa_conversations(id) ON DELETE CASCADE,
  author_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wa_notes_conv ON public.wa_conversation_notes (conversation_id, created_at);

DROP TRIGGER IF EXISTS set_wa_conversations_updated_at ON public.wa_conversations;
CREATE TRIGGER set_wa_conversations_updated_at
  BEFORE UPDATE ON public.wa_conversations
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.wa_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wa_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wa_conversation_notes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins read wa conversations" ON public.wa_conversations;
CREATE POLICY "Admins read wa conversations" ON public.wa_conversations
  FOR SELECT TO authenticated USING (public.is_admin());
DROP POLICY IF EXISTS "Admins read wa messages" ON public.wa_messages;
CREATE POLICY "Admins read wa messages" ON public.wa_messages
  FOR SELECT TO authenticated USING (public.is_admin());
DROP POLICY IF EXISTS "Admins read wa notes" ON public.wa_conversation_notes;
CREATE POLICY "Admins read wa notes" ON public.wa_conversation_notes
  FOR SELECT TO authenticated USING (public.is_admin());

REVOKE ALL ON public.wa_conversations, public.wa_messages, public.wa_conversation_notes FROM anon;

-- Historial: conversaciones de prospeccion ya registradas
INSERT INTO public.wa_conversations (phone_e164, contact_name, lead_id, profile_id)
SELECT DISTINCT ON (l.phone_e164) l.phone_e164, l.business_name, l.id, l.profile_id
FROM public.provider_leads l
WHERE l.phone_e164 IS NOT NULL
  AND EXISTS (SELECT 1 FROM public.lead_outreach_events e WHERE e.lead_id = l.id)
ORDER BY l.phone_e164, l.updated_at DESC
ON CONFLICT (phone_e164) DO NOTHING;

INSERT INTO public.wa_messages (conversation_id, direction, kind, body, template_name, wa_message_id, status, error, source, created_at)
SELECT c.id, e.direction,
  CASE WHEN e.direction = 'outbound' AND (e.template_name LIKE 'prosp%' OR e.template_name LIKE 'vivelo\_%' OR e.body LIKE '[vivelo\_%') THEN 'template' ELSE 'text' END,
  e.body, e.template_name, e.wa_message_id, e.status, e.error,
  CASE WHEN e.direction = 'inbound' THEN 'contacto' WHEN e.template_name = 'vivi' THEN 'vivi' ELSE 'sistema' END,
  e.created_at
FROM public.lead_outreach_events e
JOIN public.provider_leads l ON l.id = e.lead_id
JOIN public.wa_conversations c ON c.phone_e164 = l.phone_e164
ON CONFLICT (wa_message_id) DO NOTHING;

UPDATE public.wa_conversations c SET
  last_message_at = m.last_at,
  last_inbound_at = m.last_in,
  last_message_preview = left(m.last_body, 140),
  last_direction = m.last_dir
FROM (
  SELECT conversation_id,
    max(created_at) AS last_at,
    max(created_at) FILTER (WHERE direction = 'inbound') AS last_in,
    (array_agg(body ORDER BY created_at DESC))[1] AS last_body,
    (array_agg(direction ORDER BY created_at DESC))[1] AS last_dir
  FROM public.wa_messages GROUP BY conversation_id
) m
WHERE m.conversation_id = c.id;
