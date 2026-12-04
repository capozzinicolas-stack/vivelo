import { describe, it, expect } from 'vitest';
import { recoveryDue, recoveryText, type RecoveryLead } from '@/lib/prospecting/recovery';
import { buildRecoveryContext, lastBusyReply } from '@/lib/prospecting/recovery-runner';
import { classifyReply, isBusyReply } from '@/lib/prospecting/outreach';

const NOW = new Date('2026-12-05T15:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();

describe('isBusyReply', () => {
  it.each([
    'Hola lo checo xfa ahorita estoy en un evento me agarras ocupada perdon',
    'Ando en un servicio, al rato te contesto',
    'Estamos en evento',
    'ahorita no puedo',
    'Lo reviso más tarde',
    'voy manejando',
  ])('ocupado: %s', t => {
    expect(isBusyReply(t)).toBe(true);
    expect(classifyReply(t)).toBe('busy');
  });
  it.each(['Ahora no', 'No, gracias', '¿Cuánto cobran?', 'Gracias por comunicarte, ¿en qué fecha es tu evento?', 'Si me interesa'])(
    'no es ocupado: %s', t => expect(isBusyReply(t)).toBe(false),
  );
  it('"Ahora no" sigue siendo no por ahora y la baja gana', () => {
    expect(classifyReply('Ahora no')).toBe('not_now');
    expect(classifyReply('Estoy ocupado, no me escriban')).toBe('opt_out');
  });
});

describe('lastBusyReply', () => {
  it('ignora reacciones y detecta el evento', () => {
    expect(lastBusyReply([
      { body: 'ahorita estoy en un evento', created_at: hoursAgo(18) },
      { body: 'Reacted with ❤️ to message wamid.x', created_at: hoursAgo(17.9) },
    ])).toEqual({ at: hoursAgo(18), event: true });
  });
  it('si despues escribio otra cosa ya no cuenta', () => {
    expect(lastBusyReply([
      { body: 'ahorita no puedo', created_at: hoursAgo(18) },
      { body: '¿Cuánto cobran?', created_at: hoursAgo(10) },
    ])).toBeNull();
  });
});

const lead = (o: Partial<RecoveryLead> = {}): RecoveryLead => ({
  status: 'replied', business_name: 'Dulces Ana', subcategory: null, outreach_step: 1,
  opt_out_at: null, vivi_paused_at: null, last_inbound_at: hoursAgo(18), last_contacted_at: hoursAgo(22),
  claim_token: 'tok', claim_opened_at: null, claimed_at: null, profile_id: null, ...o,
});
const out = (h: number, template_name = 'vivi', body = 'hola') => ({ lead_id: 'l', template_name, body, status: 'read', created_at: hoursAgo(h) });
const ctx = (busyH: number, events = [out(busyH - 0.01)], event = true) =>
  buildRecoveryContext(events, null, false, ['ahorita estoy en un evento'], { at: hoursAgo(busyH), event });

describe('seguimiento a ocupados', () => {
  it('a las 18 h: texto con el link, aunque nunca se lo mandamos', () => {
    const d = recoveryDue(lead(), ctx(18), NOW);
    expect(d).toMatchObject({ family: 'claim', mode: 'text', touch: 1, busy: { event: true } });
    const txt = recoveryText(lead(), d!, { claimUrl: 'https://solovivelo.com/reclama/tok', panelUrl: 'x' });
    expect(txt).toContain('¿Cómo te fue en el evento?');
    expect(txt).toContain('/reclama/tok');
  });
  it('sin mencionar evento cambia el saludo', () => {
    const d = recoveryDue(lead(), ctx(18, undefined, false), NOW)!;
    expect(recoveryText(lead(), d, { claimUrl: 'u', panelUrl: 'x' })).toMatch(/^¡Hola! Ya con más calma/);
  });
  it('a la hora: todavia no; y tampoco el recordatorio normal', () => {
    expect(recoveryDue(lead({ last_inbound_at: hoursAgo(1) }), ctx(1), NOW)).toBeNull();
  });
  it('a las 23 h todavia; a las 24 h ya no por esta via', () => {
    expect(recoveryDue(lead(), ctx(23), NOW)?.busy).toBeTruthy();
    expect(recoveryDue(lead({ last_inbound_at: hoursAgo(24) }), ctx(24), NOW)?.busy).toBeUndefined();
  });
  it('una sola vez', () => {
    const c = ctx(20, [out(19.99), out(2, 'recovery_claim')]);
    expect(recoveryDue(lead(), c, NOW)).toBeNull();
  });
  it('no si abrio el link, reclamo o pidio baja', () => {
    expect(recoveryDue(lead({ claim_opened_at: hoursAgo(5) }), ctx(18), NOW)?.busy).toBeUndefined();
    expect(recoveryDue(lead({ opt_out_at: hoursAgo(1), status: 'opted_out' }), ctx(18), NOW)).toBeNull();
    expect(recoveryDue(lead({ claimed_at: hoursAgo(2), profile_id: 'p' }), ctx(18), NOW)?.busy).toBeUndefined();
  });
});
