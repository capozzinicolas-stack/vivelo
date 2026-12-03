import { describe, it, expect } from 'vitest';
import { buildFunnel, stagesReached, goalProgress, attentionItems, isTestLead, type FunnelLead } from '@/lib/prospecting/funnel';

const lead = (over: Partial<FunnelLead> = {}): FunnelLead => ({
  id: Math.random().toString(36).slice(2), business_name: 'Tacos X', status: 'new', category: 'FOOD_DRINKS', municipality: 'Coyoacán',
  outreach_approved_at: null, touch_count: 0, last_contacted_at: null, last_inbound_at: null, claim_opened_at: null, claimed_at: null,
  profile_id: null, opt_out_at: null, vivi_paused_at: null, vivi_pause_reason: null, ...over,
});

describe('stagesReached', () => {
  it('un lead activo cuenta en todas las etapas', () => {
    const s = stagesReached(lead({ profile_id: 'p1', status: 'service_published', touch_count: 1, last_inbound_at: 'x', claim_opened_at: 'x' }), new Set(['p1']));
    expect(Object.values(s).every(Boolean)).toBe(true);
  });
  it('un lead perdido despues de responder sigue contando como contactado y respondio', () => {
    const s = stagesReached(lead({ status: 'lost', touch_count: 2, last_inbound_at: '2026-12-01T00:00:00Z' }), new Set());
    expect(s.contacted && s.replied && s.qualified).toBe(true);
    expect(s.claimed).toBe(false);
  });
  it('abrir el link sin haber sido contactado (prueba interna) no cuenta', () => {
    const s = stagesReached(lead({ status: 'qualified', claim_opened_at: 'x' }), new Set());
    expect(s.contacted || s.opened || s.replied).toBe(false);
    expect(s.qualified).toBe(true);
  });
  it('un lead nuevo solo esta en encontrados', () => {
    const s = stagesReached(lead(), new Set());
    expect(s.found).toBe(true);
    expect(s.qualified).toBe(false);
  });
});

describe('buildFunnel', () => {
  it('cuenta etapas, calcula conversion y excluye leads de prueba', () => {
    const f = buildFunnel([
      lead(),
      lead({ status: 'qualified' }),
      lead({ status: 'contacted', touch_count: 1, outreach_approved_at: 'x' }),
      lead({ status: 'replied', touch_count: 1, last_inbound_at: 'x', category: 'STAFF', municipality: 'Iztapalapa' }),
      lead({ business_name: 'PRUEBA Vivi — Taquería', status: 'replied', touch_count: 1, last_inbound_at: 'x' }),
    ], new Set());
    const c = Object.fromEntries(f.stages.map(s => [s.key, s.count]));
    expect(c).toMatchObject({ found: 4, qualified: 3, approved: 2, contacted: 2, replied: 1, claimed: 0 });
    expect(f.stages[0].stepRate).toBeNull();
    expect(f.stages.find(s => s.key === 'replied')!.stepRate).toBe(0.5);
    expect(f.byCategory.map(r => r.key).sort()).toEqual(['FOOD_DRINKS', 'STAFF']);
    expect(f.byMunicipality.find(r => r.key === 'Iztapalapa')!.responseRate).toBe(1);
  });
});

describe('goalProgress', () => {
  it('calcula dias y ritmo esperado', () => {
    const g = goalProgress(3, new Date('2026-12-15T18:00:00Z'));
    expect(g.daysElapsed).toBe(15);
    expect(g.daysLeft).toBe(75);
    expect(g.expectedByToday).toBe(17);
    expect(g.onTrack).toBe(false);
  });
  it('no se pasa de 90 dias', () => {
    expect(goalProgress(100, new Date('2027-06-01T00:00:00Z')).daysLeft).toBe(0);
  });
});

describe('attentionItems', () => {
  it('lista handoffs de Vivi y respuestas sin reclamar, sin opt-outs', () => {
    const items = attentionItems([
      lead({ vivi_paused_at: '2026-12-03T10:00:00Z', vivi_pause_reason: 'Pidio una persona', status: 'replied' }),
      lead({ status: 'replied', last_inbound_at: '2026-12-02T10:00:00Z' }),
      lead({ status: 'opted_out', last_inbound_at: 'x', opt_out_at: 'x' }),
      lead({ status: 'registered', last_inbound_at: 'x', claimed_at: 'x' }),
    ]);
    expect(items.map(i => i.kind)).toEqual(['vivi_handoff', 'replied_not_claimed']);
  });
});

describe('isTestLead', () => {
  it('detecta leads de prueba por nombre', () => {
    expect(isTestLead({ business_name: 'PRUEBA Vivi' })).toBe(true);
    expect(isTestLead({ business_name: 'Pruebas y Eventos SA' })).toBe(false);
  });
});
