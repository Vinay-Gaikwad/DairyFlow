import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import { loadEnv } from 'vite';

const require = createRequire(import.meta.url);
const electronPackage = require('electron/package.json') as { version: string };
process.env.ELECTRON_MAJOR_VER ??= electronPackage.version.split('.')[0] ?? '';
const electronExecutable = require('electron');
if (typeof electronExecutable === 'string') process.env.ELECTRON_EXEC_PATH ??= electronExecutable;

const appDir = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(appDir, '../..');
const workspaceDependencies = [
  '@dairyflow/auth',
  '@dairyflow/database',
  '@dairyflow/domain',
  '@dairyflow/printing',
  '@dairyflow/shared',
  '@dairyflow/sync-engine',
  '@dairyflow/types',
  '@dairyflow/utils',
  '@dairyflow/validation',
];

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, repoRoot, 'VITE_');
  return {
    main: {
      build: {
        externalizeDeps: { exclude: workspaceDependencies },
      },
      define: {
        'process.env.VITE_SUPABASE_URL': JSON.stringify(env.VITE_SUPABASE_URL ?? ''),
        'process.env.VITE_CLOUDFLARE_API_BASE_URL': JSON.stringify(env.VITE_CLOUDFLARE_API_BASE_URL ?? ''),
      },
    },
    preload: {
      build: {
        rollupOptions: {
          input: {
            index: resolve(appDir, 'src/preload/index.ts'),
            'gayatri-print': resolve(appDir, 'src/preload/gayatri-print.ts'),
          },
          output: {
            format: 'cjs',
            entryFileNames: '[name].cjs',
          },
        },
      },
    },
    renderer: {
      root: resolve(appDir, 'src/renderer'),
      envDir: repoRoot,
      publicDir: resolve(repoRoot, 'packages/gayatri-frontend/assets'),
      plugins: [react()],
    },
  };
});
