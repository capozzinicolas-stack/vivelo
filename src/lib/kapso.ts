import { createHmac, timingSafeEqual } from 'crypto';
import type { TemplateMessage } from '@/lib/prospecting/outreach';
import { recordWaMessage } from '@/lib/wa-inbox';

/**
 * Cliente minimo de Kapso (proxy de la API de WhatsApp Cloud de Meta).
 * Envia desde el numero de prospeccion (KAPSO_PHONE_NUMBER_ID).
 * Sin KAPSO_API_KEY → modo mock: se logea y no se envia nada.
 */

const BASE = 'https://api.kapso.ai/meta/whatsapp/v24.0';

/** Quien manda el mensaje, para el inbox del admin */
export interface SendMeta {
  /** vivi | admin | sistema (por defecto) */
  source?: string;
  sentBy?: string | null;
}

export interface KapsoSendResult {
  ok: boolean;
  messageId: string | null;
  error: string | null;
  mock: boolean;
}

function config() {
  const apiKey = process.env.KAPSO_API_KEY?.trim();
  const phoneNumberId = process.env.KAPSO_PHONE_NUMBER_ID?.trim();
  return { apiKey, phoneNumberId, mock: !apiKey || !phoneNumberId };
}

/** +525512345678 → 525512345678 (formato de WhatsApp) */
function toWa(e164: string): string {
  return e164.replace(/\D/g, '');
}

async function post(body: Record<string, unknown>): Promise<KapsoSendResult> {
  const { apiKey, phoneNumberId, mock } = config();
  if (mock) {
    console.log('[Kapso] mock — no se envia:', JSON.stringify(body));
    return { ok: true, messageId: null, error: null, mock: true };
  }
  try {
    const res = await fetch(`${BASE}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { 'X-API-Key': apiKey!, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', ...body }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = json?.error?.message || json?.error || `HTTP ${res.status}`;
      return { ok: false, messageId: null, error: String(msg).slice(0, 500), mock: false };
    }
    return { ok: true, messageId: json?.messages?.[0]?.id ?? null, error: null, mock: false };
  } catch (err) {
    return { ok: false, messageId: null, error: (err as Error).message, mock: false };
  }
}

/** Guarda el envio en el inbox (no en modo mock) */
async function record(toE164: string, res: KapsoSendResult, msg: { kind: 'text' | 'template'; body: string; tpl?: TemplateMessage }, meta?: SendMeta) {
  if (res.mock) return;
  await recordWaMessage({
    phone: toE164,
    direction: 'outbound',
    kind: msg.kind,
    body: msg.body,
    templateName: msg.tpl?.name ?? null,
    templateParams: msg.tpl ? Object.fromEntries(msg.tpl.params.map(p => [p.name, p.value])) : null,
    waMessageId: res.messageId,
    status: res.ok ? 'sent' : 'failed',
    error: res.error,
    source: meta?.source ?? 'sistema',
    sentBy: meta?.sentBy ?? null,
  });
}

export async function sendKapsoTemplate(toE164: string, tpl: TemplateMessage, meta?: SendMeta): Promise<KapsoSendResult> {
  const res = await sendTemplateRaw(toE164, tpl);
  await record(toE164, res, { kind: 'template', body: `${tpl.name} ${tpl.params.map(p => `${p.name}=${p.value}`).join(' ')}`.trim(), tpl }, meta);
  return res;
}

function sendTemplateRaw(toE164: string, tpl: TemplateMessage): Promise<KapsoSendResult> {
  return post({
    to: toWa(toE164),
    type: 'template',
    template: {
      name: tpl.name,
      language: { code: tpl.language },
      components: tpl.params.length
        ? [{ type: 'body', parameters: tpl.params.map(p => ({ type: 'text', parameter_name: p.name, text: p.value })) }]
        : [],
    },
  });
}

/** Texto libre: solo funciona con la ventana de 24 h abierta (el lead escribio) */
export async function sendKapsoText(toE164: string, text: string, meta?: SendMeta): Promise<KapsoSendResult> {
  const res = await post({ to: toWa(toE164), type: 'text', text: { body: text, preview_url: true } });
  await record(toE164, res, { kind: 'text', body: text }, meta);
  return res;
}

/** Verifica X-Webhook-Signature: HMAC-SHA256 hex del body crudo */
export function verifyKapsoSignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature) return false;
  const expected = createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature.trim().replace(/^sha256=/, ''), 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
