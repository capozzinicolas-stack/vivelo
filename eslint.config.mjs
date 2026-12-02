import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

const config = [
  ...nextVitals,
  ...nextTs,
  {
    ignores: [
      '.next/**', 'node_modules/**', 'out/**', 'build/**', 'next-env.d.ts',
      'supabase/**', 'vivelo-promo-video/**', 'vivelo-video/**', 'vivelo-social-engine/**',
      'contenido-semanal-*/**', 'instagram-stories/**', 'prompts/**', 'marketing/**',
    ],
  },
];

export default config;
