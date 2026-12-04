import { describe, it, expect } from 'vitest';
import {
  recoveryDue, recoveryText, recoveryTemplate, publishReason, recoveryFamilyOf,
  type RecoveryLead, type RecoveryContext,
} from '@/lib/prospecting/recovery';
import { buildRecoveryContext } from '@/lib/prospecting/recovery-runner';

const NOW = new Date('2026-12-05T17:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();

const lead = (o: Partial<RecoveryLead> = {}): RecoveryLead => ({
  status: 'replied',
  business_name: 'Taquizas Don Chema',
  subcategory: 'TAQUIZA',
  outreach_step: 1,
  opt_out_at: null,
  vivi_paused_at: null,
  last_inbound_at: hoursAgo(10),
  last_contacted_at: hoursAgo(30),
  claim_token: 'tok',
  claim_opened_at: hoursAgo(9),
  claimed_at: null,
  profile_id: null,
  ...o,
});

const ctx = (o: Partial<RecoveryContext> = {}): RecoveryContext => ({
  touches: [],
  lastOutboundAt: hoursAgo(9.5),
  linkSentAt: hoursAgo(9.5),
  service: null,
  hasActiveService: false,
  ...o,
});

describe('recoveryDue — reclamar perfil', () => {
  it('abrio el link, no reclamo, ventana abierta → texto libre', () => {
    expect(recoveryDue(lead(), ctx(), NOW)).toEqual({ family: 'claim', touch: 1, mode: 'text', opened: true });
  });
  it('fuera de la ventana de 24 h → plantilla', () => {
    const d = recoveryDue(lead({ last_inbound_at: hoursAgo(30), claim_opened_at: hoursAgo(29) }), ctx({ lastOutboundAt: hoursAgo(29), linkSentAt: hoursAgo(29) }), NOW);
    expect(d?.mode).toBe('template');
  });
  it('respondio y nunca abrio el link → reenvio', () => {
    expect(recoveryDue(lead({ claim_opened_at: null }), ctx(), NOW)).toMatchObject({ family: 'claim', opened: false });
  });
  it('no encima un recordatorio sobre una conversacion reciente', () => {
    expect(recoveryDue(lead({ last_inbound_at: hoursAgo(1) }), ctx(), NOW)).toBeNull();
    expect(recoveryDue(lead(), ctx({ lastOutboundAt: hoursAgo(1) }), NOW)).toBeNull();
  });
  it('respeta BAJA, "ahora no", descartados y Vivi en pausa', () => {
    expect(recoveryDue(lead({ opt_out_at: hoursAgo(5) }), ctx(), NOW)).toBeNull();
    expect(recoveryDue(lead({ status: 'lost' }), ctx(), NOW)).toBeNull();
    expect(recoveryDue(lead({ status: 'discarded' }), ctx(), NOW)).toBeNull();
    expect(recoveryDue(lead({ vivi_paused_at: hoursAgo(5) }), ctx(), NOW)).toBeNull();
  });
  it('segundo recordatorio solo 3 dias despues del primero, y maximo 2', () => {
    const one = ctx({ touches: [{ family: 'claim', at: hoursAgo(48) }], lastOutboundAt: hoursAgo(48) });
    expect(recoveryDue(lead({ last_inbound_at: hoursAgo(60) }), one, NOW)).toBeNull();
    const old = ctx({ touches: [{ family: 'claim', at: hoursAgo(80) }], lastOutboundAt: hoursAgo(80) });
    expect(recoveryDue(lead({ last_inbound_at: hoursAgo(90) }), old, NOW)).toMatchObject({ touch: 2 });
    const two = ctx({ touches: [{ family: 'claim', at: hoursAgo(200) }, { family: 'claim', at: hoursAgo(100) }], lastOutboundAt: hoursAgo(100) });
    expect(recoveryDue(lead({ last_inbound_at: hoursAgo(210) }), two, NOW)).toBeNull();
  });
  it('sin respuesta y con la cadencia corriendo no interviene', () => {
    expect(recoveryDue(lead({ last_inbound_at: null, outreach_step: 1 }), ctx(), NOW)).toBeNull();
  });
  it('sin link enviado ni abierto no hay nada que recordar', () => {
    expect(recoveryDue(lead({ claim_opened_at: null }), ctx({ linkSentAt: null }), NOW)).toBeNull();
  });
});

describe('recoveryDue — completar perfil', () => {
  const claimed = (o: Partial<RecoveryLead> = {}) => lead({ status: 'registered', claimed_at: hoursAgo(26), profile_id: 'p1', ...o });
  it('reclamo hace mas de un dia y su servicio no tiene fotos', () => {
    expect(recoveryDue(claimed(), ctx({ service: { status: 'pending_review', hasImages: false } }), NOW))
      .toMatchObject({ family: 'publish', touch: 1, reason: 'photos' });
  });
  it('fuera de la ventana espera un dia despues de reclamar', () => {
    expect(recoveryDue(claimed({ claimed_at: hoursAgo(5), last_inbound_at: hoursAgo(30) }), ctx({ service: { status: 'pending_review', hasImages: false } }), NOW)).toBeNull();
  });
  it('si ya tiene fotos y esta en revision, le toca al equipo, no al proveedor', () => {
    expect(recoveryDue(claimed(), ctx({ service: { status: 'pending_review', hasImages: true } }), NOW)).toBeNull();
  });
  it('si ya tiene un servicio activo no se le escribe', () => {
    expect(recoveryDue(claimed(), ctx({ service: { status: 'needs_revision', hasImages: true }, hasActiveService: true }), NOW)).toBeNull();
  });
  it('ajustes pedidos por el equipo', () => {
    expect(publishReason({ status: 'needs_revision', hasImages: true })).toBe('revision');
  });
});

describe('mensajes', () => {
  const links = { claimUrl: 'https://solovivelo.com/reclama/abc', panelUrl: 'https://solovivelo.com/dashboard/proveedor/servicios' };
  it('texto libre amigable, con el link y una salida facil', () => {
    const first = recoveryText(lead(), { family: 'claim', touch: 1, mode: 'text', opened: true }, links);
    expect(first).toContain('Taquizas Don Chema');
    expect(first).toContain(links.claimUrl);
    const second = recoveryText(lead(), { family: 'claim', touch: 2, mode: 'text' }, links);
    expect(second).toMatch(/más adelante, también está perfecto/);
  });
  it('completar perfil manda al panel', () => {
    const t = recoveryText(lead(), { family: 'publish', touch: 1, mode: 'text', reason: 'photos' }, links);
    expect(t).toContain(links.panelUrl);
    expect(t).not.toContain('/reclama/');
  });
  it('plantilla con nombre y negocio', () => {
    expect(recoveryTemplate(lead(), { family: 'claim', touch: 1, mode: 'template' })).toEqual({
      name: 'vivelo_perfil_pendiente', language: 'es_MX',
      params: [{ name: 'nombre', value: 'equipo' }, { name: 'negocio', value: 'Taquizas Don Chema' }],
    });
  });
});

describe('buildRecoveryContext', () => {
  it('cuenta recordatorios entregados, detecta el link y la ultima salida', () => {
    const c = buildRecoveryContext([
      { lead_id: 'l', template_name: 'vivi', body: 'Aqui esta https://solovivelo.com/reclama/abc', status: 'read', created_at: hoursAgo(50) },
      { lead_id: 'l', template_name: 'recovery_claim', body: 'hola', status: 'delivered', created_at: hoursAgo(20) },
      { lead_id: 'l', template_name: 'vivelo_perfil_pendiente', body: 'x', status: 'failed', created_at: hoursAgo(5) },
    ], null, false);
    expect(c.touches).toEqual([{ family: 'claim', at: hoursAgo(20) }]);
    expect(c.linkSentAt).toBe(hoursAgo(50));
    expect(c.lastOutboundAt).toBe(hoursAgo(20));
    expect(recoveryFamilyOf('vivelo_servicio_incompleto')).toBe('publish');
  });
});
