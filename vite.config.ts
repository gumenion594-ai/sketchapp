import { defineConfig } from 'vite';

// Relative base so the same build works on GitHub Pages (/sketchapp/) and inside Tauri.
export default defineConfig({
  base: './',
  clearScreen: false,
  server: { port: 5173, strictPort: true, host: true },
  build: { target: 'es2022', outDir: 'dist' },
});
