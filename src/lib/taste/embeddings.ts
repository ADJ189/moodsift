// src/lib/taste/embeddings.ts
//
// Pure TypeScript foundation for Taste Engine v3 (local content embeddings).
// Zero Svelte imports, zero runtime downloads, Node 26 strip-only safe.
//
// Uses `Xenova/bge-small-en-v1.5` (MIT, single-file q8 ONNX ~34.0 MB,
// 384-d unit-normalized vectors, 512 context tokens — +5.9 MTEB over
// all-MiniLM-L6-v2) pinned to an exact 40-char commit SHA.
// Runtime loading stays strictly opt-in behind the same-origin `/models/`
// SHA-256 relay and is never invoked automatically in Lightweight mode.

export const EMBEDDING_MODEL = {
  family: 'bge-small-en-v1.5',
  label: 'bge-small-en-v1.5',
  repo: 'Xenova/bge-small-en-v1.5',
  revision: 'ea104dacec62c0de699686887e3f920caeb4f3e3',
  dtype: 'q8' as const,
  approxMb: 34,
  dims: 384,
  maxTokens: 512,
  license: 'MIT',
} as const;

export interface EmbeddingSourceItem {
  readonly key: string;
  readonly title: string;
  readonly genres: readonly string[];
  readonly keywords?: readonly string[];
  readonly overview?: string;
}

export interface RatedEmbedding {
  readonly key: string;
  readonly title: string;
  readonly rating: number;
  readonly vector: Float32Array | Float64Array;
}

export const EMBEDDING_TEXT_VERSION = 1;

export type EmbeddingTextTemplate = 'full' | 'overview-only' | 'genres-overview' | 'no-title';

export function buildEmbeddingText(
  item: EmbeddingSourceItem,
  maxChars = 600,
  template: EmbeddingTextTemplate = 'full'
): string {
  const title = item.title.trim();
  const genres = item.genres.length > 0 ? item.genres.join(', ') : '';
  const keywords = item.keywords && item.keywords.length > 0 ? item.keywords.slice(0, 12).join(', ') : '';
  const overview = item.overview ? item.overview.replace(/\s+/g, ' ').trim() : '';
  const parts =
    template === 'overview-only'
      ? [overview]
      : template === 'genres-overview'
        ? [title, genres, overview]
        : template === 'no-title'
          ? [genres, keywords, overview]
          : [title, genres, keywords, overview];
  const text = parts.filter(Boolean).join('. ');
  return text.length > maxChars ? text.slice(0, maxChars).trim() : text;
}

export function cosineSimilarity(
  a: ArrayLike<number>,
  b: ArrayLike<number>
): number {
  const dims = Math.min(a.length, b.length);
  if (dims === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < dims; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom <= 1e-9) return 0;
  const raw = dot / denom;
  return raw < -1 ? -1 : raw > 1 ? 1 : raw;
}

/** Pure-TS fallback matching `moodsift_cosine_batch` in `crates/moodsift-core`. */
export function cosineBatchTs(
  nItems: number,
  dims: number,
  matrix: Float64Array,
  query: Float64Array
): Float64Array {
  const out = new Float64Array(nItems);
  let qNormSq = 0;
  for (let d = 0; d < dims; d++) {
    const qv = query[d] ?? 0;
    qNormSq += qv * qv;
  }
  const qNorm = Math.sqrt(qNormSq);
  if (qNorm <= 1e-9) return out;

  for (let i = 0; i < nItems; i++) {
    const offset = i * dims;
    let dot = 0;
    let rNormSq = 0;
    for (let d = 0; d < dims; d++) {
      const rv = matrix[offset + d] ?? 0;
      dot += rv * (query[d] ?? 0);
      rNormSq += rv * rv;
    }
    const rNorm = Math.sqrt(rNormSq);
    if (rNorm > 1e-9) {
      const raw = dot / (rNorm * qNorm);
      out[i] = raw < -1 ? -1 : raw > 1 ? 1 : raw;
    }
  }
  return out;
}

