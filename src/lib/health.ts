// src/lib/health.ts
//
// Cached runtime capability probe for Moodsift's Worker `/api/health` endpoint.
// Lets the client know whether TMDB and OMDb Worker secrets are actually
// configured at runtime (never exposing secret values), preventing doomed 503
// bursts on misconfigured deployments or forks.

export interface RuntimeHealth {
  readonly ok: boolean;
  readonly tmdbConfigured: boolean;
  readonly omdbConfigured: boolean;
  readonly seriesGraphConfigured: boolean;
}

const DEFAULT_TIMEOUT_MS = 2500;
let cached: RuntimeHealth | null = null;
let inflight: Promise<RuntimeHealth> | null = null;

export async function probeRuntimeHealth(force = false): Promise<RuntimeHealth> {
  if (!force && cached) return cached;
  if (!force && inflight) return inflight;

  const fallback: RuntimeHealth = {
    ok: false,
    tmdbConfigured: import.meta.env?.VITE_TMDB_DISABLED !== 'true',
    omdbConfigured: import.meta.env?.VITE_OMDB_DISABLED !== 'true',
    seriesGraphConfigured: true,
  };

  inflight = fetch('/api/health', {
    credentials: 'same-origin',
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  })
    .then(async (res) => {
      if (!res.ok) return fallback;
      const data = (await res.json()) as Partial<RuntimeHealth>;
      const next: RuntimeHealth = {
        ok: data.ok === true,
        tmdbConfigured: data.tmdbConfigured === true,
        omdbConfigured: data.omdbConfigured === true,
        seriesGraphConfigured: data.seriesGraphConfigured === true,
      };
      cached = next;
      return next;
    })
    .catch(() => fallback)
    .finally(() => {
      inflight = null;
    });

  return inflight;
}

export function getCachedRuntimeHealth(): RuntimeHealth | null {
  return cached;
}

/** Test seam: clears cached capability probe result. */
export function __resetHealthCacheForTests(): void {
  cached = null;
  inflight = null;
}
