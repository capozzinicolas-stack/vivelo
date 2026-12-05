import { describe, it, expect, vi } from 'vitest';
vi.mock('@/providers/auth-provider', () => ({ useAuthContext: () => ({}) }));
import { adminNavGroups, isNavActive } from '@/components/admin/admin-sidebar';
import { ADMIN_LEVEL_CONFIG } from '@/lib/constants';

const hrefs = adminNavGroups.flatMap(g => g.items.map(i => i.href));

describe('menu del admin', () => {
  it('no repite paginas y ya no lleva Banners ni Mi Perfil', () => {
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(hrefs).not.toContain('/dashboard/banners');
    expect(hrefs).not.toContain('/dashboard/perfil');
  });
  it('marca activa la pagina y sus subpaginas, con o sin /admin-portal', () => {
    expect(isNavActive('/admin-portal/dashboard/servicios/abc/editar', '/dashboard/servicios')).toBe(true);
    expect(isNavActive('/dashboard/inbox', '/dashboard/inbox')).toBe(true);
    expect(isNavActive('/dashboard/inbox', '/dashboard')).toBe(false);
    expect(isNavActive('/admin-portal/dashboard', '/dashboard')).toBe(true);
    expect(isNavActive('/dashboard/proveedores-x', '/dashboard/proveedores')).toBe(false);
  });
  it('cada rol limitado sigue viendo sus secciones (salvo perfil y banners, que se movieron)', () => {
    for (const [level, cfg] of Object.entries(ADMIN_LEVEL_CONFIG)) {
      if (cfg.allowedSections.includes('*')) continue;
      const missing = cfg.allowedSections.filter(s => !['/dashboard/perfil', '/dashboard/banners'].includes(s) && !hrefs.includes(s));
      expect(missing, level).toEqual([]);
    }
  });
});
