import { describe, it, expect } from 'vitest';
import { windowOpen, messagePreview, renderTemplateText, templateParamNames } from '@/lib/wa-inbox-utils';
import { toTemplateDetail } from '@/lib/kapso-templates';

const NOW = new Date('2026-12-04T17:00:00Z');

describe('inbox utils', () => {
  it('ventana de 24 h', () => {
    expect(windowOpen('2026-12-03T18:00:00Z', NOW)).toBe(true);
    expect(windowOpen('2026-12-03T16:00:00Z', NOW)).toBe(false);
    expect(windowOpen(null, NOW)).toBe(false);
  });
  it('vista previa', () => {
    expect(messagePreview({ kind: 'template', templateName: 'vivelo_cierre', body: 'x' })).toBe('📄 vivelo_cierre');
    expect(messagePreview({ kind: 'text', body: '  hola\n mundo ' })).toBe('hola mundo');
    expect(messagePreview({ kind: 'text', body: '' })).toBe('(sin texto)');
  });
  it('rellena parametros de plantilla', () => {
    expect(renderTemplateText('Hola {{nombre}}, {{ negocio }} y {{falta}}', { nombre: 'Ana', negocio: 'Globos' }))
      .toBe('Hola Ana, Globos y {{falta}}');
    expect(templateParamNames('Hola {{nombre}} {{negocio}} {{nombre}}')).toEqual(['nombre', 'negocio']);
  });
});

describe('toTemplateDetail', () => {
  it('extrae cuerpo, pie, botones y parametros', () => {
    const d = toTemplateDetail({
      id: '1', name: 'vivelo_perfil_listo', language: 'es_MX', status: 'APPROVED', category: 'MARKETING',
      components: [
        { type: 'BODY', text: 'Hola {{nombre}}, vimos {{negocio}}' },
        { type: 'FOOTER', text: 'Responde BAJA' },
        { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Ver', url: 'https://x' }, { type: 'QUICK_REPLY', text: 'Ahora no' }] },
      ],
    });
    expect(d).toMatchObject({ status: 'APPROVED', footer: 'Responde BAJA', params: ['nombre', 'negocio'], header: null, rejectedReason: null });
    expect(d.buttons).toHaveLength(2);
  });
});
