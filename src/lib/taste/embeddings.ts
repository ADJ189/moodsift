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

export function buildEmbeddingText(item: EmbeddingSourceItem, maxChars = 600): string {
  const parts = [
    item.title.trim(),
    item.genres.length > 0 ? item.genres.join(', ') : '',
    item.keywords && item.keywords.length > 0 ? item.keywords.slice(0, 12).join(', ') : '',
    item.overview ? item.overview.replace(/\s+/g, ' ').trim() : '',
  ].filter(Boolean);
  const text = parts.join('. ');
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

/** Blends semantic cosine score with Taste v2 raw score (shadow-safe). */
export function blendV3Score(v2RawScore: number, cosineSim: number, weight = 0.25): number {
  const clampedW = weight < 0 ? 0 : weight > 1 ? 1 : weight;
  const clampedSim = cosineSim < -1 ? -1 : cosineSim > 1 ? 1 : cosineSim;
  return v2RawScore * (1 - clampedW) + clampedSim * clampedW;
}
