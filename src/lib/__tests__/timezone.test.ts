import { describe, it, expect } from 'vitest';
import { mexicoCityDateTime } from '../timezone';

describe('mexicoCityDateTime', () => {
  it('interpreta la hora como CDMX (UTC-6)', () => {
    expect(mexicoCityDateTime('2026-12-20', '18:00').toISOString()).toBe('2026-12-21T00:00:00.000Z');
  });
  it('acepta HH:MM:SS de Postgres', () => {
    expect(mexicoCityDateTime('2026-12-20', '09:30:00').toISOString()).toBe('2026-12-20T15:30:00.000Z');
  });
  it('sin hora usa medianoche local', () => {
    expect(mexicoCityDateTime('2026-12-20', null).toISOString()).toBe('2026-12-20T06:00:00.000Z');
  });
});
