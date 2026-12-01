import { describe, it, expect } from 'vitest';
import { computeExpectedBookingTotal, isUnderpriced } from '../payment-amount';

const extras = [{ id: 'e1', price: 500 }, { id: 'e2', price: 50 }];

describe('computeExpectedBookingTotal', () => {
  it('por evento: base fija + extras', () => {
    const r = computeExpectedBookingTotal(
      { base_price: 1000, price_unit: 'por evento' },
      { guest_count: 80, event_hours: 5, total: 1500, selected_extras: [{ extra_id: 'e1', quantity: 1 }] },
      extras, 0,
    );
    expect(r).toEqual({ expected: 1500, missingExtra: false });
  });

  it('por persona: base × invitados', () => {
    const r = computeExpectedBookingTotal(
      { base_price: 200, price_unit: 'por persona' },
      { guest_count: 50, event_hours: 4, total: 10000, selected_extras: [] },
      extras, 0,
    );
    expect(r.expected).toBe(10000);
  });

  it('por hora: base × horas + extras por cantidad', () => {
    const r = computeExpectedBookingTotal(
      { base_price: 500, price_unit: 'por hora' },
      { guest_count: 10, event_hours: 4, total: 0, selected_extras: [{ extra_id: 'e2', quantity: 10 }] },
      extras, 0,
    );
    expect(r.expected).toBe(2500);
  });

  it('aplica descuento de campana con Math.round', () => {
    const r = computeExpectedBookingTotal(
      { base_price: 999, price_unit: 'por evento' },
      { guest_count: 1, event_hours: 1, total: 0, selected_extras: [] },
      extras, 15,
    );
    // 999 × 0.15 = 149.85 → 150 ; 999 - 150 = 849
    expect(r.expected).toBe(849);
  });

  it('marca extra inexistente', () => {
    const r = computeExpectedBookingTotal(
      { base_price: 100, price_unit: 'por evento' },
      { guest_count: 1, event_hours: 1, total: 100, selected_extras: [{ extra_id: 'nope', quantity: 1 }] },
      extras, 0,
    );
    expect(r.missingExtra).toBe(true);
  });
});

describe('isUnderpriced', () => {
  it('detecta total manipulado', () => {
    expect(isUnderpriced(1, 10000)).toBe(true);
  });
  it('tolera diferencias de redondeo de hasta 1 peso', () => {
    expect(isUnderpriced(9999.5, 10000)).toBe(false);
  });
  it('no penaliza si el total es mayor', () => {
    expect(isUnderpriced(10050, 10000)).toBe(false);
  });
});
