import { describe, it, expect } from 'vitest';
import { pickFallbackVoice } from '@/lib/content/elevenlabs';

describe('pickFallbackVoice', () => {
  it('ignora voces que no son premade', () => {
    expect(pickFallbackVoice([{ voice_id: 'a', name: 'Lib', category: 'professional', labels: { gender: 'female' } }])).toBeNull();
  });
  it('prefiere voz femenina joven entre las premade', () => {
    const v = pickFallbackVoice([
      { voice_id: 'm', name: 'Hombre', category: 'premade', labels: { gender: 'male', age: 'young' } },
      { voice_id: 'f', name: 'Mujer', category: 'premade', labels: { gender: 'female', age: 'middle aged' } },
      { voice_id: 'fy', name: 'Joven', category: 'premade', labels: { gender: 'female', age: 'young' } },
    ]);
    expect(v?.voice_id).toBe('fy');
  });
  it('usa cualquier premade si no hay femenina', () => {
    expect(pickFallbackVoice([{ voice_id: 'm', name: 'Hombre', category: 'premade' }])?.voice_id).toBe('m');
  });
});
