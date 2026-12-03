import { describe, it, expect } from 'vitest';
import { viviGate, buildTranscript, composeReply, leadContext, VIVI_MAX_REPLIES, type ViviEvent } from '@/lib/prospecting/vivi';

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
    expect(c).toContain('Ya reclamo su perfil en Vivelo: no');
  });
});
