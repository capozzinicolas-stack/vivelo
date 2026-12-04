import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { toMexicoE164, e164ToNational } from '@/lib/prospecting/normalize';

/**
 * Inbox de WhatsApp del numero de Kapso dentro del admin.
 * Todo mensaje que entra (webhook) o sale (kapso.ts) se guarda en
 * wa_messages, agrupado por telefono en wa_conversations.
 * Las notas, etiquetas y asignaciones viven solo en Vivelo.
 */

export type WaDirection = 'inbound' | 'outbound';

export interface RecordWaMessage {
  phone: string;
  direction: WaDirection;
  kind?: 'text' | 'template' | 'media' | 'other';
  body?: string | null;
  templateName?: string | null;
  templateParams?: Record<string, string> | null;
  waMessageId?: string | null;
  status?: string;
  error?: string | null;
  /** contacto | vivi | admin | sistema | kapso */
  source?: string | null;
  sentBy?: string | null;
  contactName?: string | null;
  at?: Date;
}

export { WA_WINDOW_HOURS, windowOpen, messagePreview, renderTemplateText, templateParamNames } from './wa-inbox-utils';
import { messagePreview } from './wa-inbox-utils';

async function resolveContact(supabase: SupabaseClient, phone: string) {
  const [{ data: lead }, { data: profile }] = await Promise.all([
    supabase.from('provider_leads').select('id, business_name, profile_id')
      .eq('phone_e164', phone).order('updated_at', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('profiles').select('id, full_name').eq('phone', e164ToNational(phone)).limit(1).maybeSingle(),
  ]);
  return {
    lead_id: lead?.id ?? null,
    profile_id: lead?.profile_id ?? profile?.id ?? null,
    contact_name: lead?.business_name ?? profile?.full_name ?? null,
  };
}

/** Conversacion del telefono (la crea si no existe). null si el telefono no es valido. */
export async function ensureConversation(supabase: SupabaseClient, rawPhone: string, contactName?: string | null) {
  const phone = toMexicoE164(rawPhone) || (rawPhone.startsWith('+') ? rawPhone : null);
  if (!phone) return null;
  const { data: existing } = await supabase.from('wa_conversations')
    .select('id, lead_id, profile_id, contact_name, unread_count').eq('phone_e164', phone).maybeSingle();
  if (existing) {
    if (!existing.lead_id || !existing.profile_id || !existing.contact_name) {
      const c = await resolveContact(supabase, phone);
      const fill: Record<string, unknown> = {};
      if (!existing.lead_id && c.lead_id) fill.lead_id = c.lead_id;
      if (!existing.profile_id && c.profile_id) fill.profile_id = c.profile_id;
      if (!existing.contact_name && (c.contact_name || contactName)) fill.contact_name = c.contact_name || contactName;
      if (Object.keys(fill).length) await supabase.from('wa_conversations').update(fill).eq('id', existing.id);
    }
    return { ...existing, phone };
  }
  const c = await resolveContact(supabase, phone);
  const { data: created } = await supabase.from('wa_conversations')
    .upsert({ phone_e164: phone, ...c, contact_name: c.contact_name || contactName || null }, { onConflict: 'phone_e164' })
    .select('id, lead_id, profile_id, contact_name, unread_count').single();
  return created ? { ...created, phone } : null;
}

/** Guarda un mensaje en el inbox. Nunca lanza. */
export async function recordWaMessage(m: RecordWaMessage, supabase: SupabaseClient = createAdminSupabaseClient()): Promise<void> {
  try {
    const conv = await ensureConversation(supabase, m.phone, m.contactName);
    if (!conv) return;
    const at = (m.at ?? new Date()).toISOString();
    const kind = m.kind ?? 'text';
    const { error } = await supabase.from('wa_messages').insert({
      conversation_id: conv.id,
      direction: m.direction,
      kind,
      body: m.body ?? null,
      template_name: m.templateName ?? null,
      template_params: m.templateParams ?? null,
      wa_message_id: m.waMessageId ?? null,
      status: m.status ?? (m.direction === 'inbound' ? 'received' : 'sent'),
      error: m.error ?? null,
      source: m.source ?? (m.direction === 'inbound' ? 'contacto' : 'sistema'),
      sent_by: m.sentBy ?? null,
      created_at: at,
    });
    if (error) {
      // Ya estaba (llego primero el aviso "sent" de Kapso): completar quien lo mando
      if (error.code === '23505' && m.direction === 'outbound' && m.source !== 'kapso' && m.waMessageId) {
        await supabase.from('wa_messages').update({
          kind, body: m.body ?? null, template_name: m.templateName ?? null, template_params: m.templateParams ?? null,
          source: m.source ?? 'sistema', sent_by: m.sentBy ?? null,
        }).eq('wa_message_id', m.waMessageId);
      } else if (error.code !== '23505') {
        console.error('[WaInbox] No se pudo guardar el mensaje:', error.message);
      }
      return;
    }
    const update: Record<string, unknown> = {
      last_message_at: at,
      last_message_preview: messagePreview({ kind, body: m.body, templateName: m.templateName }),
      last_direction: m.direction,
    };
    if (m.direction === 'inbound') {
      update.last_inbound_at = at;
      update.unread_count = (conv.unread_count ?? 0) + 1;
      update.status = 'open';
    }
    await supabase.from('wa_conversations').update(update).eq('id', conv.id);
  } catch (err) {
    console.error('[WaInbox] Error guardando mensaje:', err);
  }
}

/** Actualiza el estado (delivered/read/failed) de un mensaje saliente */
export async function updateWaMessageStatus(supabase: SupabaseClient, waMessageId: string, status: string, error: string | null) {
  const update: Record<string, unknown> = { status };
  if (error) update.error = error.slice(0, 500);
  await supabase.from('wa_messages').update(update).eq('wa_message_id', waMessageId).eq('direction', 'outbound');
}
