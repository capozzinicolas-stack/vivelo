-- 00124: Agrega al enum wa_event_type los valores que el codigo ya usa pero
-- que 00117 nunca creo. Sin esto:
--   - cron provider-no-service-reminder falla a diario (.eq con valor invalido)
--   - inserts en whatsapp_events de estos tipos fallan en silencio
-- Idempotente: IF NOT EXISTS permite correrla aunque se hayan agregado a mano.

ALTER TYPE wa_event_type ADD VALUE IF NOT EXISTS 'client_payment_authorized';
ALTER TYPE wa_event_type ADD VALUE IF NOT EXISTS 'provider_booking_accepted';
ALTER TYPE wa_event_type ADD VALUE IF NOT EXISTS 'provider_no_service_reminder';
