import { ORGANIC_SOURCE } from './vivi';
import type { SupabaseClient } from '@supabase/supabase-js';
import { sendKapsoText } from '@/lib/kapso';
import { alertAdmins } from '@/lib/alerts';
import { CLIENT_AUTOREPLY } from '@/lib/client-notices';
import { toMexicoE164, e164ToNational } from './normalize';
import { outreachSendEnabled } from './outreach';
import { ensureProviderLead } from './touchpoints-runner';

/**
 * Mensaje entrante al numero de Kapso que no es de un lead. Desde que los
 * avisos de reservas salen por aqui, pueden escribir:
 *  - proveedores sin lead → se les crea su lead y se reprocesa (Vivi contesta)
 *  - clientes → alerta al equipo + una respuesta automatica cada 24 h
 *  - desconocidos → lead organico (source whatsapp_inbound) y contesta Vivi
 */
export async function handleNonLeadInbound(
  supabase: SupabaseClient,
  msg: { from: string; text: string; contactName?: string | null },
  now = new Date()
): Promise<{ action: 'retry_as_lead' | 'client' | 'ignored' }> {
  const phone = toMexicoE164(msg.from);
  if (!phone) return { action: 'ignored' };

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role, full_name')
    .eq('phone', e164ToNational(phone))
    .limit(1)
    .maybeSingle();
  if (!profile) {
    // Escribio por su cuenta (no es lead ni tiene cuenta): lead organico para que Vivi conteste
    const lead = await ensureOrganicLead(supabase, phone, msg.contactName);
    return { action: lead ? 'retry_as_lead' : 'ignored' };
  }

  if (profile.role === 'provider') {
    const lead = await ensureProviderLead(supabase, profile.id);
    return { action: lead ? 'retry_as_lead' : 'ignored' };
  }
  if (profile.role !== 'client') return { action: 'ignored' };

  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const { count } = await supabase
    .from('whatsapp_events').select('id', { count: 'exact', head: true })
    .eq('phone', phone).eq('template_name', 'client_autoreply').gte('created_at', dayAgo);

  if (!count) {
    await alertAdmins(`Un cliente escribió por WhatsApp: ${profile.full_name || phone}`, [
      `Mensaje: "${msg.text.slice(0, 300)}"`,
      `Teléfono: ${phone}`,
      'Contéstale desde Kapso (número de prospección). Solo se avisa una vez cada 24 h por cliente.',
    ]);
    if (outreachSendEnabled()) {
      const res = await sendKapsoText(phone, CLIENT_AUTOREPLY);
      await supabase.from('whatsapp_events').insert({
        event_type: 'admin_manual',
        profile_id: profile.id,
        phone,
        template_name: 'client_autoreply',
        variables: { mensaje: msg.text.slice(0, 500) },
        mirlo_message_id: res.messageId,
        status: res.ok ? 'sent' : 'failed',
        error_message: res.error,
      });
    }
  }
  return { action: 'client' };
}

/** Crea (o reusa) el lead de alguien que escribio por su cuenta al numero de Kapso */
export async function ensureOrganicLead(supabase: SupabaseClient, phone: string, contactName?: string | null): Promise<{ id: string } | null> {
  const { data: existing } = await supabase.from('provider_leads').select('id').eq('phone_e164', phone).maybeSingle();
  if (existing) return existing;
  const name = (contactName || '').replace(/\s+/g, ' ').trim().slice(0, 120) || `Contacto WhatsApp ${phone.slice(-4)}`;
  const { data, error } = await supabase.from('provider_leads').insert({
    business_name: name,
    phone_e164: phone,
    source: ORGANIC_SOURCE,
    status: 'replied',
    notes: 'Escribio por su cuenta al WhatsApp de Vivelo.',
  }).select('id').single();
  if (error) {
    // Carrera con otro webhook: ya existe
    const { data: again } = await supabase.from('provider_leads').select('id').eq('phone_e164', phone).maybeSingle();
    return again ?? null;
  }
  return data;
}
