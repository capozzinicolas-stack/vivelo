'use client';

import { createContext, useContext, useEffect, useState, useMemo, type ReactNode } from 'react';
import type { CatalogCategory, CatalogSubcategory, CatalogZone, CatalogTag, CategoryFieldDefinition } from '@/types/database';
import type { CategoryFieldConfig } from '@/data/category-fields-config';
import { getFieldsForCategory as getHardcodedFields } from '@/data/category-fields-config';
import type { LucideIcon } from 'lucide-react';
import { getIcon } from '@/lib/icon-registry';

interface CatalogContextValue {
  categories: CatalogCategory[];
  subcategories: CatalogSubcategory[];
  zones: CatalogZone[];
  tags: CatalogTag[];
  fieldDefinitions: CategoryFieldDefinition[];
  loading: boolean;
  categoryMap: Record<string, CatalogCategory>;
  subcategoryMap: Record<string, CatalogSubcategory & { parentCategory: string }>;
  getCategoryBySlug: (slug: string) => CatalogCategory | undefined;
  getSubcategoriesByCategory: (categorySlug: string) => CatalogSubcategory[];
  getTagsByCategory: (categorySlug: string) => CatalogTag[];
  getFieldsForCategory: (slug: string) => CategoryFieldConfig[];
  getZoneLabel: (slug: string) => string;
  getCategoryIcon: (slug: string) => LucideIcon;
  getSubcategoryIcon: (slug: string) => LucideIcon;
  getCategoryLabel: (slug: string) => string;
  getCategoryColor: (slug: string) => string;
  getCategoryCommissionRate: (slug: string) => number;
  refresh: () => Promise<void>;
}

const CatalogContext = createContext<CatalogContextValue | null>(null);

