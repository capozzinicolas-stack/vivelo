-- Migration 00126: Datos bancarios de profiles solo para el dueno, admin y servidor
--
-- Hallazgo (2026-12-01): rfc, clabe y bank_document_url de los proveedores se
-- podian leer (a) por cualquier usuario logueado via la politica "Authenticated
-- users can view profiles" y (b) se serializaban en el HTML publico de los
-- servicios (provider:profiles(*)). RLS filtra filas, no columnas, asi que se
-- usan privilegios por columna.
--
-- Cambios:
--   1. anon/authenticated pierden SELECT de tabla y lo recuperan solo en las
--      columnas no sensibles. rfc, clabe, bank_document_url y
--      banking_rejection_reason quedan fuera.
--   2. RPC get_my_banking(): el usuario lee SUS datos bancarios.
--   3. Fix del trigger de 00125: el proveedor puede limpiar
--      banking_rejection_reason al reenviar sus datos a revision.
--
-- El codigo dejo de usar select('*') / profiles(*) desde el cliente
-- (src/lib/supabase/profile-columns.ts). Admin lee datos bancarios via
-- /api/admin/providers/banking-pending (service-role).
-- UPDATE no cambia: el proveedor sigue pudiendo escribir su rfc/clabe.

-- 1. Privilegios por columna
REVOKE SELECT ON public.profiles FROM anon, authenticated;

GRANT SELECT (
  id, email, full_name, avatar_url, role, phone, company_name, bio, verified,
  created_at, updated_at, apply_buffers_to_all, global_buffer_before_minutes,
  global_buffer_after_minutes, max_concurrent_services, default_cancellation_policy_id,
  commission_rate, banking_status, must_change_password, slug, early_adopter_ends_at,
  admin_level
) ON public.profiles TO anon, authenticated;

-- 2. Datos bancarios propios
CREATE OR REPLACE FUNCTION public.get_my_banking()
RETURNS TABLE (
  rfc text,
  clabe text,
  bank_document_url text,
  banking_rejection_reason text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.rfc::text, p.clabe::text, p.bank_document_url::text, p.banking_rejection_reason::text
  FROM public.profiles p
  WHERE p.id = auth.uid();
$$;

REVOKE ALL ON FUNCTION public.get_my_banking() FROM public;
GRANT EXECUTE ON FUNCTION public.get_my_banking() TO authenticated;

-- 3. Trigger de columnas privilegiadas (reemplaza la version de 00125)
CREATE OR REPLACE FUNCTION public.fn_protect_profile_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.role() = 'service_role' OR auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role
     OR NEW.verified IS DISTINCT FROM OLD.verified
     OR NEW.admin_level IS DISTINCT FROM OLD.admin_level
     OR NEW.early_adopter_ends_at IS DISTINCT FROM OLD.early_adopter_ends_at
     OR NEW.must_change_password IS DISTINCT FROM OLD.must_change_password THEN
    RAISE EXCEPTION 'No autorizado para modificar campos privilegiados del perfil'
      USING ERRCODE = '42501';
  END IF;

  -- Solo puede limpiar el motivo de rechazo (al reenviar), no escribir uno
  IF NEW.banking_rejection_reason IS DISTINCT FROM OLD.banking_rejection_reason
     AND NEW.banking_rejection_reason IS NOT NULL THEN
    RAISE EXCEPTION 'No autorizado para modificar banking_rejection_reason'
      USING ERRCODE = '42501';
  END IF;

  -- Puede enviar sus datos bancarios a revision, no aprobarlos
  IF NEW.banking_status IS DISTINCT FROM OLD.banking_status
     AND NEW.banking_status::text <> 'pending_review' THEN
    RAISE EXCEPTION 'No autorizado para cambiar banking_status a %', NEW.banking_status
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;
