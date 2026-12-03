/**
 * Borrador de servicio para "Reclama tu perfil".
 *
 * Funcion pura: a partir de un lead de Google arma un servicio listo para que
 * el proveedor solo confirme precio y extras. No inventa datos de mercado: el
 * precio es solo un valor inicial editable y se presenta como tal.
 */

export type DraftPriceUnit = 'por persona' | 'por evento' | 'por hora';

export interface DraftExtra {
  key: string;
  name: string;
  price_type: 'fixed' | 'per_person' | 'per_hour';
}

export interface ClaimDraft {
  title: string;
  description: string;
  category: string;
  subcategory: string;
  price_unit: DraftPriceUnit;
  /** Valor inicial del input de precio (editable) */
  suggested_price: number;
  min_guests: number;
  max_guests: number;
  extras: DraftExtra[];
}

interface SubcategoryTemplate {
  noun: string;
  /** Si el nombre del negocio ya dice esto, el titulo es solo el nombre (evita "DJ para tu fiesta · DJ para fiestas") */
  keyword?: RegExp;
  price_unit: DraftPriceUnit;
  suggested_price: number;
  min_guests: number;
  max_guests: number;
  pitch: string;
  extras: DraftExtra[];
}

const x = (key: string, name: string, price_type: DraftExtra['price_type'] = 'fixed'): DraftExtra => ({ key, name, price_type });

const TEMPLATES: Record<string, SubcategoryTemplate> = {
  TAQUIZA: {
    noun: 'Taquiza para tu evento', keyword: /taqu/, price_unit: 'por persona', suggested_price: 180, min_guests: 30, max_guests: 300,
    pitch: 'Taquiza de guisados con servicio en sitio para fiestas, posadas, XV años y reuniones.',
    extras: [x('tortillas', 'Tortillas hechas a mano', 'per_person'), x('aguas', 'Aguas frescas', 'per_person'), x('taquero', 'Taquero adicional'), x('postre', 'Postre', 'per_person')],
  },
  CATERING_POR_TIEMPOS: {
    noun: 'Banquete para tu evento', keyword: /banquet|catering/, price_unit: 'por persona', suggested_price: 350, min_guests: 30, max_guests: 500,
    pitch: 'Banquete por tiempos con servicio para bodas, XV años, bautizos y eventos corporativos.',
    extras: [x('meseros', 'Meseros adicionales'), x('loza', 'Loza y cristalería', 'per_person'), x('bebidas', 'Barra de bebidas', 'per_person')],
  },
  REPOSTERIA: {
    noun: 'Mesa de dulces para tu evento', keyword: /dulce|postre|reposter/, price_unit: 'por evento', suggested_price: 3500, min_guests: 20, max_guests: 300,
    pitch: 'Mesa de dulces y postres decorada para fiestas infantiles, XV años, bodas y baby showers.',
    extras: [x('pastel', 'Pastel'), x('bolsitas', 'Bolsitas de dulces', 'per_person'), x('tematica', 'Decoración temática')],
  },
  GLOBOS_BACKDROPS: {
    noun: 'Decoración con globos', keyword: /globo/, price_unit: 'por evento', suggested_price: 2500, min_guests: 1, max_guests: 500,
    pitch: 'Decoración con globos y backdrops para cumpleaños, baby showers, bautizos y eventos.',
    extras: [x('arco', 'Arco de globos'), x('backdrop', 'Backdrop personalizado'), x('letras', 'Letras o números gigantes')],
  },
  SILLAS_MESAS: {
    noun: 'Renta de sillas y mesas', keyword: /silla|mesa|mobiliario/, price_unit: 'por evento', suggested_price: 1500, min_guests: 10, max_guests: 500,
    pitch: 'Renta de sillas, mesas y mantelería con entrega y recolección para tu evento.',
    extras: [x('manteles', 'Mantelería', 'per_person'), x('cubremanteles', 'Cubremanteles'), x('loza', 'Loza', 'per_person')],
  },
  CARPAS: {
    noun: 'Renta de carpa para tu evento', keyword: /carpa/, price_unit: 'por evento', suggested_price: 3000, min_guests: 20, max_guests: 500,
    pitch: 'Renta e instalación de carpas para fiestas en jardín, patio o calle.',
    extras: [x('iluminacion', 'Iluminación'), x('pista', 'Pista de baile'), x('cortinas', 'Cortinas laterales')],
  },
  MESEROS: {
    noun: 'Meseros para tu evento', keyword: /meser/, price_unit: 'por hora', suggested_price: 250, min_guests: 10, max_guests: 500,
    pitch: 'Meseros con experiencia y uniforme para atender a tus invitados.',
    extras: [x('capitan', 'Capitán de meseros', 'per_hour'), x('loza', 'Renta de loza', 'per_person')],
  },
  BARTENDER: {
    noun: 'Bartender para tu evento', keyword: /bartender|coctel|mixolog/, price_unit: 'por hora', suggested_price: 350, min_guests: 10, max_guests: 400,
    pitch: 'Bartender con barra móvil para coctelería en fiestas, bodas y eventos.',
    extras: [x('barra', 'Barra móvil'), x('cocteles', 'Coctelería de autor', 'per_person'), x('cristaleria', 'Cristalería', 'per_person')],
  },
  DJ: {
    noun: 'DJ para tu fiesta', keyword: /\bdj\b/, price_unit: 'por evento', suggested_price: 4500, min_guests: 20, max_guests: 500,
    pitch: 'DJ con equipo de audio e iluminación para fiestas, bodas, XV años y eventos.',
    extras: [x('hora_extra', 'Hora extra', 'per_hour'), x('iluminacion', 'Iluminación robótica'), x('pista', 'Pista iluminada')],
  },
  FOTOGRAFIA: {
    noun: 'Fotografía para tu evento', keyword: /foto/, price_unit: 'por evento', suggested_price: 5000, min_guests: 1, max_guests: 500,
    pitch: 'Cobertura fotográfica de tu evento con fotos editadas en alta resolución.',
    extras: [x('hora_extra', 'Hora extra', 'per_hour'), x('album', 'Álbum impreso'), x('video', 'Video resumen')],
  },
};

