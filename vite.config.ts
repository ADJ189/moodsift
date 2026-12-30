import { existsSync, readdirSync, readFileSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { sentryVitePlugin } from '@sentry/bundler-plugins/vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { modelProxyPlugin } from './worker/dev-proxy.ts';

function stripSourceMaps(dir: string): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) stripSourceMaps(full);
    else if (entry.name.endsWith('.map')) unlinkSync(full);
  }
}

function stripMapsPlugin(): Plugin {
  let outDir = 'dist';
  return {
    name: 'moodsift-strip-source-maps',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir || 'dist';
    },
    closeBundle: {
      order: 'post',
      handler() {
        stripSourceMaps(resolve(process.cwd(), outDir));
      },
    },
  };
}

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

function readDevVars(filePath: string): Record<string, string> {
  if (!existsSync(filePath)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const devVars = readDevVars(resolve(process.cwd(), '.dev.vars'));
  const pick = (...keys: string[]): string | undefined => {
    for (const k of keys) {
      const v = env[k] || devVars[k] || process.env[k];
      if (v && v.trim()) return v.trim();
    }
    return undefined;
  };
  const sentryAuthToken = env.SENTRY_AUTH_TOKEN || process.env.SENTRY_AUTH_TOKEN;
  const sentryRelease = env.VITE_SENTRY_RELEASE || process.env.VITE_SENTRY_RELEASE || `moodsift@${pkg.version}`;
  const proxySecrets = {
    TMDB_TOKEN: pick('TMDB_TOKEN', 'VITE_TMDB_TOKEN'),
    TMDB_KEY: pick('TMDB_KEY', 'VITE_TMDB_KEY'),
    OMDB_KEY: pick('OMDB_KEY', 'VITE_OMDB_KEY'),
    ALLOWED_ORIGINS: pick('ALLOWED_ORIGINS'),
  };

  return {
    // /api/* and /models/* run through the exact production Worker handlers in
    // dev and preview, keeping secrets server-side and off client bundles.
    plugins: [
      svelte(),
      modelProxyPlugin(proxySecrets),
      ...(command === 'build' && sentryAuthToken
        ? [
            sentryVitePlugin({
              org: 'adj189',
              project: 'moodsift-frontend',
              authToken: sentryAuthToken,
              release: { name: sentryRelease },
              sourcemaps: {
                filesToDeleteAfterUpload: ['./dist/**/*.map'],
              },
            }),
          ]
        : []),
      stripMapsPlugin(),
    ],
    build: {
      target: 'es2022',
      sourcemap: 'hidden',
      rollupOptions: {
        output: {
          // Keep the optional in-browser LLM module in its own chunk so it
          // never ships to users who don't opt into it.
          manualChunks(id) {
            if (id.includes('src/lib/llm.ts')) return 'llm';
            if (id.includes('src/lib/ambient.ts')) return 'ambient';
          },
        },
      },
    },
    server: {
      port: 5173,
    },
    preview: {
      port: 4173,
    },
  };
});
