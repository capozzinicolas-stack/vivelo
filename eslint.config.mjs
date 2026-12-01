import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

const config = [
  ...nextVitals,
  ...nextTs,
  {
    // Reglas nuevas de eslint-plugin-react-hooks v7 (React Compiler) y de Next 16.
    // Señalan patrones que ya existian y funcionan; quedan como warning para
    // irlos limpiando sin bloquear CI.
    rules: {
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/static-components': 'warn',
      'react-hooks/purity': 'warn',
      'react-hooks/immutability': 'warn',
      'react-hooks/refs': 'warn',
      '@next/next/no-html-link-for-pages': 'warn',
    },
  },
  {
    ignores: [
      '.next/**', 'node_modules/**', 'out/**', 'build/**', 'next-env.d.ts',
      'supabase/**', 'vivelo-promo-video/**', 'vivelo-video/**', 'vivelo-social-engine/**',
      'contenido-semanal-*/**', 'instagram-stories/**', 'prompts/**', 'marketing/**',
    ],
  },
];

export default config;