/** Builds a rating-weighted average vector over liked titles (rating >= 4). */
export function buildProfileVector(
  rated: readonly RatedEmbedding[],
  dims: number
): Float64Array | null {
  const acc = new Float64Array(dims);
  let totalWeight = 0;
  for (const r of rated) {
    if (r.rating < 4 || r.vector.length < dims) continue;
    const weight = r.rating >= 5 ? 1.5 : 1.0;
    for (let d = 0; d < dims; d++) {
      acc[d] = (acc[d] ?? 0) + (r.vector[d] ?? 0) * weight;
    }
    totalWeight += weight;
  }
  if (totalWeight === 0) return null;
  for (let d = 0; d < dims; d++) {
    acc[d] = (acc[d] ?? 0) / totalWeight;
  }
  return acc;
}

/** Explains a v3 match via top-2 nearest liked titles in embedding space. */
export function explainNearestLiked(
  candidateVector: ArrayLike<number>,
  liked: readonly RatedEmbedding[],
  limit = 2
): string[] {
  const ranked = liked
    .filter((l) => l.rating >= 4)
    .map((l) => ({ title: l.title, sim: cosineSimilarity(candidateVector, l.vector) }))
    .filter((x) => x.sim > 0.25)
    .sort((a, b) => b.sim - a.sim)
    .slice(0, limit);
  if (ranked.length === 0) return [];
  if (ranked.length === 1) return [`Close to ${ranked[0]!.title} you rated highly`];
  return [`Close to ${ranked[0]!.title} and ${ranked[1]!.title} you rated highly`];
}

/** Blends semantic score with Taste v2 score (shadow-safe).
 * Set `clampSim` to `false` for unbounded normalized z-scores while keeping
 * raw cosine inputs clamped to `[-1, 1]`. */
export function blendV3Score(
  v2RawScore: number,
  semanticScore: number,
  weight = 0.25,
  clampSim = true
): number {
  const clampedW = weight < 0 ? 0 : weight > 1 ? 1 : weight;
  const sim = clampSim
    ? semanticScore < -1
      ? -1
      : semanticScore > 1
        ? 1
        : semanticScore
    : semanticScore;
  return v2RawScore * (1 - clampedW) + sim * clampedW;
}

const EPS = 1e-12;

/** Pure-TS fallback matching `moodsift_zscore_batch` (ABI v5). */
export function zscoreBatchTs(values: ArrayLike<number>): Float64Array {
  const n = values.length;
  const out = new Float64Array(n);
  if (n === 0) return out;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < n; i++) {
    const v = values[i] ?? Number.NaN;
    if (Number.isFinite(v)) {
      sum += v;
      count += 1;
    }
  }
  if (count <= 1) return out;
  const mean = sum / count;
  let varSum = 0;
  for (let i = 0; i < n; i++) {
    const v = values[i] ?? Number.NaN;
    if (Number.isFinite(v)) {
      const d = v - mean;
      varSum += d * d;
    }
  }
  const std = Math.sqrt(varSum / count);
  if (std <= 1e-9 || !Number.isFinite(std)) return out;
  for (let i = 0; i < n; i++) {
    const v = values[i] ?? Number.NaN;
    out[i] = Number.isFinite(v) ? (v - mean) / std : 0;
  }
  return out;
}

/** Pure-TS fallback matching `moodsift_rank_norm_batch` (ABI v5). */
export function rankNormBatchTs(values: ArrayLike<number>): Float64Array {
  const n = values.length;
  const out = new Float64Array(n);
  if (n === 0) return out;
  if (n === 1) {
    out[0] = Number.isFinite(values[0] ?? Number.NaN) ? 0.5 : 0;
    return out;
  }
  const order: number[] = [];
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(values[i] ?? Number.NaN)) order.push(i);
  }
  const m = order.length;
  if (m === 0) return out;
  if (m === 1) {
    out[order[0]!] = 0.5;
    return out;
  }
  order.sort((a, b) => {
    const va = values[a]!;
    const vb = values[b]!;
    return va !== vb ? va - vb : a - b;
  });
  const denom = m - 1;
  let i = 0;
  while (i < m) {
    const vi = values[order[i]!]!;
    let j = i + 1;
    while (j < m && Math.abs(values[order[j]!]! - vi) <= EPS) j += 1;
    const avgRank = ((i + j - 1) * 0.5) / denom;
    for (let k = i; k < j; k++) out[order[k]!] = avgRank;
    i = j;
  }
  return out;
}

