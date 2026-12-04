import { describe, it, expect } from 'vitest';
import { evaluateService, touchMessage, touchTemplate, pendingSummary, touchWindowOpen, MAX_TIPS, type FeedbackService } from '@/lib/prospecting/service-feedback';

const complete: FeedbackService = {
  title: 'DJ para fiestas - EVO DJ',
  description: 'DJ con equipo de audio profesional, iluminación robótica y pista. Incluye montaje, operador y playlist personalizada para tu evento. Atendemos bodas, XV años y fiestas.',
  price_unit: 'por evento',
  base_event_hours: 5,
  images: ['a', 'b', 'c', 'd'],
  zones: ['Ciudad de México', 'Estado de México'],
  cancellation_policy_id: 'pol',
  extrasCount: 2,
};

const panelUrl = 'https://solovivelo.com/dashboard/proveedor/servicios';

describe('evaluateService', () => {
  it('servicio completo no tiene pendientes', () => {
    expect(evaluateService(complete)).toEqual([]);
  });
  it('detecta lo que falta, fotos primero', () => {
    const keys = evaluateService({ ...complete, images: [], description: 'Corta', base_event_hours: null, extrasCount: 0, zones: ['CDMX'], cancellation_policy_id: null }).map(i => i.key);
    expect(keys).toEqual(['photos', 'description', 'hours', 'extras', 'zones', 'cancellation']);
  });
  it('pocas fotos y servicio por hora no pide horas incluidas', () => {
    const keys = evaluateService({ ...complete, images: ['a'], price_unit: 'por hora', base_event_hours: null }).map(i => i.key);
    expect(keys).toEqual(['more_photos']);
  });
});

describe('touchMessage', () => {
  it('reclamo: agradece, dice como se activa y da maximo 3 mejoras', () => {
    const t = touchMessage({ kind: 'claimed', providerName: 'Cristian Salvador', businessName: 'EVO DJ', service: { ...complete, images: [], extrasCount: 0, zones: [], cancellation_policy_id: null }, panelUrl });
    expect(t).toContain('¡Gracias por reclamar tu perfil de EVO DJ, Cristian!');
    expect(t).toContain('tu cuenta queda activa');
    expect(t).toContain('1. Agrega de 4 a 6 fotos');
    expect(t).toContain(`${MAX_TIPS}. `);
    expect(t).not.toContain(`${MAX_TIPS + 1}. `);
    expect(t).toContain(panelUrl);
  });
  it('servicio nuevo completo: felicita sin lista', () => {
    const t = touchMessage({ kind: 'created', providerName: null, businessName: null, service: complete, panelUrl });
    expect(t).toContain('¡Gracias por registrar tu servicio "DJ para fiestas - EVO DJ"!');
    expect(t).toContain('se ve muy completo');
  });
  it('reenvio: solo agradece', () => {
    const t = touchMessage({ kind: 'resubmitted', providerName: 'Ana', businessName: null, service: complete, panelUrl });
    expect(t).toMatch(/^¡Gracias por hacer los ajustes/);
    expect(t).not.toContain(panelUrl);
  });
});

describe('touchWindowOpen', () => {
  const now = new Date('2026-12-04T12:00:00Z');
  it('abierta si escribio hace menos de 23 h', () => {
    expect(touchWindowOpen('2026-12-03T14:00:00Z', now)).toBe(true);
    expect(touchWindowOpen('2026-12-03T12:30:00Z', now)).toBe(false);
    expect(touchWindowOpen(null, now)).toBe(false);
  });
});

const paymentsUrl = 'https://solovivelo.com/dashboard/proveedor/datos-fiscales';

describe('touchMessage: avisos del equipo', () => {
  it('aprobado sin datos bancarios pide la CLABE', () => {
    const t = touchMessage({ kind: 'approved', providerName: 'Ana Ruiz', businessName: null, service: complete, panelUrl, paymentsUrl, paymentsReady: false });
    expect(t).toContain('¡Buenas noticias, Ana! 🎉 Tu servicio "DJ para fiestas - EVO DJ" ya está publicado');
    expect(t).toContain(paymentsUrl);
  });
  it('aprobado con banco verificado no pide nada', () => {
    const t = touchMessage({ kind: 'approved', providerName: null, businessName: null, service: complete, panelUrl, paymentsUrl, paymentsReady: true });
    expect(t).toContain('lista para recibir pagos');
    expect(t).not.toContain(paymentsUrl);
  });
  it('ajustes incluye las notas del admin', () => {
    const t = touchMessage({ kind: 'needs_revision', providerName: 'Ana', businessName: null, service: complete, panelUrl, notes: 'Sube fotos reales' });
    expect(t).toContain('Sube fotos reales');
    expect(t).toContain(panelUrl);
  });
  it('banco rechazado da el motivo y donde corregir', () => {
    const t = touchMessage({ kind: 'banking_rejected', providerName: 'Ana', businessName: null, panelUrl, paymentsUrl, notes: 'La CLABE no coincide' });
    expect(t).toContain('no pudimos validar tus datos bancarios: La CLABE no coincide');
    expect(t).toContain(paymentsUrl);
  });
  it('resena nueva con estrellas', () => {
    const t = touchMessage({ kind: 'new_review', providerName: 'Ana', businessName: null, service: complete, panelUrl, rating: 5 });
    expect(t).toContain('reseña nueva de 5 ★, Ana!');
  });
});

describe('touchTemplate', () => {
  it('servicio nuevo: plantilla con pendientes en una linea', () => {
    const tpl = touchTemplate({ kind: 'created', providerName: 'Ana Ruiz', businessName: null, service: { ...complete, images: [], extrasCount: 0 }, panelUrl })!;
    expect(tpl.name).toBe('vivelo_servicio_recibido');
    expect(tpl.params).toEqual([
      { name: 'nombre', value: 'Ana' },
      { name: 'servicio', value: 'DJ para fiestas - EVO DJ' },
      { name: 'pendientes', value: 'agregar fotos de tus eventos y agregar extras' },
    ]);
  });
  it('aprobado usa vivelo_perfil_publicado; sin nombre usa "equipo"', () => {
    const tpl = touchTemplate({ kind: 'approved', providerName: null, businessName: null, service: complete, panelUrl })!;
    expect(tpl.name).toBe('vivelo_perfil_publicado');
    expect(tpl.params[0]).toEqual({ name: 'nombre', value: 'equipo' });
  });
  it('rechazo de datos: motivo sin saltos de linea', () => {
    const tpl = touchTemplate({ kind: 'fiscal_rejected', providerName: 'Ana', businessName: null, panelUrl, notes: 'RFC\ninvalido' })!;
    expect(tpl.name).toBe('vivelo_datos_rechazados');
    expect(tpl.params.find(p => p.name === 'motivo')?.value).toBe('RFC invalido');
    expect(tpl.params.find(p => p.name === 'datos')?.value).toBe('datos fiscales');
  });
  it('reclamo y reenvio no tienen plantilla', () => {
    expect(touchTemplate({ kind: 'claimed', providerName: null, businessName: null, service: complete, panelUrl })).toBeNull();
    expect(touchTemplate({ kind: 'resubmitted', providerName: null, businessName: null, service: complete, panelUrl })).toBeNull();
  });
  it('pendingSummary de un servicio completo', () => {
    expect(pendingSummary(complete)).toBe('ninguno, tu servicio se ve completo');
  });
});
