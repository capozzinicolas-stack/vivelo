import { describe, it, expect } from 'vitest';
import { clientNoticeTemplate, refundSummary, formatMxn } from '@/lib/client-notices';

const base = { clientName: 'Laura Pérez', serviceTitle: 'DJ para fiestas', eventDate: '2026-12-12', startTime: '18:30:00' };

describe('clientNoticeTemplate', () => {
  it('pago autorizado con monto', () => {
    expect(clientNoticeTemplate({ kind: 'payment_authorized', clientName: 'Laura Pérez', total: 4800 })).toEqual({
      name: 'vivelo_cliente_pago_autorizado', language: 'es_MX',
      params: [{ name: 'nombre', value: 'Laura' }, { name: 'monto', value: '$4,800 MXN' }],
    });
  });
  it('reserva confirmada con fecha legible', () => {
    const t = clientNoticeTemplate({ ...base, kind: 'booking_confirmed' })!;
    expect(t.name).toBe('vivelo_cliente_reserva_confirmada');
    expect(t.params.find(p => p.name === 'fecha')?.value).toBe('sábado 12 de diciembre');
  });
  it('recordatorio con hora', () => {
    const t = clientNoticeTemplate({ ...base, kind: 'event_reminder' })!;
    expect(t.params.find(p => p.name === 'hora')?.value).toBe('18:30');
  });
  it('dia del evento no lleva codigos', () => {
    const t = clientNoticeTemplate({ ...base, kind: 'event_today' })!;
    expect(t.name).toBe('vivelo_cliente_evento_hoy');
    expect(t.params.map(p => p.name)).toEqual(['nombre', 'servicio']);
  });
  it('sin servicio no arma plantilla', () => {
    expect(clientNoticeTemplate({ kind: 'booking_completed', clientName: null })).toBeNull();
  });
});

describe('refundSummary', () => {
  it('pendiente: no hubo cargo', () => {
    expect(refundSummary({ kind: 'booking_cancelled', clientName: null, wasPending: true })).toBe('no se hizo ningún cargo a tu tarjeta');
  });
  it('con reembolso', () => {
    expect(refundSummary({ kind: 'booking_cancelled', clientName: null, refundAmount: 2400, refundPercent: 50 }))
      .toBe('$2,400 MXN (50 %), que puede tardar unos días en reflejarse según tu banco');
  });
  it('sin reembolso por politica', () => {
    expect(refundSummary({ kind: 'booking_cancelled', clientName: null, refundAmount: 0 })).toContain('sin reembolso');
  });
  it('formatMxn con centavos', () => {
    expect(formatMxn(1234.5)).toBe('$1,234.50 MXN');
  });
});
