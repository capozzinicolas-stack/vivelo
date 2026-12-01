-- Migration 00125: Reactivar RLS en profiles y cerrar escalada de privilegios
--
-- Hallazgo (Supabase Security Advisor, 2026-12-01): RLS estaba DESACTIVADO en
-- public.profiles. Con los GRANTs por defecto, el rol `anon` (cuya llave va en
-- el bundle publico) podia leer, editar, borrar y truncar todos los perfiles:
-- telefonos, emails, RFC/CLABE y el campo `role` (cualquiera podia hacerse admin).
--
-- Causa probable: las politicas de admin consultan `profiles` dentro de una
-- politica de `profiles` (recursion infinita), y RLS se apago para "arreglarlo".
--
-- Arreglo:
--   1. Funcion SECURITY DEFINER `is_admin()` que evita la recursion.
--   2. Politicas de admin reescritas con `is_admin()`.
--   3. UPDATE propio con WITH CHECK.
--   4. Trigger que impide a un usuario no-admin cambiar columnas privilegiadas
--      (role, verified, admin_level, early_adopter_ends_at, must_change_password)
--      y solo le deja mover banking_status a 'pending_review'.
--   5. Reactivar RLS.
--   6. Vista profiles_public pasa a security_invoker (no usada en codigo; exponia
--      email y telefono a anon).
--   7. category_field_definitions: la politica ALL USING(true) dejaba a cualquiera
--      editar/borrar los campos del catalogo; se restringe a admins.
--
-- Los accesos server-side con service-role no cambian (bypass RLS).
-- Pendiente (no en esta migracion): la politica "Authenticated users can view
-- profiles" sigue dejando que cualquier usuario logueado lea todas las columnas,
-- incluidas RFC/CLABE. Cerrarla requiere quitar los select('*') del cliente.

-- 1. Helper sin recursion
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin'
  );
$$;

REVOKE ALL ON FUNCTION public.is_admin() FROM public;
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated, service_role;

-- 2. Politicas de admin sin recursion
DROP POLICY IF EXISTS "Admins can read all profiles" ON public.profiles;
DROP POLICY IF EXISTS "Admins can update all profiles" ON public.profiles;

CREATE POLICY "Admins can read all profiles"
  ON public.profiles FOR SELECT
  USING (public.is_admin());

CREATE POLICY "Admins can update all profiles"
  ON public.profiles FOR UPDATE
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 3. UPDATE propio con WITH CHECK (no puede reasignar la fila a otro id)
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile"
  ON public.profiles FOR UPDATE
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- 4. Columnas privilegiadas: solo admin o service-role
CREATE OR REPLACE FUNCTION public.fn_protect_profile_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- service-role, conexiones directas (migraciones/SQL editor) y admins: sin restriccion
  IF auth.role() = 'service_role' OR auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role
     OR NEW.verified IS DISTINCT FROM OLD.verified
     OR NEW.admin_level IS DISTINCT FROM OLD.admin_level
     OR NEW.early_adopter_ends_at IS DISTINCT FROM OLD.early_adopter_ends_at
     OR NEW.must_change_password IS DISTINCT FROM OLD.must_change_password
     OR NEW.banking_rejection_reason IS DISTINCT FROM OLD.banking_rejection_reason THEN
    RAISE EXCEPTION 'No autorizado para modificar campos privilegiados del perfil'
      USING ERRCODE = '42501';
  END IF;

  -- El proveedor puede enviar sus datos bancarios a revision, no aprobarlos
  IF NEW.banking_status IS DISTINCT FROM OLD.banking_status
     AND NEW.banking_status::text <> 'pending_review' THEN
    RAISE EXCEPTION 'No autorizado para cambiar banking_status a %', NEW.banking_status
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profile_privileged_columns ON public.profiles;
CREATE TRIGGER trg_protect_profile_privileged_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.fn_protect_profile_privileged_columns();

-- Nadie fuera del trigger de signup (SECURITY DEFINER) inserta perfiles, y nadie
-- desde el cliente debe borrar o truncar la tabla.
REVOKE INSERT, DELETE, TRUNCATE ON public.profiles FROM anon, authenticated;

-- 5. Reactivar RLS
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- 6. Vista publica: respetar RLS del usuario que consulta
ALTER VIEW public.profiles_public SET (security_invoker = on);

-- 7. category_field_definitions: escritura solo admins (lectura publica se mantiene)
DROP POLICY IF EXISTS "admin_manage" ON public.category_field_definitions;
CREATE POLICY "admin_manage"
  ON public.category_field_definitions FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());
