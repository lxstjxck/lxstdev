import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://dev.lxst.online',
  output: 'static',
  build: { inlineStylesheets: 'never' },
  vite: { build: { assetsInlineLimit: 0 } }
});
