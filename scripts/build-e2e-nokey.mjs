// Cross-platform wrapper for the keyless E2E bundle (`dist-e2e-nokey/`).
// Clears both TMDB credential variables in the child environment so values in
// a developer's local `.env` are never baked into the keyless test build.
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const viteBin = resolve(root, 'node_modules/vite/bin/vite.js');

const result = spawnSync(
  process.execPath,
  [viteBin, 'build', '--outDir', 'dist-e2e-nokey', '--emptyOutDir'],
  {
    cwd: root,
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_TMDB_DISABLED: 'true',
      VITE_OMDB_DISABLED: 'true',
      VITE_TMDB_KEY: '',
      VITE_TMDB_TOKEN: '',
    },
  }
);

if (result.error) throw result.error;
process.exit(result.status ?? 1);
