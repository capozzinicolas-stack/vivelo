-- 00116_whatsapp_integration.sql
-- WhatsApp integration via Mirlo: template config, message log, broadcasts

-- ─── Enums ────────────────────────────────────────────────────

CREATE TYPE whatsapp_trigger_type AS ENUM (
  'booking_confirmed',
  'booking_cancelled',
  'event_reminder',
  'verification_codes',
  'service_approved',
  'admin_manual',
  'broadcast'
);

CREATE TYPE whatsapp_message_status AS ENUM (
  'pending',
  'accepted',
  'sent',
  'delivered',
  'read',
  'failed'
);

-- ─── Table 1: Template Config ─────────────────────────────────

CREATE TABLE whatsapp_template_config (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trigger_type whatsapp_trigger_type NOT NULL UNIQUE,
  template_name TEXT NOT NULL,
  meta_template_id TEXT NOT NULL DEFAULT 'PENDING',
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER set_updated_at_whatsapp_template_config
  BEFORE UPDATE ON whatsapp_template_config
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ─── Table 2: Message Log ─────────────────────────────────────

CREATE TABLE whatsapp_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
  phone TEXT NOT NULL,
  trigger_type whatsapp_trigger_type NOT NULL,
  template_name TEXT,
  meta_template_id TEXT,
  variables JSONB,
  mirlo_message_id TEXT,
  mirlo_conversation_id TEXT,
  status whatsapp_message_status NOT NULL DEFAULT 'pending',
  error_message TEXT,
  booking_id UUID REFERENCES bookings(id) ON DELETE SET NULL,
  service_id UUID REFERENCES services(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_wa_messages_profile ON whatsapp_messages(profile_id);
CREATE INDEX idx_wa_messages_trigger ON whatsapp_messages(trigger_type);
CREATE INDEX idx_wa_messages_status ON whatsapp_messages(status);
CREATE INDEX idx_wa_messages_created ON whatsapp_messages(created_at DESC);

CREATE TRIGGER set_updated_at_whatsapp_messages
  BEFORE UPDATE ON whatsapp_messages
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ─── Table 3: Broadcasts ──────────────────────────────────────

CREATE TABLE whatsapp_broadcasts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  template_name TEXT,
  meta_template_id TEXT,
  mirlo_broadcast_id TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  total_recipients INT NOT NULL DEFAULT 0,
  sent_count INT NOT NULL DEFAULT 0,
  delivered_count INT NOT NULL DEFAULT 0,
  read_count INT NOT NULL DEFAULT 0,
  failed_count INT NOT NULL DEFAULT 0,
  created_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_wa_broadcasts_created ON whatsapp_broadcasts(created_at DESC);

CREATE TRIGGER set_updated_at_whatsapp_broadcasts
  BEFORE UPDATE ON whatsapp_broadcasts
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ─── RLS ──────────────────────────────────────────────────────

ALTER TABLE whatsapp_template_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_broadcasts ENABLE ROW LEVEL SECURITY;

-- Admins manage all (via service-role in API routes)
CREATE POLICY "Admins manage whatsapp_template_config" ON whatsapp_template_config
  FOR ALL USING (
    EXISTS (SELECT 1 FROM profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin')
  );

CREATE POLICY "Admins manage whatsapp_messages" ON whatsapp_messages
  FOR ALL USING (
    EXISTS (SELECT 1 FROM profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin')
  );

CREATE POLICY "Admins manage whatsapp_broadcasts" ON whatsapp_broadcasts
  FOR ALL USING (
    EXISTS (SELECT 1 FROM profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin')
  );

-- ─── Seed: Template Configs ───────────────────────────────────

INSERT INTO whatsapp_template_config (trigger_type, template_name, meta_template_id, is_active) VALUES
  ('booking_confirmed', 'vivelo_reserva_confirmada', 'PENDING', true),
  ('booking_cancelled', 'vivelo_reserva_cancelada', 'PENDING', true),
  ('event_reminder', 'vivelo_recordatorio_evento', 'PENDING', true),
  ('verification_codes', 'vivelo_codigo_verificacion', 'PENDING', true),
  ('service_approved', 'vivelo_servicio_aprobado', 'PENDING', true),
  ('admin_manual', 'vivelo_mensaje_admin', 'PENDING', true),
  ('broadcast', 'vivelo_mensaje_admin', 'PENDING', true);
