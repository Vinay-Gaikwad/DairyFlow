import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import { loadEnv } from 'vite';

const require = createRequire(import.meta.url);
const electronPackage = require('electron/package.json') as { version: string };
process.env.ELECTRON_MAJOR_VER ??= electronPackage.version.split('.')[0] ?? '';
const electronExecutable = require('electron');
if (typeof electronExecutable === 'string') process.env.ELECTRON_EXEC_PATH ??= electronExecutable;

const appDir = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(appDir, '../..');

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, repoRoot, 'VITE_');
  return {
    main: {
      plugins: [externalizeDepsPlugin()],
      define: {
        'process.env.VITE_SUPABASE_URL': JSON.stringify(env.VITE_SUPABASE_URL ?? ''),
        'process.env.VITE_CLOUDFLARE_API_BASE_URL': JSON.stringify(env.VITE_CLOUDFLARE_API_BASE_URL ?? ''),
      },
    },
    preload: { plugins: [externalizeDepsPlugin()] },
    renderer: { root: resolve(appDir, 'src/renderer'), envDir: repoRoot, plugins: [react()] },
  };
});
