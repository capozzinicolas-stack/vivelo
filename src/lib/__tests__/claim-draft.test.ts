import { describe, it, expect } from 'vitest';
import { buildClaimDraft, newClaimToken } from '../prospecting/claim-draft';
import { isValidClaimToken } from '../prospecting/claims';
import { SOURCING_TARGETS } from '../prospecting/targets';

const lead = {
  business_name: 'Taquizas Don Chema', category: 'FOOD_DRINKS', subcategory: 'TAQUIZA',
  municipality: 'Iztapalapa', rating: 4.7, reviews_count: 120,
};

describe('buildClaimDraft', () => {
  it('arma titulo, descripcion y precio por persona para taquiza', () => {
    const d = buildClaimDraft(lead);
    expect(d.title).toBe('Taquizas Don Chema');
    expect(d.price_unit).toBe('por persona');
    expect(d.description).toContain('Iztapalapa');
    expect(d.description).toContain('4.7★ con 120 reseñas');
    expect(d.extras.length).toBeGreaterThan(0);
  });

  it('no menciona reseñas si son muy pocas', () => {
    expect(buildClaimDraft({ ...lead, reviews_count: 1 }).description).not.toContain('reseñas');
  });

  it('todos los targets de sourcing tienen plantilla propia (no fallback)', () => {
    for (const t of SOURCING_TARGETS) {
      const d = buildClaimDraft({ ...lead, category: t.category, subcategory: t.subcategory });
      expect(d.title.startsWith('Servicio para eventos'), t.key).toBe(false);
    }
  });

  it('subcategoria desconocida usa plantilla generica', () => {
    const d = buildClaimDraft({ ...lead, subcategory: 'OTRA' });
    expect(d.title.startsWith('Servicio para eventos')).toBe(true);
    expect(d.extras).toEqual([]);
  });

  it('las keys de extras son unicas por plantilla', () => {
    for (const t of SOURCING_TARGETS) {
      const keys = buildClaimDraft({ ...lead, subcategory: t.subcategory }).extras.map(e => e.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});

describe('claim token', () => {
  it('genera tokens validos y distintos', () => {
    const a = newClaimToken();
    const b = newClaimToken();
    expect(isValidClaimToken(a)).toBe(true);
    expect(a).not.toBe(b);
  });

  it('rechaza formatos invalidos', () => {
    expect(isValidClaimToken('')).toBe(false);
    expect(isValidClaimToken('abc')).toBe(false);
    expect(isValidClaimToken("x' OR 1=1 --------------------------")).toBe(false);
  });
  it('no repite el giro si el nombre del negocio ya lo dice', () => {
    expect(buildClaimDraft({ ...lead, subcategory: 'DJ', business_name: 'DJ para fiestas - EVO DJ' }).title).toBe('DJ para fiestas - EVO DJ');
    expect(buildClaimDraft({ ...lead, subcategory: 'TAQUIZA', business_name: 'Taquizas Doña Mary' }).title).toBe('Taquizas Doña Mary');
    expect(buildClaimDraft({ ...lead, subcategory: 'FOTOGRAFIA', business_name: 'Estudio Luz' }).title).toBe('Fotografía para tu evento · Estudio Luz');
    expect(buildClaimDraft({ ...lead, subcategory: 'DJ', business_name: 'Djembe Producciones' }).title).toBe('DJ para tu fiesta · Djembe Producciones');
  });
});
