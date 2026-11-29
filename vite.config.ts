import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

export default defineConfig({
  root: path.resolve(__dirname, 'client'),
  plugins: [react(), tailwindcss()],
  build: {
    outDir: path.resolve(__dirname, 'dist-client'),
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    // xfwd: il server vede il vero indirizzo del browser (con TRUST_PROXY=loopback nello script dev),
    // così i browser della LAN che passano dal proxy di Vite non contano come loopback.
    proxy: {
      '/api': { target: 'http://127.0.0.1:3001', xfwd: true },
      '/generated': { target: 'http://127.0.0.1:3001', xfwd: true },
      '/audio': { target: 'http://127.0.0.1:3001', xfwd: true },
      '/socket.io': {
        target: 'http://127.0.0.1:3001',
        ws: true,
        xfwd: true,
      },
    },
  },
});