const FALLBACK: SubcategoryTemplate = {
  noun: 'Servicio para eventos', price_unit: 'por evento', suggested_price: 2000, min_guests: 1, max_guests: 300,
  pitch: 'Servicio para fiestas y eventos.', extras: [],
};

export interface DraftLeadInput {
  business_name: string;
  category: string | null;
  subcategory: string | null;
  municipality: string | null;
  rating: number | null;
  reviews_count: number | null;
}

const fold = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function draftTitle(t: SubcategoryTemplate, businessName: string): string {
  const name = businessName.trim();
  const title = t.keyword && t.keyword.test(fold(name)) ? name : `${t.noun} · ${name}`;
  return title.slice(0, 120);
}

export function buildClaimDraft(lead: DraftLeadInput): ClaimDraft {
  const t = (lead.subcategory && TEMPLATES[lead.subcategory]) || FALLBACK;
  const where = lead.municipality ? ` Atendemos ${lead.municipality} y alrededores.` : '';
  const reviews = lead.rating && lead.reviews_count && lead.reviews_count >= 3
    ? ` Calificación de ${lead.rating}★ con ${lead.reviews_count} reseñas en Google.`
    : '';

  return {
    title: draftTitle(t, lead.business_name),
    description: `${t.pitch}${where}${reviews}`,
    category: lead.category || 'FOOD_DRINKS',
    subcategory: lead.subcategory || '',
    price_unit: t.price_unit,
    suggested_price: t.suggested_price,
    min_guests: t.min_guests,
    max_guests: t.max_guests,
    extras: t.extras,
  };
}

/** Texto del input de precio segun la unidad */
export function priceUnitLabel(unit: DraftPriceUnit): string {
  return unit === 'por persona' ? 'por persona' : unit === 'por hora' ? 'por hora' : 'por evento';
}

/** Token del link de reclamo: 24 bytes aleatorios en base64url (no adivinable) */
export function newClaimToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString('base64url');
}
