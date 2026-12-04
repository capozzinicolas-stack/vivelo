import { describe, it, expect } from 'vitest';
import { freeSlots, offerSlots, pickValidSlot, slotLabel } from '@/lib/vivi-agenda/slots';
import { makeAgendaState, verifyAgendaState } from '@/lib/vivi-agenda/state';
import { meetingConfirmation, slotTakenText, normalizeEmail } from '@/lib/vivi-agenda/agenda';
import { agendaContext } from '@/lib/prospecting/vivi';

// Viernes 4 dic 2026, 15:00 CDMX (21:00 UTC)
const NOW = new Date('2026-12-04T21:00:00Z');

describe('freeSlots', () => {
  const slots = freeSlots(NOW, []);
  it('L-V de 10:00 a 18:00 CDMX, 30 min, 2 h de anticipación', () => {
    expect(slots[0].label).toBe('viernes 4 de diciembre, 17:00');
    expect(slots[0].start).toBe('2026-12-04T23:00:00.000Z');
    expect(slots[1].label).toBe('viernes 4 de diciembre, 17:30');
    expect(slots[2].label).toBe('lunes 7 de diciembre, 10:00');
    expect(slots.some(s => /sábado|domingo/.test(s.label))).toBe(false);
    expect(slots.every(s => new Date(s.end).getTime() - new Date(s.start).getTime() === 30 * 60_000)).toBe(true);
    expect(slots.at(-1)!.label).toBe('jueves 10 de diciembre, 17:30');
  });
  it('respeta lo ocupado', () => {
    const busy = [{ start: '2026-12-07T16:00:00Z', end: '2026-12-07T17:15:00Z' }]; // lunes 10:00-11:15
    const s = freeSlots(NOW, busy).filter(x => x.label.startsWith('lunes'));
    expect(s[0].label).toBe('lunes 7 de diciembre, 11:30');
  });
});

describe('offerSlots', () => {
  it('hasta 2 por día (mañana y tarde) en 3 días', () => {
    const o = offerSlots(freeSlots(new Date('2026-12-07T06:00:00Z'), [])); // lunes 0:00 CDMX
    expect(o.map(s => s.label)).toEqual([
      'lunes 7 de diciembre, 10:00', 'lunes 7 de diciembre, 16:00',
      'martes 8 de diciembre, 10:00', 'martes 8 de diciembre, 16:00',
      'miércoles 9 de diciembre, 10:00', 'miércoles 9 de diciembre, 16:00',
    ]);
  });
});

describe('pickValidSlot', () => {
  it('acepta un horario libre y rechaza ocupados, fuera de horario o inventados', () => {
    expect(pickValidSlot('2026-12-07T17:00:00.000Z', NOW, [])?.label).toBe('lunes 7 de diciembre, 11:00');
    expect(pickValidSlot('2026-12-07T17:00:00.000Z', NOW, [{ start: '2026-12-07T17:00:00Z', end: '2026-12-07T17:30:00Z' }])).toBeNull();
    expect(pickValidSlot('2026-12-07T02:00:00.000Z', NOW, [])).toBeNull();
    expect(pickValidSlot('2026-12-05T17:00:00.000Z', NOW, [])).toBeNull(); // sábado
    expect(pickValidSlot('mañana a las 11', NOW, [])).toBeNull();
  });
});

describe('state del OAuth', () => {
  it('válido solo para el mismo admin y 15 min', () => {
    process.env.GOOGLE_CLIENT_SECRET = 'test';
    const st = makeAgendaState('admin-1', 1_000_000);
    expect(verifyAgendaState(st, 'admin-1', 1_000_000 + 60_000)).toBe(true);
    expect(verifyAgendaState(st, 'admin-2', 1_000_000)).toBe(false);
    expect(verifyAgendaState(st, 'admin-1', 1_000_000 + 16 * 60_000)).toBe(false);
    expect(verifyAgendaState(st + 'x', 'admin-1', 1_000_000)).toBe(false);
  });
});

describe('textos', () => {
  const slot = { start: '2026-12-07T17:00:00.000Z', end: '2026-12-07T17:30:00.000Z', label: slotLabel('2026-12-07T17:00:00.000Z') };
  it('confirmación completa con día, hora y link', () => {
    const t = meetingConfirmation(slot, 'https://meet.google.com/abc');
    expect(t).toContain('Nos vemos el lunes 7 de diciembre a las 11:00 (hora del centro)');
    expect(t).toContain('Link de la llamada: https://meet.google.com/abc');
    expect(t).not.toContain('invitación');
  });
  it('horario ocupado ofrece otros', () => expect(slotTakenText([slot])).toContain('• lunes 7 de diciembre, 11:00'));
  it('contexto para Vivi', () => {
    expect(agendaContext(null)).toContain('no disponible');
    expect(agendaContext({ offer: [slot], meeting: null, busy: [] })).toContain('lunes 7 de diciembre, 11:00 → meeting_start: 2026-12-07T17:00:00.000Z');
    expect(agendaContext({ offer: [slot], meeting: { label: 'martes', meetUrl: null }, busy: [] })).toContain('ya tiene una junta');
  });
});

describe('correo para la invitación', () => {
  it('normaliza, acepta vacío y detecta mal escritos', () => {
    expect(normalizeEmail(' Ana.Lopez@Gmail.com. ')).toBe('ana.lopez@gmail.com');
    expect(normalizeEmail('mailto:x@y.mx')).toBe('x@y.mx');
    expect(normalizeEmail('')).toBeNull();
    expect(normalizeEmail('ana@gmail')).toBe('invalid');
    expect(normalizeEmail('ana gmail.com')).toBe('invalid');
  });
  it('la confirmación dice a dónde llegó la invitación', () => {
    const slot = { start: '2026-12-07T19:00:00.000Z', end: '2026-12-07T19:30:00.000Z', label: 'x' };
    const t = meetingConfirmation(slot, 'https://meet.google.com/abc', 'ana@gmail.com');
    expect(t).toContain('Nos vemos el lunes 7 de diciembre a la 1:00'.replace('a la 1:00', 'a las 13:00'));
    expect(t).toContain('Te mandé la invitación a ana@gmail.com');
  });

});

describe('notas del evento', () => {
  const lead = { id: 'l', business_name: 'Banquetes Lupita', phone_e164: '+525512345678', subcategory: null, municipality: 'Coyoacán' };
  it('incluye empresa, contacto, giro, motivo y nada interno', async () => {
    const { meetingDescription, meetingTitle } = await import('@/lib/vivi-agenda/agenda');
    const d = meetingDescription(lead, { attendeeEmail: 'lupita@gmail.com', contactName: 'Lupita', reason: 'Resolver dudas sobre comisiones antes de publicar.' });
    expect(meetingTitle(lead)).toBe('Vivelo × Banquetes Lupita · videollamada');
    expect(d).toContain('Empresa: Banquetes Lupita');
    expect(d).toContain('Contacto: Lupita');
    expect(d).toContain('Giro: servicios para eventos · Coyoacán');
    expect(d).toContain('Correo: lupita@gmail.com');
    expect(d).toContain('Motivo: Resolver dudas sobre comisiones antes de publicar.');
    expect(d).not.toMatch(/admin\.solovivelo|inbox/i);
  });
  it('sin nombre ni motivo usa un motivo genérico y omite contacto', async () => {
    const { meetingDescription } = await import('@/lib/vivi-agenda/agenda');
    const d = meetingDescription(lead, {});
    expect(d).not.toContain('Contacto:');
    expect(d).toContain('Motivo: Resolver dudas sobre cómo publicar Banquetes Lupita en Vivelo');
  });
});
