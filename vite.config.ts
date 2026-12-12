import { defineConfig } from 'vitest/config';

// base './' – strona działa zarówno pod kacpersen.github.io/smyczek/, jak i lokalnie
export default defineConfig({
  base: './',
  build: { outDir: 'dist', target: 'es2022' },
  test: { environment: 'jsdom', include: ['tests/**/*.test.ts'] },
});
