-- Migration 00128: warnings del Supabase Security Advisor (2026-12-01)
--
-- 1. function_search_path_mutable: 13 funciones sin search_path fijo. Se fija
--    a "public, extensions" (extensions por si alguna usa unaccent u otras).
-- 2. rls_policy_always_true:
--    - referral_rewards "Insert referral rewards" (INSERT a public con true):
--      nadie inserta desde el navegador; /api/referrals/apply y el webhook usan
--      service-role. Se elimina: cualquiera podia crearse rewards falsos.
--    - marketing_events "Allow insert marketing events": el tracker de
--      impresiones inserta anonimo a proposito. Se acota: tipos validos y
--      user_id solo puede ser el propio (o null).
-- stripe_webhook_events con RLS y sin politicas es intencional (solo
-- service-role); no se toca.

-- 1. search_path fijo
ALTER FUNCTION public.fn_protect_commission_rate() SET search_path = public, extensions;
ALTER FUNCTION public.update_fiscal_data_updated_at() SET search_path = public, extensions;
ALTER FUNCTION public.decrement_campaign_usage(uuid) SET search_path = public, extensions;
ALTER FUNCTION public.update_updated_at_column() SET search_path = public, extensions;
ALTER FUNCTION public.increment_campaign_usage(uuid) SET search_path = public, extensions;
ALTER FUNCTION public.generate_slug(text) SET search_path = public, extensions;
ALTER FUNCTION public.generate_profile_slug() SET search_path = public, extensions;
ALTER FUNCTION public.update_sac_updated_at() SET search_path = public, extensions;
ALTER FUNCTION public.update_provider_referral_benefits_updated_at() SET search_path = public, extensions;
ALTER FUNCTION public.check_vendor_availability(uuid, timestamptz, timestamptz) SET search_path = public, extensions;
ALTER FUNCTION public.update_updated_at() SET search_path = public, extensions;
ALTER FUNCTION public.update_service_rating() SET search_path = public, extensions;
ALTER FUNCTION public.increment_view_count(uuid) SET search_path = public, extensions;

-- 2a. referral_rewards: sin INSERT desde el cliente
DROP POLICY IF EXISTS "Insert referral rewards" ON public.referral_rewards;

-- 2b. marketing_events: insert anonimo acotado
DROP POLICY IF EXISTS "Allow insert marketing events" ON public.marketing_events;
CREATE POLICY "Allow insert marketing events" ON public.marketing_events
  FOR INSERT TO anon, authenticated
  WITH CHECK (
    event_type IN ('impression', 'click')
    AND (user_id IS NULL OR user_id = auth.uid())
  );
