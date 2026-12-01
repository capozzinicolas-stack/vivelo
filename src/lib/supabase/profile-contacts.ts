import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * email y phone de `profiles` no se pueden leer con select desde el navegador
 * (migracion 00127). La RPC `get_profile_contacts` los devuelve solo para
 * perfiles con relacion: el propio, admin (todos), contraparte de una reserva
 * y proveedores referidos por el usuario. Para el resto quedan vacios.
 */
export type ProfileContact = { email: string; phone: string | null };

export async function fetchProfileContacts(
  supabase: SupabaseClient,
  ids: (string | null | undefined)[]
): Promise<Map<string, ProfileContact>> {
  const unique = Array.from(new Set(ids.filter((id): id is string => !!id)));
  const map = new Map<string, ProfileContact>();
  if (unique.length === 0) return map;

  const { data, error } = await supabase.rpc('get_profile_contacts', { p_ids: unique });
  if (error) {
    console.warn('[Contacts] get_profile_contacts fallo:', error.message);
    return map;
  }
  for (const row of (data || []) as { id: string; email: string | null; phone: string | null }[]) {
    map.set(row.id, { email: row.email || '', phone: row.phone });
  }
  return map;
}

type WithId = { id: string; email?: string | null; phone?: string | null };

function merge<T extends WithId>(p: T, contacts: Map<string, ProfileContact>): T {
  const c = contacts.get(p.id);
  return { ...p, email: c?.email ?? '', phone: c?.phone ?? null };
}

/** Agrega email/phone a una lista de perfiles. */
export async function withProfileContacts<T extends WithId>(
  supabase: SupabaseClient,
  profiles: T[]
): Promise<T[]> {
  const contacts = await fetchProfileContacts(supabase, profiles.map(p => p.id));
  return profiles.map(p => merge(p, contacts));
}

type WithParties = { client?: WithId | null; provider?: WithId | null };

/** Agrega email/phone al client/provider anidado de cada reserva. */
export async function withBookingContacts<T extends WithParties>(
  supabase: SupabaseClient,
  bookings: T[]
): Promise<T[]> {
  const ids = bookings.flatMap(b => [b.client?.id, b.provider?.id]);
  const contacts = await fetchProfileContacts(supabase, ids);
  return bookings.map(b => ({
    ...b,
    ...(b.client ? { client: merge(b.client, contacts) } : {}),
    ...(b.provider ? { provider: merge(b.provider, contacts) } : {}),
  }));
}
