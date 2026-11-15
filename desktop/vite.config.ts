import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './', // the desktop app loads the page from a file
  plugins: [react()],
  server: { port: 5190 },
  build: { outDir: 'dist', sourcemap: true },
});
