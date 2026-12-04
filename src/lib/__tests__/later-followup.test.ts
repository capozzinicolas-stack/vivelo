import { describe, it, expect } from 'vitest';
import { recoveryDue, recoveryText, type RecoveryLead } from '@/lib/prospecting/recovery';
import { buildRecoveryContext, lastLaterReply, lastBusyReply } from '@/lib/prospecting/recovery-runner';
import { classifyReply, laterUntil } from '@/lib/prospecting/outreach';

const AT = new Date('2026-12-04T21:30:00Z');
const days = (d: Date) => Math.round((d.getTime() - AT.getTime()) / 86_400_000);

describe('laterUntil', () => {
  it.each([
    ['Pero en un par se semanas vemos', 14],
    ['En dos semanas me escribes', 14],
    ['Esta muy bien, solo que prefiero esperar por ahora ya que es temporada de mucho trabajo', 14],
    ['Mejor la próxima semana', 7],
    ['El mes que entra lo vemos', 30],
  ])('%s → +%i días', (t, n) => expect(days(laterUntil(t, AT)!)).toBe(n));
  it('enero y "pasando las fiestas" → 12 de enero', () => {
    expect(laterUntil('Escríbanme en enero', AT)!.toISOString()).toBe('2027-01-12T17:00:00.000Z');
    expect(laterUntil('Pasando las fiestas lo checamos', AT)!.toISOString()).toBe('2027-01-12T17:00:00.000Z');
  });
  it.each(['Ahora no', 'Sí me interesa', 'al rato lo checo', '¿Cuánto cobran?'])('sin fecha: %s', t => expect(laterUntil(t, AT)).toBeNull());
  it('clasificación', () => {
    expect(classifyReply('Pero en un par se semanas vemos')).toBe('later');
    expect(classifyReply('Escríbanme en enero')).toBe('later');
    expect(classifyReply('Ahora no')).toBe('not_now');
    expect(classifyReply('Ya no me interesa, en enero tampoco')).toBe('opt_out');
  });
});

const inbound = [
  { body: 'Esta muy bien, solo que prefiero esperar por ahora', created_at: '2026-12-04T21:30:00Z' },
  { body: 'Pero en un par se semanas vemos', created_at: '2026-12-04T21:30:30Z' },
  { body: 'Reacted with 🙏 to message wamid.x', created_at: '2026-12-04T21:31:00Z' },
];

describe('lastLaterReply', () => {
  it('toma el último mensaje real y no lo confunde con ocupado', () => {
    expect(lastLaterReply(inbound)?.until.slice(0, 10)).toBe('2026-12-18');
    expect(lastBusyReply(inbound)).toBeNull();
  });
  it('si después mostró interés, se cancela', () => {
    expect(lastLaterReply([...inbound, { body: 'Bueno, ¿cómo me registro?', created_at: '2026-12-05T10:00:00Z' }])).toBeNull();
  });
});

const lead = (o: Partial<RecoveryLead> = {}): RecoveryLead => ({
  status: 'replied', business_name: 'Dulces Ana', subcategory: null, outreach_step: 1,
  opt_out_at: null, vivi_paused_at: null, last_inbound_at: '2026-12-04T21:31:00Z', last_contacted_at: '2026-12-04T17:00:00Z',
  claim_token: 'tok', claim_opened_at: '2026-12-04T21:20:00Z', claimed_at: null, profile_id: null, ...o,
});
const vivi = { lead_id: 'l', template_name: 'vivi', body: 'link /reclama/tok', status: 'read', created_at: '2026-12-04T21:31:00Z' };
const ctx = (extra: typeof vivi[] = []) =>
  buildRecoveryContext([vivi, ...extra], null, false, inbound.map(e => e.body), null, lastLaterReply(inbound));

describe('seguimiento en la fecha pedida', () => {
  it('antes de la fecha no se le escribe (ni el recordatorio normal)', () => {
    expect(recoveryDue(lead(), ctx(), new Date('2026-12-05T17:00:00Z'))).toBeNull();
    expect(recoveryDue(lead(), ctx(), new Date('2026-12-15T17:00:00Z'))).toBeNull();
  });
  it('llegada la fecha: un mensaje (plantilla, la ventana ya cerró)', () => {
    const d = recoveryDue(lead(), ctx(), new Date('2026-12-19T17:00:00Z'));
    expect(d).toMatchObject({ family: 'claim', mode: 'template', callback: true });
  });
  it('si contesta y la ventana está abierta, el texto dice que quedamos', () => {
    const d = { family: 'claim' as const, touch: 1, mode: 'text' as const, callback: true };
    expect(recoveryText(lead(), d, { claimUrl: 'https://x/reclama/tok', panelUrl: 'p' })).toContain('Quedamos en escribirte');
  });
  it('ya enviado: sigue el flujo normal (segundo recordatorio a los 3 días)', () => {
    const sent = { ...vivi, template_name: 'vivelo_perfil_pendiente', body: 'tpl', created_at: '2026-12-19T17:00:00Z' };
    expect(recoveryDue(lead(), ctx([sent]), new Date('2026-12-20T17:00:00Z'))).toBeNull();
    expect(recoveryDue(lead(), ctx([sent]), new Date('2026-12-22T17:01:00Z'))?.callback).toBeUndefined();
  });
});
