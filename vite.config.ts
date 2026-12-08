import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  return {
    root: fileURLToPath(new URL('./src/web', import.meta.url)),
    base: '/',
    plugins: [react()],
    define: { 'import.meta.env.VITE_BROWSER_MODE': JSON.stringify(env.VITE_BROWSER_MODE ?? 'false') },
    build: { outDir: fileURLToPath(new URL('./dist/web', import.meta.url)), emptyOutDir: true },
  };
});
