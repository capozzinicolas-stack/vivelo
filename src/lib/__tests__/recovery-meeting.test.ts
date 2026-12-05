import { describe, it, expect } from 'vitest';
import { recoveryText, shouldOfferMeeting, meetingChoices, meetingOfferLine, type RecoveryDecision } from '@/lib/prospecting/recovery';
import { freeSlots, offerSlots } from '@/lib/vivi-agenda/slots';

// Jueves 3 dic 2026, 18:00 UTC = 12:00 CDMX
const NOW = new Date('2026-12-03T18:00:00Z');
const lead = { business_name: 'Banquetes Lupita', subcategory: null, last_inbound_at: '2026-12-03T12:00:00Z' };
const text: RecoveryDecision = { family: 'claim', touch: 1, mode: 'text', opened: true };
const links = { claimUrl: 'https://solovivelo.com/reclama/tok', panelUrl: 'https://solovivelo.com/dashboard/proveedor/servicios' };

describe('oferta de videollamada en recordatorios', () => {
  it('solo con texto libre, si platico de verdad y sin junta agendada', () => {
    expect(shouldOfferMeeting(lead, text, false)).toBe(true);
    expect(shouldOfferMeeting(lead, text, true)).toBe(false);
    expect(shouldOfferMeeting(lead, { ...text, mode: 'template' }, false)).toBe(false);
    expect(shouldOfferMeeting(lead, { ...text, firstLink: true }, false)).toBe(false);
    expect(shouldOfferMeeting({ last_inbound_at: null }, text, false)).toBe(false);
  });

  it('ofrece dos horarios reales de dias distintos', () => {
    const choices = meetingChoices(offerSlots(freeSlots(NOW, [])));
    expect(choices).toHaveLength(2);
    const line = meetingOfferLine(choices);
    expect(line).toMatch(/videollamada corta/);
    expect(line).toMatch(/¿Te acomoda el (jueves|viernes|lunes) .+ o el .+\? \(hora CDMX\)$/);
    const [d1, d2] = choices.map(c => new Date(c.start).toISOString().slice(0, 10));
    expect(d1).not.toBe(d2);
  });

  it('el texto lleva link y despues la invitacion', () => {
    const choices = meetingChoices(offerSlots(freeSlots(NOW, [])));
    const t = recoveryText(lead, text, links, choices);
    expect(t.indexOf(links.claimUrl!)).toBeLessThan(t.indexOf('videollamada'));
    expect(t).toContain('¿Te acomoda');
  });

  it('sin agenda el texto queda igual que antes', () => {
    expect(recoveryText(lead, text, links, [])).toBe(recoveryText(lead, text, links));
    expect(recoveryText(lead, text, links)).not.toContain('videollamada');
    expect(meetingOfferLine([])).toBe('');
  });

  it('tambien en los recordatorios de completar perfil', () => {
    const choices = meetingChoices(offerSlots(freeSlots(NOW, [])));
    const t = recoveryText(lead, { family: 'publish', touch: 1, mode: 'text', reason: 'photos' }, links, choices);
    expect(t).toContain(links.panelUrl);
    expect(t).toContain('videollamada');
  });
});
