import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/** The owner's bill viewer: a static site that reads the online copy of bills from Supabase. */
export default defineConfig({
  root: __dirname,
  envDir: __dirname,
  base: './',
  resolve: { alias: { '@shared': resolve(__dirname, '../src/shared') } },
  plugins: [react()],
  server: { port: 5180, strictPort: true },
  preview: { port: 5181, strictPort: true },
  build: { outDir: resolve(__dirname, '../dist/web'), emptyOutDir: true },
});
