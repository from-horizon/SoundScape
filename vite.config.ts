import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: 'public-soundscape',
  server: { watch: { ignored: ['**/work/**', '**/outputs/**', '**/public/prerender/**'] } },
});