/** Pure-TS fallback matching `moodsift_rocchio_centroid` (ABI v5). */
export function rocchioCentroidTs(
  nItems: number,
  dims: number,
  matrix: Float64Array,
  posWeights: Float64Array,
  negWeights: Float64Array,
  negScale: number
): Float64Array {
  const out = new Float64Array(dims);
  if (nItems <= 0 || dims <= 0) return out;
  let posSum = 0;
  let negSum = 0;
  for (let i = 0; i < nItems; i++) {
    const pw = posWeights[i] ?? 0;
    const nw = negWeights[i] ?? 0;
    if (Number.isFinite(pw) && pw > 0) posSum += pw;
    if (Number.isFinite(nw) && nw > 0) negSum += nw;
  }
  if (posSum <= EPS) return out;
  const safeNeg = Number.isFinite(negScale) && negScale > 0 ? negScale : 0;
  const posAcc = new Float64Array(dims);
  const negAcc = new Float64Array(dims);
  for (let i = 0; i < nItems; i++) {
    const off = i * dims;
    const pw = posWeights[i] ?? 0;
    const nw = negWeights[i] ?? 0;
    if (Number.isFinite(pw) && pw > 0) {
      for (let d = 0; d < dims; d++) {
        const rv = matrix[off + d] ?? 0;
        if (Number.isFinite(rv)) posAcc[d] = (posAcc[d] ?? 0) + rv * pw;
      }
    }
    if (safeNeg > 0 && Number.isFinite(nw) && nw > 0) {
      for (let d = 0; d < dims; d++) {
        const rv = matrix[off + d] ?? 0;
        if (Number.isFinite(rv)) negAcc[d] = (negAcc[d] ?? 0) + rv * nw;
      }
    }
  }
  for (let d = 0; d < dims; d++) {
    const p = (posAcc[d] ?? 0) / posSum;
    const n = negSum > EPS && safeNeg > 0 ? safeNeg * ((negAcc[d] ?? 0) / negSum) : 0;
    out[d] = p - n;
  }
  return out;
}

/** Pure-TS fallback matching `moodsift_multi_interest_max_sim` (ABI v5). */
export function multiInterestMaxSimTs(
  nCands: number,
  nLiked: number,
  dims: number,
  candMatrix: Float64Array,
  likedMatrix: Float64Array,
  likedWeights: Float64Array,
  topK = 3
): Float64Array {
  const out = new Float64Array(nCands);
  if (nCands <= 0 || nLiked <= 0 || dims <= 0 || topK <= 0) return out;
  const likedNorms = new Float64Array(nLiked);
  for (let j = 0; j < nLiked; j++) {
    let s = 0;
    const off = j * dims;
    for (let d = 0; d < dims; d++) {
      const v = likedMatrix[off + d] ?? 0;
      s += v * v;
    }
    likedNorms[j] = Math.sqrt(s);
  }
  for (let i = 0; i < nCands; i++) {
    const coff = i * dims;
    let cSq = 0;
    for (let d = 0; d < dims; d++) {
      const v = candMatrix[coff + d] ?? 0;
      cSq += v * v;
    }
    const cNorm = Math.sqrt(cSq);
    if (cNorm <= 1e-9) continue;
    const sims: { sim: number; w: number }[] = [];
    for (let j = 0; j < nLiked; j++) {
      const lNorm = likedNorms[j] ?? 0;
      const lw = likedWeights[j] ?? 0;
      if (lNorm <= 1e-9 || !Number.isFinite(lw) || lw <= 0) continue;
      const loff = j * dims;
      let dot = 0;
      for (let d = 0; d < dims; d++) dot += (candMatrix[coff + d] ?? 0) * (likedMatrix[loff + d] ?? 0);
      const raw = dot / (cNorm * lNorm);
      sims.push({ sim: raw < -1 ? -1 : raw > 1 ? 1 : raw, w: lw });
    }
    if (sims.length === 0) continue;
    sims.sort((a, b) => b.sim - a.sim);
    const take = Math.min(topK, sims.length);
    let num = 0;
    let den = 0;
    for (let k = 0; k < take; k++) {
      num += sims[k]!.sim * sims[k]!.w;
      den += sims[k]!.w;
    }
    out[i] = den > EPS ? num / den : 0;
  }
  return out;
}

