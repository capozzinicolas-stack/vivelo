import { describe, it, expect } from 'vitest';
import { pipelineStage, buildPipeline, buildTimeline, needsHuman, outboundSource, timeAgo, type PipelineLead, type PipelineFacts } from '@/lib/prospecting/pipeline';

const NOW = new Date('2026-12-05T18:00:00Z');
const lead = (o: Partial<PipelineLead> = {}): PipelineLead => ({
  id: 'l1', business_name: 'Banquetes Lupita', status: 'contacted', source: 'google_places', category: 'FOOD_DRINKS', subcategory: 'banquetes',
  municipality: 'Coyoacan', touch_count: 1, last_contacted_at: '2026-12-01T17:00:00Z', last_inbound_at: null, claim_opened_at: null,
  claimed_at: null, profile_id: null, opt_out_at: null, vivi_paused_at: null, vivi_pause_reason: null, next_action_at: null, ...o,
});
const none: PipelineFacts = { meetingAt: null, hadMeeting: false, hasActiveService: false, hasSale: false };

describe('columna del pipeline', () => {
  it('avanza con hechos, no con el status', () => {
    expect(pipelineStage(lead(), none)).toBe('contacted');
    expect(pipelineStage(lead({ last_inbound_at: '2026-12-02T10:00:00Z' }), none)).toBe('replied');
    expect(pipelineStage(lead({ last_inbound_at: 'x' }), { ...none, meetingAt: '2026-12-07T16:30:00Z' })).toBe('meeting');
    expect(pipelineStage(lead({ last_inbound_at: 'x' }), { ...none, hadMeeting: true })).toBe('meeting');
    expect(pipelineStage(lead({ claimed_at: 'x', profile_id: 'p' }), { ...none, hadMeeting: true })).toBe('claimed');
    expect(pipelineStage(lead({ claimed_at: 'x', profile_id: 'p' }), { ...none, hasActiveService: true })).toBe('active');
    expect(pipelineStage(lead({ claimed_at: 'x', profile_id: 'p' }), { ...none, hasActiveService: true, hasSale: true })).toBe('sale');
  });
  it('perdidos y bajas van aparte, salvo que ya hayan reclamado', () => {
    expect(pipelineStage(lead({ status: 'lost', last_inbound_at: 'x' }), none)).toBe('closed');
    expect(pipelineStage(lead({ opt_out_at: 'x' }), none)).toBe('closed');
    expect(pipelineStage(lead({ status: 'lost', claimed_at: 'x', profile_id: 'p' }), none)).toBe('claimed');
  });
  it('venta sin perfil reclamado no cuenta (el lead no es ese proveedor)', () => {
    expect(pipelineStage(lead(), { ...none, hasSale: true, hasActiveService: true })).toBe('contacted');
  });
});

describe('tarjetas', () => {
  it('solo contactados, sin pruebas, mas reciente primero, con banderas', () => {
    const cards = buildPipeline([
      lead({ id: 'a', last_contacted_at: '2026-12-01T10:00:00Z' }),
      lead({ id: 'b', last_inbound_at: '2026-12-05T10:00:00Z', vivi_paused_at: 'x', vivi_pause_reason: 'Vivi pidio ayuda humana' }),
      lead({ id: 'c', touch_count: 0, last_contacted_at: null }),
      lead({ id: 'd', business_name: 'PRUEBA Vivi' }),
    ], () => none, () => null, NOW);
    expect(cards.map(c => c.id)).toEqual(['b', 'a']);
    expect(cards[0].flags).toMatchObject({ needsHuman: true, windowOpen: true });
    expect(cards[1].flags.windowOpen).toBe(false);
  });
  it('pausa manual no es "pidio humano"', () => {
    expect(needsHuman({ vivi_paused_at: 'x', vivi_pause_reason: 'Pausada manualmente por un admin' })).toBe(false);
  });
});

describe('historial', () => {
  it('ordena mensajes, juntas e hitos y dice quien mando cada mensaje', () => {
    const t = buildTimeline(
      [
        { direction: 'outbound', template_name: 'vivelo_perfil_listo', body: 'Hola', status: 'sent', created_at: '2026-12-01T17:00:00Z' },
        { direction: 'inbound', template_name: null, body: 'Me interesa', status: 'received', created_at: '2026-12-02T10:00:00Z' },
        { direction: 'outbound', template_name: 'vivi', body: 'Genial', status: 'sent', created_at: '2026-12-02T10:01:00Z' },
      ],
      [{ starts_at: '2026-12-07T16:30:00Z', status: 'scheduled', created_at: '2026-12-02T10:05:00Z' }],
      { claim_opened_at: '2026-12-02T10:03:00Z', claimed_at: null },
    );
    expect(t.map(x => x.kind)).toEqual(['outbound', 'inbound', 'outbound', 'milestone', 'meeting']);
    expect(t[0].who).toBe('Prospeccion');
    expect(t[2].who).toBe('Vivi');
  });
  it('fuentes de mensajes salientes', () => {
    expect(outboundSource('admin_reply')).toBe('Equipo');
    expect(outboundSource('recovery_claim')).toBe('Recordatorio');
    expect(outboundSource('touch_service_approved')).toBe('Aviso');
  });
  it('hace cuanto', () => {
    expect(timeAgo('2026-12-05T17:30:00Z', NOW)).toBe('hace 30 min');
    expect(timeAgo('2026-12-05T12:00:00Z', NOW)).toBe('hace 6 h');
    expect(timeAgo('2026-12-02T18:00:00Z', NOW)).toBe('hace 3 d');
  });
});
