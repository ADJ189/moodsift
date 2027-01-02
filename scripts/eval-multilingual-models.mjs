#!/usr/bin/env node
/**
 * scripts/eval-multilingual-models.mjs — Offline evaluation matrix comparing
 * English-only baseline (`bge-small-en-v1.5`) against multilingual embedding
 * candidates against Cloudflare Workers Static Assets' 25 MiB per-file limit,
 * mobile RAM/Data Saver budgets, IndexedDB vector size, and cross-lingual cost.
 *
 * Zero network calls; Node 26 strip-only safe.
 */
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

export const CF_WORKERS_MAX_ASSET_MIB = 25;

export const CANDIDATE_MODELS = [
  {
    id: 'Xenova/bge-small-en-v1.5',
    languages: 'English only (1)',
    dims: 384,
    quantizedWeightsMb: 33.4,
    tokenizerMb: 0.7,
    maxSingleFileMb: 33.4,
    license: 'MIT',
    fitsStaticAssets25MiB: false,
    crossLingualReady: false,
    recommendedRole: 'Keep as default (via /models/ proxy) paired with en-US TMDB source text',
  },
  {
    id: 'Xenova/multilingual-e5-small',
    languages: '100 languages (incl. hi, es, fr, pt, de, ja, ko, zh, ar, ta, te, bn, ml, tr, ru, id, th, pl)',
    dims: 384,
    quantizedWeightsMb: 118.0,
    tokenizerMb: 17.1,
    maxSingleFileMb: 118.0,
    license: 'MIT',
    fitsStaticAssets25MiB: false,
    crossLingualReady: true,
    recommendedRole: 'Viable ONLY as explicit opt-in /models/-relayed download on non-Data-Saver connections',
  },
  {
    id: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
    languages: '50+ languages',
    dims: 384,
    quantizedWeightsMb: 118.0,
    tokenizerMb: 17.1,
    maxSingleFileMb: 118.0,
    license: 'Apache-2.0',
    fitsStaticAssets25MiB: false,
    crossLingualReady: true,
    recommendedRole: 'Alternative Apache-2.0 opt-in /models/ candidate; same ~135 MB download penalty as e5-small',
  },
  {
    id: 'BAAI/bge-m3 (q8 estimate)',
    languages: '100+ languages (8192 ctx)',
    dims: 1024,
    quantizedWeightsMb: 570.0,
    tokenizerMb: 17.1,
    maxSingleFileMb: 570.0,
    license: 'MIT',
    fitsStaticAssets25MiB: false,
    crossLingualReady: true,
    recommendedRole: 'No-Go for browser/mobile (exceeds mobile RAM & Data Saver budget)',
  },
];

export function evaluateModelBudgets(models = CANDIDATE_MODELS) {
  return models.map((m) => {
    const totalDownloadMb = Number((m.quantizedWeightsMb + m.tokenizerMb).toFixed(1));
    const cacheKbPer1000 = Number(((1000 * m.dims * 4) / 1024).toFixed(1));
    const fitsWorkersStatic = m.maxSingleFileMb <= CF_WORKERS_MAX_ASSET_MIB;
    return {
      ...m,
      totalDownloadMb,
      cacheKbPer1000,
      fitsWorkersStatic,
      downloadMultipleVsBaseline: Number((totalDownloadMb / 34.1).toFixed(2)),
    };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const rows = evaluateModelBudgets();
  console.log('Model                                          | Dims | Weights | Tok   | Total  | vs Base | CF 25MiB | IDB/1k');
  console.log('-----------------------------------------------|------|---------|-------|--------|---------|----------|--------');
  for (const r of rows) {
    console.log(
      `${r.id.padEnd(46)} | ${String(r.dims).padStart(4)} | ${String(r.quantizedWeightsMb).padStart(5)}MB | ${String(r.tokenizerMb).padStart(3)}MB | ${String(r.totalDownloadMb).padStart(5)}MB | ${String(r.downloadMultipleVsBaseline).padStart(6)}x | ${String(r.fitsWorkersStatic ? 'YES' : 'NO').padStart(8)} | ${r.cacheKbPer1000}KB`
    );
  }
  console.log('\nDecision: Option (A) — Keep English-locked bge-small-en-v1.5 (~34.1 MB) + getEnglishEmbeddingSource() by default.');
  console.log('Option (B) opt-in /models/ relay for multilingual-e5-small (~135.1 MB) remains deferred until real multilingual demand justifies ~4x download cost.');
}
