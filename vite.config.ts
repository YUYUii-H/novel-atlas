import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({ plugins: [react()], base: './', server: { port: 5178, strictPort: true }, build: { rollupOptions: { output: { manualChunks: { graph: ['cytoscape'], react: ['react', 'react-dom'] } } } } });
