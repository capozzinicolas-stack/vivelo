import { describe, it, expect } from 'vitest';
import { viviGate, buildTranscript, composeReply, leadContext, isOrganic, selectHistory, VIVI_MAX_REPLIES, type ViviEvent } from '@/lib/prospecting/vivi';

const ev = (direction: 'inbound' | 'outbound', template_name: string | null, body: string | null): ViviEvent =>
  ({ direction, template_name, body, created_at: '2026-12-03T10:00:00Z' });

describe('viviGate', () => {
  it('contesta si no esta pausada y no llego al tope', () => {
    expect(viviGate({ vivi_paused_at: null }, 0)).toBe('reply');
  });
  it('no contesta si esta pausada', () => {
    expect(viviGate({ vivi_paused_at: '2026-12-03T10:00:00Z' }, 0)).toBe('paused');
  });
  it('pasa a humano al llegar al tope', () => {
    expect(viviGate({ vivi_paused_at: null }, VIVI_MAX_REPLIES)).toBe('limit');
  });
});

describe('buildTranscript', () => {
  it('describe plantillas y etiqueta a Vivi y al proveedor', () => {
    const t = buildTranscript([
      ev('outbound', 'prosp_out_vive_noname', 'prosp_out_vive_noname servicio=taquizas'),
      ev('inbound', null, '¿Cuánto cobran?'),
      ev('outbound', 'vivi', 'Publicar es gratis.'),
    ]);
    expect(t).toContain('VIVELO (automatico): Primer mensaje');
    expect(t).toContain('PROVEEDOR: ¿Cuánto cobran?');
    expect(t).toContain('VIVI: Publicar es gratis.');
  });
  it('se queda con los ultimos mensajes', () => {
    const many = Array.from({ length: 30 }, (_, i) => ev('inbound', null, `m${i}`));
    const t = buildTranscript(many, 5);
    expect(t.split('\n')).toHaveLength(5);
    expect(t).toContain('m29');
    expect(t).not.toContain('m24\n');
  });
});

describe('composeReply', () => {
  it('pega el link solo con send_claim_link', () => {
    expect(composeReply('Aquí está tu perfil 👇', 'send_claim_link', 'https://x/reclama/abc')).toBe('Aquí está tu perfil 👇\n\nhttps://x/reclama/abc');
    expect(composeReply('Hola', 'none', 'https://x/reclama/abc')).toBe('Hola');
  });
  it('sin link no agrega nada', () => {
    expect(composeReply('Hola', 'send_claim_link', null)).toBe('Hola');
  });
});

describe('leadContext', () => {
  it('incluye giro y si ya reclamo', () => {
    const c = leadContext({ business_name: 'Tacos Don Pepe', subcategory: 'TAQUIZA', municipality: 'Coyoacán', rating: 4.7, status: 'replied', claimed_at: null, vivi_paused_at: null });
    expect(c).toContain('Giro: taquizas');
    expect(c).toContain('Ya tiene cuenta de proveedor en Vivelo: no');
  });
  it('marca a quien se registro solo', () => {
    const c = leadContext({ business_name: 'Foto Ana', subcategory: null, municipality: null, rating: null, status: 'registered', claimed_at: null, vivi_paused_at: null });
    expect(c).toContain('si (se registro por su cuenta)');
  });
});

import { revertFailedStep, FAILED_STEP_MAX_ATTEMPTS } from '@/lib/prospecting/outreach-runner';

describe('revertFailedStep', () => {
  const now = new Date('2026-12-03T21:00:00Z');
  it('regresa el primer paso fallido a calificado y reintenta en 48 h', () => {
    const r = revertFailedStep({ status: 'contacted', touch_count: 1 }, 1, now);
    expect(r).toMatchObject({ outreach_step: 0, touch_count: 0, status: 'qualified', last_contacted_at: null });
    expect(r.next_action_at).toBe('2026-12-05T21:00:00.000Z');
  });
  it('en pasos posteriores conserva el status', () => {
    expect(revertFailedStep({ status: 'contacted', touch_count: 2 }, 2, now)).toMatchObject({ outreach_step: 1, touch_count: 1, status: 'contacted' });
  });
  it('tras varios fallos saca al lead de la cola', () => {
    const r = revertFailedStep({ status: 'contacted', touch_count: 1 }, 1, now, FAILED_STEP_MAX_ATTEMPTS);
    expect(r.next_action_at).toBeNull();
    expect(r).toMatchObject({ outreach_approved_at: null });
  });
});

describe('buildTranscript con avisos por plantilla', () => {
  it('traduce el cuerpo [plantilla] a su resumen', () => {
    const t = buildTranscript([{ direction: 'outbound', template_name: 'touch_service_approved', body: '[vivelo_perfil_publicado] "DJ" nombre=Ana servicio=DJ', created_at: '2026-12-01T00:00:00Z' }]);
    expect(t).toContain('VIVELO (automatico): Plantilla: su servicio ya esta publicado');
  });
});

describe('historial de Vivi (ultimos 100 y/o 7 dias)', () => {
  const NOW = new Date('2026-12-04T17:00:00Z');
  const at = (hoursAgo: number) => ({ created_at: new Date(NOW.getTime() - hoursAgo * 3600_000).toISOString(), h: hoursAgo });

  it('toma los ultimos 100 aunque sean viejos', () => {
    const events = Array.from({ length: 150 }, (_, i) => at(24 * 30 + i)); // todos de hace mas de 7 dias
    const out = selectHistory(events, NOW);
    expect(out).toHaveLength(100);
    expect(out[out.length - 1].h).toBe(24 * 30); // el mas reciente al final
  });
  it('si en 7 dias hay mas de 100, los incluye todos', () => {
    const events = Array.from({ length: 150 }, (_, i) => at(i)); // 150 dentro de los 7 dias (168 h)
    expect(selectHistory(events, NOW)).toHaveLength(150);
  });
  it('mezcla: 100 ultimos aunque algunos pasen de 7 dias, ordenado de viejo a nuevo', () => {
    const events = [...Array.from({ length: 30 }, (_, i) => at(i)), ...Array.from({ length: 200 }, (_, i) => at(24 * 10 + i))];
    const out = selectHistory(events.reverse(), NOW);
    expect(out).toHaveLength(100);
    expect(new Date(out[0].created_at) < new Date(out[99].created_at)).toBe(true);
  });
  it('el transcript ya no corta en 20 lineas', () => {
    const events = Array.from({ length: 60 }, (_, i) => ev('inbound', null, `m${i}`));
    expect(buildTranscript(events).split('\n')).toHaveLength(60);
  });
});

describe('contactos organicos', () => {
  const organic = { business_name: 'Fer', source: 'whatsapp_inbound', subcategory: null, municipality: null, rating: null, status: 'replied', claimed_at: null, vivi_paused_at: null };
  it('el contexto dice que escribio por su cuenta y no menciona perfil armado', () => {
    expect(isOrganic(organic)).toBe(true);
    expect(leadContext(organic)).toMatch(/POR SU CUENTA/);
  });
  it('el link de registro se pega a la respuesta', () => {
    expect(composeReply('Aqui te registras:', 'send_signup_link', 'https://solovivelo.com/register?role=provider'))
      .toBe('Aqui te registras:\n\nhttps://solovivelo.com/register?role=provider');
  });
});
