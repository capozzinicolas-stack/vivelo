import { NextResponse, after } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { verifyKapsoSignature } from '@/lib/kapso';
import { handleInboundMessage, handleStatusEvent, respondWithVivi } from '@/lib/prospecting/outreach-runner';
import { handleNonLeadInbound } from '@/lib/prospecting/inbound-other';
import { recordWaMessage, updateWaMessageStatus } from '@/lib/wa-inbox';

/**
 * POST /api/kapso/webhook — eventos de WhatsApp del numero de prospeccion.
 * Firma: X-Webhook-Signature = HMAC-SHA256(body crudo, KAPSO_WEBHOOK_SECRET).
 * Idempotencia: X-Idempotency-Key en kapso_webhook_events.
 * Vivi contesta despues de responder 200 a Kapso (after()).
 */

export const maxDuration = 60;

interface KapsoMessage {
  id?: string;
  from?: string;
  to?: string;
  type?: string;
  text?: { body?: string };
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
  button?: { text?: string };
  kapso?: { direction?: string; content?: string; statuses?: { status?: string; errors?: { code?: number; title?: string; message?: string }[] }[] };
}
interface KapsoPayload {
  message?: KapsoMessage;
  conversation?: { phone_number?: string; contact_name?: string; kapso?: { contact_name?: string } };
}

const MEDIA_LABELS: Record<string, string> = {
  image: '📷 Imagen', sticker: '🙂 Sticker', audio: '🎤 Audio', video: '🎬 Video',
  document: '📎 Documento', location: '📍 Ubicación', contacts: '👤 Contacto', reaction: 'Reacción',
};

function messageText(m: KapsoMessage): string {
  return (
    m.text?.body ||
    m.interactive?.button_reply?.title ||
    m.interactive?.list_reply?.title ||
    m.button?.text ||
    m.kapso?.content ||
    ''
  ).trim();
}

export async function POST(request: Request) {
  const secret = process.env.KAPSO_WEBHOOK_SECRET?.trim();
  if (!secret) {
    console.error('[KapsoWebhook] KAPSO_WEBHOOK_SECRET no configurado');
    return NextResponse.json({ error: 'No configurado' }, { status: 503 });
  }

  const raw = await request.text();
  if (!verifyKapsoSignature(raw, request.headers.get('x-webhook-signature'), secret)) {
    return NextResponse.json({ error: 'Firma invalida' }, { status: 401 });
  }

  let body: KapsoPayload & { batch?: boolean; data?: KapsoPayload[]; type?: string; event?: string };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'JSON invalido' }, { status: 400 });
  }

  const eventType = request.headers.get('x-webhook-event') || body.type || body.event || '';
  const supabase = createAdminSupabaseClient();

  const idemKey = request.headers.get('x-idempotency-key');
  if (idemKey) {
    const { error } = await supabase.from('kapso_webhook_events').insert({ idempotency_key: idemKey, event_type: eventType });
    if (error?.code === '23505') return NextResponse.json({ duplicate: true });
  }

  const payloads: KapsoPayload[] = body.batch && Array.isArray(body.data) ? body.data : [body];

  try {
    for (const p of payloads) {
      const m = p.message;
      if (!m) continue;

      if (eventType === 'whatsapp.message.received' || eventType === 'whatsapp.message.sent') {
        const from = m.from || p.conversation?.phone_number || '';
        const text = messageText(m);
        const isMedia = !!m.type && m.type !== 'text' && m.type !== 'button' && m.type !== 'interactive';
        // Mensaje mandado desde la app de Kapso (no desde Vivelo): solo se guarda en el inbox
        if (m.kapso?.direction === 'outbound' || eventType === 'whatsapp.message.sent') {
          const to = m.to || p.conversation?.phone_number || '';
          if (to) {
            await recordWaMessage({
              phone: to, direction: 'outbound', kind: isMedia ? 'media' : 'text',
              body: text || MEDIA_LABELS[m.type || ''] || null, waMessageId: m.id ?? null, source: 'kapso',
            }, supabase);
          }
          continue;
        }
        if (from) {
          await recordWaMessage({
            phone: from, direction: 'inbound', kind: isMedia ? 'media' : 'text',
            body: isMedia ? [MEDIA_LABELS[m.type || ''] || `[${m.type}]`, text].filter(Boolean).join(' · ') : text,
            waMessageId: m.id ?? null,
            contactName: p.conversation?.kapso?.contact_name || p.conversation?.contact_name || null,
          }, supabase);
        }
        if (!from || !text) continue;
        let r = await handleInboundMessage(supabase, { from, text, waMessageId: m.id ?? null });
        if (!r.matched) {
          // No es lead: puede ser un proveedor sin lead o un cliente (reciben avisos por este numero)
          const other = await handleNonLeadInbound(supabase, { from, text, contactName: p.conversation?.kapso?.contact_name || p.conversation?.contact_name || null });
          console.log('[KapsoWebhook] inbound sin lead', other.action);
          if (other.action === 'retry_as_lead') r = await handleInboundMessage(supabase, { from, text, waMessageId: m.id ?? null });
        }
        console.log('[KapsoWebhook] inbound', JSON.stringify(r));
        if (r.matched && r.viviShouldReply) {
          const leadId = r.leadId;
          after(async () => {
            try {
              const v = await respondWithVivi(createAdminSupabaseClient(), leadId, m.id ?? null);
              console.log('[Vivi]', leadId, JSON.stringify(v));
            } catch (err) {
              console.error('[Vivi] Error contestando', leadId, err);
            }
          });
        }
      } else if (eventType.startsWith('whatsapp.message.') && m.id) {
        const status = eventType.replace('whatsapp.message.', '');
        if (!['delivered', 'read', 'failed'].includes(status)) continue;
        const err = m.kapso?.statuses?.flatMap(s => s.errors || [])[0];
        const errText = err ? `${err.code ?? ''} ${err.title ?? ''} ${err.message ?? ''}`.trim() : null;
        await handleStatusEvent(supabase, m.id, status, errText);
        await updateWaMessageStatus(supabase, m.id, status, errText);
      }
    }
  } catch (err) {
    console.error('[KapsoWebhook] Error procesando:', err);
    // Liberar la llave para que Kapso reintente
    if (idemKey) await supabase.from('kapso_webhook_events').delete().eq('idempotency_key', idemKey);
    return NextResponse.json({ error: 'Error procesando' }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
