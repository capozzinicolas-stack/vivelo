-- Migration 00127: email y telefono de profiles solo para quien tiene relacion
--
-- Hallazgo (2026-12-01): cualquier usuario logueado podia leer email y phone de
-- TODOS los perfiles (clientes y proveedores). Permite scrapear contactos de
-- proveedores y saltarse el marketplace.
--
-- Cambios:
--   1. anon/authenticated pierden SELECT sobre email y phone (privilegios por
--      columna, mismo patron que 00126).
--   2. RPC get_profile_contacts(ids): devuelve email/phone solo de perfiles con
--      los que el usuario tiene relacion:
--        - el propio perfil
--        - admin (todos)
--        - contraparte de una reserva (cliente <-> proveedor)
--        - proveedor referido por el usuario (referral_rewards)
--   3. profiles_public (no usada en codigo) se recrea sin email/phone para que
--      no falle por permisos.
--
-- Server-side (service-role) no cambia: webhooks, crons y APIs siguen leyendo
-- contactos para enviar emails/WhatsApp.
-- UPDATE no cambia: el usuario sigue pudiendo editar su telefono.

-- 1. Privilegios por columna
REVOKE SELECT ON public.profiles FROM anon, authenticated;

GRANT SELECT (
  id, full_name, avatar_url, role, company_name, bio, verified,
  created_at, updated_at, apply_buffers_to_all, global_buffer_before_minutes,
  global_buffer_after_minutes, max_concurrent_services, default_cancellation_policy_id,
  commission_rate, banking_status, must_change_password, slug, early_adopter_ends_at,
  admin_level
) ON public.profiles TO anon, authenticated;

-- 2. Contactos con relacion
CREATE OR REPLACE FUNCTION public.get_profile_contacts(p_ids uuid[])
RETURNS TABLE (id uuid, email text, phone text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.id, p.email::text, p.phone::text
  FROM public.profiles p
  WHERE auth.uid() IS NOT NULL
    AND p.id = ANY (p_ids)
    AND (
      p.id = auth.uid()
      OR public.is_admin()
      OR EXISTS (
        SELECT 1 FROM public.bookings b
        WHERE (b.client_id = auth.uid() AND b.provider_id = p.id)
           OR (b.provider_id = auth.uid() AND b.client_id = p.id)
      )
      OR EXISTS (
        SELECT 1 FROM public.referral_rewards r
        WHERE r.referrer_id = auth.uid() AND r.referred_id = p.id
      )
    );
$$;

REVOKE ALL ON FUNCTION public.get_profile_contacts(uuid[]) FROM public;
GRANT EXECUTE ON FUNCTION public.get_profile_contacts(uuid[]) TO authenticated;

-- 3. Vista publica sin contacto
DROP VIEW IF EXISTS public.profiles_public;
CREATE VIEW public.profiles_public WITH (security_invoker = on) AS
SELECT
  id, full_name, role, avatar_url, company_name, bio, slug, verified,
  max_concurrent_services, apply_buffers_to_all, global_buffer_before_minutes,
  global_buffer_after_minutes, banking_status, must_change_password,
  created_at, updated_at
FROM public.profiles;

GRANT SELECT ON public.profiles_public TO anon, authenticated;
