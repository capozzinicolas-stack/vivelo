import { describe, it, expect } from 'vitest';
import { isAutoReply, recoveryDue, recoveryText, type RecoveryLead, type RecoveryContext } from '@/lib/prospecting/recovery';
import { buildRecoveryContext } from '@/lib/prospecting/recovery-runner';
import { classifyReply, isPermanentSendError } from '@/lib/prospecting/outreach';
import { pickStaleRevisions } from '@/lib/prospecting/provider-followups';

const NOW = new Date('2026-12-04T17:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();
const daysAgo = (d: number) => hoursAgo(d * 24);

describe('isAutoReply', () => {
  it.each([
    'Gracias por comunicarte con Globos Matt. ¿Cómo podemos ayudarte?',
    'Hola! Nos puedes ayudar con la siguiente información Fecha: Tipo de evento: Numero de personas:',
    '🌟 ¡Bienvenid@ a Imagia Eventos & Gourmet! 🎉 📅 ¿Cuál es la fecha prevista para tu evento?',
    'Hola 😊 gracias por escribirnos Organizamos todo tipo de eventos',
    'Gracias por comunicarte con Perfect Day 👑✨ ¡Responderemos tu solicitud a la brevedad!',
  ])('bot: %s', t => expect(isAutoReply(t)).toBe(true));
  it.each(['Si quiero saber mas !', 'No , gracias', 'No', 'Gracias🙏🏻', '¿Cuánto cobran de comisión?'])('persona: %s', t => expect(isAutoReply(t)).toBe(false));
});

const lead = (o: Partial<RecoveryLead> = {}): RecoveryLead => ({
  status: 'replied', business_name: 'Glob-up', subcategory: null, outreach_step: 1,
  opt_out_at: null, vivi_paused_at: null, last_inbound_at: hoursAgo(18), last_contacted_at: hoursAgo(18),
  claim_token: 'tok', claim_opened_at: null, claimed_at: null, profile_id: null, ...o,
});
const out = (h: number, body = 'hola') => ({ lead_id: 'l', template_name: 'vivi', body, status: 'read', created_at: hoursAgo(h) });

describe('recordatorio a quien solo contesto su bot', () => {
  it('solo bot y nunca recibio link → primer link por texto', () => {
    const ctx = buildRecoveryContext([out(18)], null, false, ['Gracias por comunicarte con GLOB-UP. ¿Cómo podemos ayudarte?']);
    const d = recoveryDue(lead(), ctx, NOW);
    expect(d).toMatchObject({ family: 'claim', touch: 1, mode: 'text', firstLink: true });
    const text = recoveryText(lead(), d!, { claimUrl: 'https://solovivelo.com/reclama/tok', panelUrl: 'x' });
    expect(text).toContain('/reclama/tok');
    expect(text).not.toContain('otra vez');
  });
  it('si contesto una persona sin link, no se le manda', () => {
    const ctx = buildRecoveryContext([out(18)], null, false, ['Gracias por comunicarte', 'No , gracias']);
    expect(recoveryDue(lead(), ctx, NOW)).toBeNull();
  });
  it('sin respuestas no aplica (la cadencia se encarga)', () => {
    const ctx = buildRecoveryContext([out(18)], null, false, []);
    expect(recoveryDue(lead({ last_inbound_at: null }), ctx, NOW)).toBeNull();
  });
});

describe('recordatorio de publicar con ventana abierta', () => {
  const ctx: RecoveryContext = { touches: [], lastOutboundAt: hoursAgo(17), linkSentAt: hoursAgo(17), service: { status: 'needs_revision', hasImages: false }, hasActiveService: false };
  it('reclamo hace 17 h y la ventana sigue abierta → texto hoy', () => {
    const l = lead({ claimed_at: hoursAgo(17), profile_id: 'p', claim_opened_at: hoursAgo(17), last_inbound_at: hoursAgo(17) });
    expect(recoveryDue(l, ctx, NOW)).toMatchObject({ family: 'publish', mode: 'text' });
  });
  it('fuera de ventana sigue esperando 20 h', () => {
    const l = lead({ claimed_at: hoursAgo(10), profile_id: 'p', claim_opened_at: hoursAgo(10), last_inbound_at: hoursAgo(30) });
    expect(recoveryDue(l, { ...ctx, lastOutboundAt: hoursAgo(10) }, NOW)).toBeNull();
  });
});

describe('respuestas y errores', () => {
  it('"No , gracias" es baja', () => expect(classifyReply('No , gracias')).toBe('opt_out'));
  it('errores permanentes', () => {
    expect(isPermanentSendError('131026 Message undeliverable')).toBe(true);
    expect(isPermanentSendError("130472 User's number is part of an experiment")).toBe(true);
    expect(isPermanentSendError('131049 This message was not delivered')).toBe(false);
    expect(isPermanentSendError(null)).toBe(false);
  });
});

describe('pickStaleRevisions', () => {
  const svc = (id: string, provider_id: string, updated: number, status = 'needs_revision') => ({ id, provider_id, status, updated_at: daysAgo(updated) });
  it('uno por proveedor, el mas viejo, y respeta espera y maximo', () => {
    const picked = pickStaleRevisions([
      svc('a1', 'A', 30), svc('a2', 'A', 60), svc('b1', 'B', 1), svc('c1', 'C', 10), svc('d1', 'D', 10), svc('e1', 'E', 10, 'active'),
    ], new Map([['C', [daysAgo(3)]], ['D', [daysAgo(30), daysAgo(20), daysAgo(10)]]]), NOW);
    expect(picked.map(s => s.id)).toEqual(['a2']);
  });
});
