import { describe, it, expect } from 'vitest';
import { decideSettlement } from '../order-settlement';

describe('decideSettlement', () => {
  it('espera si algun booking sigue pending', () => {
    expect(decideSettlement([
      { status: 'confirmed', total: 1000 },
      { status: 'pending', total: 500 },
    ])).toEqual({ action: 'wait' });
  });

  it('espera si la orden no tiene bookings', () => {
    expect(decideSettlement([])).toEqual({ action: 'wait' });
  });

  it('captura el total cuando todos estan confirmados', () => {
    expect(decideSettlement([
      { status: 'confirmed', total: 1000 },
      { status: 'confirmed', total: 250.5 },
    ])).toEqual({ action: 'capture', amountCents: 125050 });
  });

  it('captura solo lo confirmado en mezcla aceptado/rechazado', () => {
    expect(decideSettlement([
      { status: 'confirmed', total: 1000 },
      { status: 'rejected', total: 700 },
      { status: 'cancelled', total: 300 },
    ])).toEqual({ action: 'capture', amountCents: 100000 });
  });

  it('cancela el hold si todos fueron rechazados o cancelados', () => {
    expect(decideSettlement([
      { status: 'rejected', total: 1000 },
      { status: 'cancelled', total: 500 },
    ])).toEqual({ action: 'cancel' });
  });

  it('cuenta como cobrables los bookings que avanzaron sin captura (reintento)', () => {
    expect(decideSettlement([
      { status: 'in_progress', total: 800 },
      { status: 'completed', total: 200 },
    ])).toEqual({ action: 'capture', amountCents: 100000 });
  });
});
