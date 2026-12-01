/**
 * Columnas de `profiles` que se pueden leer con el cliente del navegador o
 * exponer en paginas. Los datos bancarios (rfc, clabe, bank_document_url,
 * banking_rejection_reason) NO estan aqui: la DB revoca su SELECT a
 * anon/authenticated (migracion 00126). El propio usuario los lee via RPC
 * `get_my_banking()`; admin y servidor via service-role.
 *
 * Tampoco email ni phone (migracion 00127): se piden via RPC
 * `get_profile_contacts` (ver profile-contacts.ts), que solo los devuelve para
 * el propio perfil, admin, contrapartes de reservas y referidos.
 *
 * Nunca usar select('*') ni profiles(*) desde el cliente: falla por permisos.
 */
export const PROFILE_SAFE_COLUMNS =
  'id, full_name, avatar_url, role, company_name, bio, verified, ' +
  'created_at, updated_at, apply_buffers_to_all, global_buffer_before_minutes, ' +
  'global_buffer_after_minutes, max_concurrent_services, default_cancellation_policy_id, ' +
  'commission_rate, banking_status, must_change_password, slug, early_adopter_ends_at, admin_level';

/**
 * Subconjunto para paginas publicas (SSR): lo que se serializa al HTML.
 * Sin contacto (email/phone), comision ni campos internos.
 */
export const PROFILE_PUBLIC_COLUMNS =
  'id, full_name, avatar_url, role, company_name, bio, verified, slug, created_at, ' +
  'max_concurrent_services, apply_buffers_to_all, global_buffer_before_minutes, ' +
  'global_buffer_after_minutes, default_cancellation_policy_id';
