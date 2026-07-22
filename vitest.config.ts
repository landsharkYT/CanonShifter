import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  define: { __CANONSHIFTER_E2E__: 'false', __CANONSHIFTER_EVIDENCE_FIXTURES__: 'false', __CANONSHIFTER_SECTIONED_GENERATION__: 'true' },
  test: {
    environment: 'jsdom',
    environmentOptions: { jsdom: { url: 'https://archiveofourown.org/' } },
    include: ['tests/**/*.test.ts']
  }
});