/** Pure-TS fallback matching `moodsift_mmr_select` (ABI v5). */
export function mmrSelectTs(
  nItems: number,
  dims: number,
  scores: Float64Array,
  matrix: Float64Array,
  lambda = 0.78,
  selectK = nItems
): Uint32Array {
  const target = Math.max(0, Math.min(nItems, selectK));
  if (target === 0 || dims <= 0) return new Uint32Array(0);
  const lam = Number.isFinite(lambda) ? Math.max(0, Math.min(1, lambda)) : 0.78;
  const oneMinus = 1 - lam;
  const norms = new Float64Array(nItems);
  for (let i = 0; i < nItems; i++) {
    let s = 0;
    const off = i * dims;
    for (let d = 0; d < dims; d++) {
      const v = matrix[off + d] ?? 0;
      s += v * v;
    }
    norms[i] = Math.sqrt(s);
  }
  const chosen = new Uint8Array(nItems);
  const maxSims = new Float64Array(nItems);
  const out = new Uint32Array(target);
  let lastIdx = -1;
  for (let count = 0; count < target; count++) {
    if (lastIdx >= 0 && (norms[lastIdx] ?? 0) > 1e-9) {
      const pOff = lastIdx * dims;
      const pNorm = norms[lastIdx]!;
      for (let i = 0; i < nItems; i++) {
        if (chosen[i] || (norms[i] ?? 0) <= 1e-9) continue;
        const off = i * dims;
        let dot = 0;
        for (let d = 0; d < dims; d++) dot += (matrix[off + d] ?? 0) * (matrix[pOff + d] ?? 0);
        const sim = Math.max(0, Math.min(1, dot / (norms[i]! * pNorm)));
        if (sim > (maxSims[i] ?? 0)) maxSims[i] = sim;
      }
    }
    let bestIdx = -1;
    let bestVal = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < nItems; i++) {
      if (chosen[i]) continue;
      const base = Number.isFinite(scores[i] ?? Number.NaN) ? scores[i]! : 0;
      const mmr = lastIdx < 0 ? base : lam * base - oneMinus * (maxSims[i] ?? 0);
      if (bestIdx < 0 || mmr > bestVal + EPS || (Math.abs(mmr - bestVal) <= EPS && i < bestIdx)) {
        bestVal = mmr;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) return out.slice(0, count);
    chosen[bestIdx] = 1;
    out[count] = bestIdx;
    lastIdx = bestIdx;
  }
  return out;
}

/** Adaptive Taste v3 blend weight driven by profile size & within-genre rating variance.
 * Genre-loyalists stay closer to v2 (~0.18); nuanced/polarized critics shift up toward 0.40. */
export function computeAdaptiveBlendWeight(
  ratings: readonly { key: string; value: number }[],
  genresByKey: ReadonlyMap<string, readonly string[]>,
  baseMax = 0.4
): number {
  if (ratings.length < 4) return 0;
  const byGenre = new Map<string, number[]>();
  for (const r of ratings) {
    const gs = genresByKey.get(r.key);
    if (!gs || gs.length === 0) continue;
    for (const g of gs) {
      const list = byGenre.get(g) ?? [];
      list.push(r.value);
      byGenre.set(g, list);
    }
  }
  let varSum = 0;
  let varCount = 0;
  for (const vals of byGenre.values()) {
    if (vals.length < 2) continue;
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const v = vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length;
    varSum += v;
    varCount += 1;
  }
  const avgWithinVar = varCount > 0 ? varSum / varCount : 0.8;
  // Normalize variance in [0..2.25] -> [0..1]
  const nuanceFactor = Math.max(0, Math.min(1, avgWithinVar / 1.8));
  const confidenceFactor = Math.max(0, Math.min(1, ratings.length / 20));
  return Math.max(0.12, Math.min(baseMax, 0.14 + nuanceFactor * 0.22 + confidenceFactor * 0.06));
}

/** Calibrates a normalized/blended Taste v3 score to honest [1..99] matchPct. */
export function calibrateMatchV3(score: number, mode: 'raw' | 'zscore' | 'rank' = 'zscore'): number {
  if (!Number.isFinite(score)) return 50;
  if (mode === 'rank') {
    const clamped = Math.max(0, Math.min(1, score));
    return Math.max(1, Math.min(99, Math.round(clamped * 98 + 1)));
  }
  const slope = mode === 'zscore' ? 0.95 : 3.2;
  const center = mode === 'zscore' ? 0 : 0.22;
  const sig = 1 / (1 + Math.exp(-slope * (score - center)));
  return Math.max(1, Math.min(99, Math.round(sig * 98 + 1)));
}