export function CatalogProvider({ children }: { children: ReactNode }) {
  const [categories, setCategories] = useState<CatalogCategory[]>([]);
  const [subcategories, setSubcategories] = useState<CatalogSubcategory[]>([]);
  const [zones, setZones] = useState<CatalogZone[]>([]);
  const [tags, setTags] = useState<CatalogTag[]>([]);
  const [fieldDefinitions, setFieldDefinitions] = useState<CategoryFieldDefinition[]>([]);
  const [loading, setLoading] = useState(true);

  // Cadena de promesas (setState solo en callbacks) para poder llamarla desde un effect
  const fetchCatalog = (): Promise<void> =>
    fetch('/api/admin/catalog')
    .then(async (res) => {
      if (res.ok) {
        const data = await res.json();
        setCategories(data.categories || []);
        setSubcategories(data.subcategories || []);
        setZones(data.zones || []);
        setTags(data.tags || []);

        // Fetch field definitions in parallel (non-blocking)
        try {
          const fieldsRes = await fetch('/api/admin/catalog/fields');
          if (fieldsRes.ok) {
            const fieldsData = await fieldsRes.json();
            setFieldDefinitions(fieldsData.fields || []);
          }
        } catch {
          // Field definitions fetch failure is non-critical — fallback to hardcoded
        }
      } else {
        // Fallback to static data if API fails
        const { categories: staticCats } = await import('@/data/categories');
        const { VIVELO_ZONES } = await import('@/lib/constants');
        setCategories(staticCats.map((c, i) => ({
          slug: c.value,
          label: c.label,
          description: c.description,
          icon: c.icon.displayName || 'Tag',
          color: c.color,
          sku_prefix: c.value === 'FOOD_DRINKS' ? 'FD' : c.value === 'AUDIO' ? 'AU' : c.value === 'DECORATION' ? 'DE' : c.value === 'PHOTO_VIDEO' ? 'PV' : c.value === 'STAFF' ? 'ST' : 'FU',
          sort_order: i + 1,
          is_active: true,
          commission_rate: 0.12,
        })));
        setSubcategories(staticCats.flatMap((c) =>
          c.subcategories.map((s, j) => ({
            slug: s.value,
            category_slug: c.value,
            label: s.label,
            icon: 'Tag',
            sort_order: j + 1,
            is_active: true,
          }))
        ));
        setZones(VIVELO_ZONES.map((z, i) => ({
          slug: z.slug,
          label: z.label,
          sort_order: i + 1,
          is_active: true,
        })));
      }
    })
    .catch(async () => {
      // Fallback to static data
      const { categories: staticCats } = await import('@/data/categories');
      const { VIVELO_ZONES } = await import('@/lib/constants');
      setCategories(staticCats.map((c, i) => ({
        slug: c.value,
        label: c.label,
        description: c.description,
        icon: c.icon.displayName || 'Tag',
        color: c.color,
        sku_prefix: c.value === 'FOOD_DRINKS' ? 'FD' : c.value === 'AUDIO' ? 'AU' : c.value === 'DECORATION' ? 'DE' : c.value === 'PHOTO_VIDEO' ? 'PV' : c.value === 'STAFF' ? 'ST' : 'FU',
        sort_order: i + 1,
        is_active: true,
        commission_rate: 0.12,
      })));
      setSubcategories(staticCats.flatMap((c) =>
        c.subcategories.map((s, j) => ({
          slug: s.value,
          category_slug: c.value,
          label: s.label,
          icon: 'Tag',
          sort_order: j + 1,
          is_active: true,
        }))
      ));
      setZones(VIVELO_ZONES.map((z, i) => ({
        slug: z.slug,
        label: z.label,
        sort_order: i + 1,
        is_active: true,
      })));
    })
    .finally(() => {
      setLoading(false);
    });

  useEffect(() => { fetchCatalog(); }, []);

  const categoryMap = useMemo(
    () => Object.fromEntries(categories.map(c => [c.slug, c])),
    [categories]
  );

  const subcategoryMap = useMemo(
    () => Object.fromEntries(
      subcategories.map(s => [s.slug, { ...s, parentCategory: s.category_slug }])
    ),
    [subcategories]
  );

  const getCategoryBySlug = (slug: string) => categoryMap[slug];

  const getSubcategoriesByCategory = (categorySlug: string) =>
    subcategories.filter(s => s.category_slug === categorySlug && s.is_active);

  const getTagsByCategory = (categorySlug: string) =>
    tags.filter(t => t.category_slug === categorySlug && t.is_active);

  const getZoneLabel = (slug: string) => {
    const zone = zones.find(z => z.slug === slug || z.label === slug);
    return zone?.label || slug;
  };

  const getCategoryIcon = (slug: string): LucideIcon => {
    const cat = categoryMap[slug];
    return getIcon(cat?.icon || 'Tag');
  };

  const getSubcategoryIcon = (slug: string): LucideIcon => {
    const sub = subcategoryMap[slug];
    return getIcon(sub?.icon || 'Tag');
  };

  const getCategoryLabel = (slug: string): string => {
    return categoryMap[slug]?.label || slug;
  };

  const getCategoryColor = (slug: string): string => {
    return categoryMap[slug]?.color || 'bg-gray-100 text-gray-600';
  };

  const getCategoryCommissionRate = (slug: string): number => {
    return categoryMap[slug]?.commission_rate ?? 0.12;
  };

  const getFieldsForCategory = useMemo(() => {
    // Build a map of category_slug -> CategoryFieldConfig[]
    const dbFieldsByCategory: Record<string, CategoryFieldConfig[]> = {};
    for (const def of fieldDefinitions) {
      if (!dbFieldsByCategory[def.category_slug]) {
        dbFieldsByCategory[def.category_slug] = [];
      }
      dbFieldsByCategory[def.category_slug].push({
        key: def.key,
        label: def.label,
        type: def.type,
        instruction: def.instruction,
        options: def.options?.length ? def.options : undefined,
        unit: def.unit || undefined,
        switchLabel: def.switch_label || undefined,
        numberLabel: def.number_label || undefined,
        columns: def.columns?.length ? def.columns : undefined,
        columnLabel: def.column_label || undefined,
        rows: def.rows?.length ? def.rows : undefined,
      });
    }

    return (slug: string): CategoryFieldConfig[] => {
      // If DB has fields for this category, use them
      if (dbFieldsByCategory[slug]?.length) {
        return dbFieldsByCategory[slug];
      }
      // Fallback to hardcoded fields
      return getHardcodedFields(slug);
    };
  }, [fieldDefinitions]);

  const value: CatalogContextValue = {
    categories,
    subcategories,
    zones,
    tags,
    fieldDefinitions,
    loading,
    categoryMap,
    subcategoryMap,
    getCategoryBySlug,
    getSubcategoriesByCategory,
    getTagsByCategory,
    getFieldsForCategory,
    getZoneLabel,
    getCategoryIcon,
    getSubcategoryIcon,
    getCategoryLabel,
    getCategoryColor,
    getCategoryCommissionRate,
    refresh: fetchCatalog,
  };

  return (
    <CatalogContext.Provider value={value}>
      {children}
    </CatalogContext.Provider>
  );
}

export function useCatalog() {
  const ctx = useContext(CatalogContext);
  if (!ctx) throw new Error('useCatalog must be used within CatalogProvider');
  return ctx;
}
