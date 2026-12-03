import { describe, it, expect } from 'vitest';
import { toMexicoE164, splitWebsite } from '../prospecting/normalize';
import { scoreLead, isQualified } from '../prospecting/scoring';
import { orderedQueries, pickNextQueries, SOURCING_TARGETS, SOURCING_AREAS } from '../prospecting/targets';
import { placeToLead } from '../prospecting/sourcing';
import type { PlaceResult } from '../prospecting/places';

describe('toMexicoE164', () => {
  it('normaliza formatos comunes', () => {
    expect(toMexicoE164('55 1234 5678')).toBe('+525512345678');
    expect(toMexicoE164('+52 55 1234 5678')).toBe('+525512345678');
    expect(toMexicoE164('+52 1 55 1234 5678')).toBe('+525512345678');
    expect(toMexicoE164('(722) 123-4567')).toBe('+527221234567');
  });
  it('rechaza invalidos', () => {
    expect(toMexicoE164('')).toBeNull();
    expect(toMexicoE164(null)).toBeNull();
    expect(toMexicoE164('12345')).toBeNull();
    expect(toMexicoE164('01 800 123 4567')).toBeNull();
  });
});

describe('splitWebsite', () => {
  it('detecta instagram como sitio', () => {
    expect(splitWebsite('https://www.instagram.com/Taquizas_Lupita/')).toEqual({ website: null, instagram: 'taquizas_lupita' });
    expect(splitWebsite('https://taquizas.mx')).toEqual({ website: 'https://taquizas.mx', instagram: null });
    expect(splitWebsite('https://instagram.com/p/abc')).toEqual({ website: 'https://instagram.com/p/abc', instagram: null });
  });
});

describe('scoreLead', () => {
  const good = {
    businessName: 'Taquizas Don Pepe',
    businessStatus: 'OPERATIONAL',
    phoneE164: '+525512345678',
    rating: 4.7,
    reviewsCount: 80,
    website: 'https://x.mx',
    zone: 'ciudad-de-mexico',
    targetWeight: 18,
  };

  it('un buen lead califica', () => {
    const r = scoreLead(good);
    expect(r.discard).toBe(false);
    expect(r.score).toBe(95);
    expect(isQualified(good, r)).toBe(true);
  });

  it('sin telefono no califica aunque tenga buen score', () => {
    const s = { ...good, phoneE164: null };
    const r = scoreLead(s);
    expect(isQualified(s, r)).toBe(false);
  });

  it('fuera de zona no califica', () => {
    const s = { ...good, zone: 'puebla' };
    expect(isQualified(s, scoreLead(s))).toBe(false);
  });

  it('descarta cerrados, cadenas y tipos excluidos', () => {
    expect(scoreLead({ ...good, businessStatus: 'CLOSED_PERMANENTLY' }).discard).toBe(true);
    expect(scoreLead({ ...good, businessName: 'Walmart Coyoacán' }).discard).toBe(true);
    expect(scoreLead({ ...good, googleTypes: ['supermarket', 'store'] }).discard).toBe(true);
  });

  it('negocio nuevo con pocas resenas queda bajo el umbral', () => {
    const s = { ...good, rating: null, reviewsCount: 1, website: null, targetWeight: 6 };
    const r = scoreLead(s);
    expect(r.score).toBe(40);
    expect(isQualified(s, r)).toBe(false);
  });
});

describe('orderedQueries / pickNextQueries', () => {
  it('cubre todas las combinaciones sin repetir', () => {
    const all = orderedQueries();
    expect(all).toHaveLength(SOURCING_TARGETS.length * SOURCING_AREAS.length);
    expect(new Set(all.map(q => q.query)).size).toBe(all.length);
  });

  it('intercala categorias segun peso', () => {
    const first = orderedQueries().slice(0, 20).map(q => q.target.key);
    expect(new Set(first).size).toBeGreaterThanOrEqual(6);
    const taquiza = first.filter(k => k === 'taquiza').length;
    const carpas = first.filter(k => k === 'carpas').length;
    expect(taquiza).toBeGreaterThan(carpas);
  });

  it('salta busquedas recientes y retoma las viejas', () => {
    const now = new Date('2026-12-02T12:00:00Z');
    const [a, b] = orderedQueries();
    const last = new Map([
      [a.query, new Date('2026-11-30T12:00:00Z')],   // reciente → se salta
      [b.query, new Date('2026-09-01T12:00:00Z')],   // vieja → se repite
    ]);
    const next = pickNextQueries(last, 2, now);
    expect(next.map(q => q.query)).not.toContain(a.query);
    expect(next[0].query).toBe(b.query);
  });
});

describe('placeToLead', () => {
  const planned = orderedQueries()[0];
  const place: PlaceResult = {
    id: 'ChIJ123',
    displayName: { text: 'Taquizas Lupita' },
    formattedAddress: 'Calle 1, Coyoacán, CDMX',
    addressComponents: [
      { longText: 'Coyoacán', shortText: 'Coyoacán', types: ['sublocality_level_1'] },
      { longText: 'Ciudad de México', shortText: 'CDMX', types: ['administrative_area_level_1'] },
    ],
    nationalPhoneNumber: '55 1234 5678',
    websiteUri: 'https://instagram.com/taquizaslupita',
    rating: 4.6,
    userRatingCount: 35,
    businessStatus: 'OPERATIONAL',
    types: ['restaurant'],
  };

  it('mapea zona, telefono, IG y estado', () => {
    const lead = placeToLead(place, planned, 50);
    expect(lead.zone).toBe('ciudad-de-mexico');
    expect(lead.municipality).toBe('Coyoacán');
    expect(lead.phone_e164).toBe('+525512345678');
    expect(lead.instagram).toBe('taquizaslupita');
    expect(lead.website).toBeNull();
    expect(lead.status).toBe('qualified');
    expect(lead.category).toBe(planned.target.category);
  });

  it('Estado de Mexico se mapea a estado-de-mexico', () => {
    const lead = placeToLead({
      ...place,
      addressComponents: [
        { longText: 'Naucalpan de Juárez', shortText: 'Naucalpan', types: ['locality'] },
        { longText: 'Estado de México', shortText: 'Méx.', types: ['administrative_area_level_1'] },
      ],
    }, planned, 50);
    expect(lead.zone).toBe('estado-de-mexico');
  });

  it('no truena si Google omite types en un addressComponent', () => {
    const lead = placeToLead({
      ...place,
      addressComponents: [
        { longText: '09000', shortText: '09000' } as never,
        { longText: 'Ciudad de México', shortText: 'CDMX', types: ['administrative_area_level_1'] },
      ],
    }, planned, 50);
    expect(lead.zone).toBe('ciudad-de-mexico');
  });
});
