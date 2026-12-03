import { describe, it, expect, afterEach, vi } from 'vitest';
import { createHmac } from 'crypto';
import {
  buildTemplateMessage, dueStep, shouldMarkLost, afterSendUpdate, classifyReply, nextJanuary,
  servicePhrase, outreachDailyCap, type OutreachLead,
} from '@/lib/prospecting/outreach';
import { verifyKapsoSignature } from '@/lib/kapso';

const NOW = new Date('2026-12-03T17:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

const lead = (over: Partial<OutreachLead> = {}): OutreachLead => ({
  id: 'l1',
  business_name: 'Batari Eventos',
  subcategory: 'MESEROS',
  municipality: 'Coyoacán',
  rating: 4.8,
  phone_e164: '+525512345678',
  status: 'qualified',
  outreach_step: 0,
  outreach_approved_at: '2026-12-03T10:00:00Z',
  opt_out_at: null,
  last_inbound_at: null,
  last_contacted_at: null,
  next_action_at: '2026-12-03T10:00:00Z',
  ...over,
});

describe('buildTemplateMessage', () => {
  it('v1 solo tiene el mensaje del dia 0, con el giro', () => {
    const t = buildTemplateMessage(lead(), 1, 'v1');
    expect(t).toEqual({ name: 'prosp_out_vive_noname', language: 'es', params: [{ name: 'servicio', value: 'meseros para eventos' }] });
    expect(buildTemplateMessage(lead(), 2, 'v1')).toBeNull();
    expect(buildTemplateMessage(lead(), 3, 'v1')).toBeNull();
  });

  it('v2 usa las plantillas nuevas con "equipo" como saludo', () => {
    const t1 = buildTemplateMessage(lead(), 1, 'v2')!;
    expect(t1.name).toBe('vivelo_perfil_listo');
    expect(t1.language).toBe('es_MX');
    expect(t1.params).toEqual([
      { name: 'nombre', value: 'equipo' },
      { name: 'negocio', value: 'Batari Eventos' },
      { name: 'rating', value: '4.8' },
      { name: 'zona', value: 'Coyoacán' },
    ]);
    expect(buildTemplateMessage(lead(), 2, 'v2')!.name).toBe('vivelo_early_adopter');
    expect(buildTemplateMessage(lead(), 3, 'v2')!.name).toBe('vivelo_cierre');
  });

  it('v2 sin rating cae a la plantilla v1 en el dia 0', () => {
    expect(buildTemplateMessage(lead({ rating: null }), 1, 'v2')!.name).toBe('prosp_out_vive_noname');
  });

  it('giro desconocido usa frase generica', () => {
    expect(servicePhrase(null)).toBe('servicios para eventos');
  });
});

describe('dueStep', () => {
  it('lead aprobado y vencido → paso 1', () => {
    expect(dueStep(lead(), NOW)).toBe(1);
  });
  it('sin aprobar, con baja, con respuesta o sin telefono → nada', () => {
    expect(dueStep(lead({ outreach_approved_at: null }), NOW)).toBeNull();
    expect(dueStep(lead({ opt_out_at: NOW.toISOString() }), NOW)).toBeNull();
    expect(dueStep(lead({ last_inbound_at: NOW.toISOString() }), NOW)).toBeNull();
    expect(dueStep(lead({ phone_e164: null }), NOW)).toBeNull();
    expect(dueStep(lead({ status: 'registered' }), NOW)).toBeNull();
  });
  it('respeta next_action_at y el maximo de pasos', () => {
    expect(dueStep(lead({ next_action_at: new Date(NOW.getTime() + DAY).toISOString() }), NOW)).toBeNull();
    expect(dueStep(lead({ status: 'contacted', outreach_step: 1 }), NOW)).toBe(2);
    expect(dueStep(lead({ status: 'contacted', outreach_step: 3 }), NOW)).toBeNull();
  });
});

describe('afterSendUpdate', () => {
  it('programa el siguiente en 7 dias y nada despues del cierre', () => {
    const u1 = afterSendUpdate(1, 0, NOW);
    expect(u1).toMatchObject({ outreach_step: 1, status: 'contacted', touch_count: 1, last_channel: 'whatsapp' });
    expect(new Date(u1.next_action_at!).getTime() - NOW.getTime()).toBe(7 * DAY);
    expect(afterSendUpdate(3, 2, NOW).next_action_at).toBeNull();
  });
});

describe('shouldMarkLost', () => {
  it('cierre hace 7+ dias sin respuesta → perdido', () => {
    const base = lead({ status: 'contacted', outreach_step: 3 });
    expect(shouldMarkLost({ ...base, last_contacted_at: new Date(NOW.getTime() - 8 * DAY).toISOString() }, NOW)).toBe(true);
    expect(shouldMarkLost({ ...base, last_contacted_at: new Date(NOW.getTime() - 3 * DAY).toISOString() }, NOW)).toBe(false);
    expect(shouldMarkLost({ ...base, last_contacted_at: new Date(NOW.getTime() - 8 * DAY).toISOString(), last_inbound_at: NOW.toISOString() }, NOW)).toBe(false);
  });
});

describe('classifyReply', () => {
  it.each([
    ['BAJA', 'opt_out'], ['baja.', 'opt_out'], ['STOP', 'opt_out'], ['Ya no me interesa', 'opt_out'],
    ['Por favor no me escriban', 'opt_out'], ['Escríbanme en enero', 'later'], ['Ahora no', 'not_now'],
    ['¿Cuánto cuesta?', 'interested'], ['Si quiero saber mas !', 'interested'], ['Hola, me interesa', 'interested'],
    ['Bajamos precio en enero?', 'interested'],
  ])('%s → %s', (text, intent) => {
    expect(classifyReply(text)).toBe(intent);
  });
});

describe('nextJanuary', () => {
  it('en diciembre apunta al 12 de enero del año siguiente', () => {
    expect(nextJanuary(NOW).toISOString()).toBe('2027-01-12T17:00:00.000Z');
    expect(nextJanuary(new Date('2027-01-05T00:00:00Z')).toISOString()).toBe('2027-01-12T17:00:00.000Z');
  });
});

describe('outreachDailyCap', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('default 15, respeta el env', () => {
    vi.stubEnv('OUTREACH_DAILY_CAP', '');
    expect(outreachDailyCap()).toBe(15);
    vi.stubEnv('OUTREACH_DAILY_CAP', '30');
    expect(outreachDailyCap()).toBe(30);
  });
});

describe('verifyKapsoSignature', () => {
  it('acepta la firma HMAC correcta y rechaza las demas', () => {
    const body = '{"message":{"from":"5215512345678"}}';
    const sig = createHmac('sha256', 's3cret').update(body).digest('hex');
    expect(verifyKapsoSignature(body, sig, 's3cret')).toBe(true);
    expect(verifyKapsoSignature(body, sig, 'otro')).toBe(false);
    expect(verifyKapsoSignature(body + ' ', sig, 's3cret')).toBe(false);
    expect(verifyKapsoSignature(body, null, 's3cret')).toBe(false);
  });
});
