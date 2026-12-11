import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    port: 5173,
    strictPort: false,
    allowedHosts: true
  },
  preview: {
    port: 4173,
    strictPort: false,
    allowedHosts: true
  }
});
