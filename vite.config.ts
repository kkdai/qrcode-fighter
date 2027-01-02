import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const hasVoice =
  existsSync(resolve(__dirname, 'public/sfx/voice.mp3')) &&
  existsSync(resolve(__dirname, 'public/sfx/voice.json'));

if (!hasVoice) {
  console.warn(
    '[qrcode-fighter] public/sfx/voice.{mp3,json} not found; building without voice pack (__HAS_VOICE__=false).',
  );
}

export default defineConfig({
  define: {
    __HAS_VOICE__: JSON.stringify(hasVoice),
  },
  server: {
    proxy: {
      '/api': 'http://localhost:8080',
    },
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        viewer: resolve(__dirname, 'viewer.html'),
        guide: resolve(__dirname, 'guide.html'),
      },
    },
  },
});
