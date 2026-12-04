import { describe, it, expect, vi, afterEach } from 'vitest';
import { approvedKeys, isApprovedIn, isTemplateApproved, resetTemplateCache, templatesKillSwitchOff } from '@/lib/kapso-templates';

const LIST = {
  data: [
    { name: 'vivelo_perfil_publicado', language: 'es_MX', status: 'APPROVED' },
    { name: 'vivelo_cliente_pago_autorizado', language: 'es_MX', status: 'PENDING' },
    { name: 'vivelo_proveedor_recordatorio_servicio', language: 'es', status: 'APPROVED' },
    { name: 'vivelo_proveedor_evento_hoy', language: 'es_MX', status: 'REJECTED' },
  ],
};

describe('approvedKeys / isApprovedIn', () => {
  const keys = new Set(approvedKeys(LIST));
  it('solo las aprobadas', () => {
    expect([...keys]).toEqual(['vivelo_perfil_publicado|es_MX', 'vivelo_proveedor_recordatorio_servicio|es']);
  });
  it('respeta el idioma', () => {
    expect(isApprovedIn(keys, 'vivelo_proveedor_recordatorio_servicio', 'es')).toBe(true);
    expect(isApprovedIn(keys, 'vivelo_proveedor_recordatorio_servicio', 'es_MX')).toBe(false);
    expect(isApprovedIn(keys, 'vivelo_perfil_publicado')).toBe(true);
  });
  it('pendientes y rechazadas no cuentan', () => {
    expect(isApprovedIn(keys, 'vivelo_cliente_pago_autorizado', 'es_MX')).toBe(false);
    expect(isApprovedIn(keys, 'vivelo_proveedor_evento_hoy', 'es_MX')).toBe(false);
  });
  it('respuesta rara no truena', () => {
    expect(approvedKeys(null)).toEqual([]);
    expect(approvedKeys({ error: 'x' })).toEqual([]);
  });
});

describe('isTemplateApproved', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); resetTemplateCache(); });

  it('sin API key (mock) deja pasar', async () => {
    vi.stubEnv('KAPSO_API_KEY', '');
    expect(await isTemplateApproved('cualquiera', 'es_MX')).toBe(true);
  });

  it('consulta Kapso una vez y cachea', async () => {
    vi.stubEnv('KAPSO_API_KEY', 'k');
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => LIST });
    vi.stubGlobal('fetch', fetchMock);
    expect(await isTemplateApproved('vivelo_perfil_publicado', 'es_MX', 1000)).toBe(true);
    expect(await isTemplateApproved('vivelo_cliente_pago_autorizado', 'es_MX', 2000)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/1464136942372261/message_templates');
  });

  it('si Kapso falla y no hay lista, no manda', async () => {
    vi.stubEnv('KAPSO_API_KEY', 'k');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({}) }));
    expect(await isTemplateApproved('vivelo_perfil_publicado', 'es_MX', 1000)).toBe(false);
  });

  it('si Kapso falla con lista vieja, usa la vieja', async () => {
    vi.stubEnv('KAPSO_API_KEY', 'k');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => LIST })
      .mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    vi.stubGlobal('fetch', fetchMock);
    await isTemplateApproved('x', 'es_MX', 0);
    expect(await isTemplateApproved('vivelo_perfil_publicado', 'es_MX', 11 * 60 * 1000)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('templatesKillSwitchOff', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('solo "false" apaga', () => {
    vi.stubEnv('X_TPL', 'false');
    expect(templatesKillSwitchOff('X_TPL')).toBe(true);
    vi.stubEnv('X_TPL', 'true');
    expect(templatesKillSwitchOff('X_TPL')).toBe(false);
    vi.stubEnv('X_TPL', '');
    expect(templatesKillSwitchOff('X_TPL')).toBe(false);
  });
});
