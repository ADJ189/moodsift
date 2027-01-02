// src/lib/taste/reference-v2.ts
//
// Taste Engine v2 TypeScript reference implementation (shadow + WASM fallback).
// Implements:
//   - Two-vector user model: long-term taste (Rocchio + recency decay) vs session intent
//   - Era as a HARD filter (never a soft nudge)
//   - MMR diversity re-ranking
//   - Seeded, deterministic, labelled exploration slice (~2 of 24 picks)
//   - Strict composite media-key deduplication (`movie:123` / `tv:123`)
//
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

import { yearMatchesEra } from '../content-filters.ts';
import { keyOf } from '../media-key.ts';
import type { QuizAnswers } from '../types.ts';
import { extractFeatureVectorWithMeta, genreIndex } from './features.ts';
import {
  DEFAULT_EXPLORATION_COUNT,
  DEFAULT_SLICE_SIZE,
  EXPANDED_GENRES,
  type RichCatalogItem,
  type ScoredV2Item,
  type TasteFeatureVector,
  type TasteUserContext,
} from './spec.ts';

const HALF_LIFE_MS = 180 * 24 * 60 * 60 * 1000; // 180 days exponential decay
const FLOAT_EPS = 1e-12;
const GENRE_DIM = EXPANDED_GENRES.length;

function compareKeys(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function vectorNorm(v: Float64Array): number {
  let sum = 0;
  for (let i = 0; i < GENRE_DIM; i++) {
    const val = v[i]!;
    sum += val * val;
  }
  return Math.sqrt(sum);
}

function dot(a: Float64Array, b: Float64Array): number {
  let sum = 0;
  for (let i = 0; i < GENRE_DIM; i++) sum += a[i]! * b[i]!;
  return sum;
}

/** Deterministic mulberry32 hash/PRNG for reproducible exploration selection. */
export function seededHash(seed: number, input: string): number {
  let h = Math.trunc(seed) ^ 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const QUIZ_MOOD_MAP: Readonly<Record<string, readonly string[]>> = {
  thriller: ['thriller', 'mystery', 'crime'],
  comedy: ['comedy', 'sitcom'],
  drama: ['drama', 'history', 'romance'],
  scifi: ['scifi', 'fantasy'],
  horror: ['horror', 'thriller'],
  adventure: ['adventure', 'action', 'fantasy'],
  anime: ['anime', 'animation'],
  cartoon: ['cartoon', 'animation', 'family'],
  sitcom: ['sitcom', 'comedy'],
  romance: ['romance', 'drama'],
  fantasy: ['fantasy', 'adventure'],
  crime: ['crime', 'mystery', 'thriller'],
  true_story: ['documentary', 'history', 'drama'],
  standup: ['comedy'],
  superhero: ['action', 'scifi', 'adventure'],
  reality: ['documentary', 'comedy'],
  documentary: ['documentary', 'history'],
  family: ['family', 'animation', 'adventure'],
};

const COMPANY_GENRE_BOOST: Readonly<Record<string, { boost: readonly string[]; penalty: readonly string[] }>> = {
  family: { boost: ['family', 'animation', 'adventure', 'comedy'], penalty: ['horror', 'crime'] },
  young_kids: { boost: ['family', 'animation', 'cartoon', 'adventure'], penalty: ['horror', 'crime', 'thriller'] },
  teens: { boost: ['adventure', 'scifi', 'fantasy', 'action', 'comedy'], penalty: ['horror'] },
  parents: { boost: ['drama', 'comedy', 'history', 'documentary'], penalty: [] },
  date: { boost: ['romance', 'comedy', 'drama'], penalty: [] },
  friends: { boost: ['comedy', 'action', 'scifi', 'thriller'], penalty: [] },
  solo: { boost: ['drama', 'mystery', 'scifi', 'documentary'], penalty: [] },
};

const VIBE_GENRE_BOOST: Readonly<Record<string, { boost: readonly string[]; penalty: readonly string[] }>> = {
  dark: { boost: ['horror', 'thriller', 'crime', 'mystery'], penalty: ['family', 'cartoon', 'sitcom'] },
  light: { boost: ['comedy', 'sitcom', 'cartoon', 'family'], penalty: ['horror'] },
  intellectual: { boost: ['drama', 'documentary', 'mystery', 'scifi', 'history'], penalty: [] },
  feelgood: { boost: ['comedy', 'family', 'romance', 'adventure', 'music'], penalty: ['horror'] },
  epic: { boost: ['adventure', 'scifi', 'fantasy', 'war', 'action'], penalty: [] },
};

export function buildSessionVector(quiz: QuizAnswers, spaceIntent?: TasteUserContext['spaceIntent']): Float64Array {
  const vec = new Float64Array(EXPANDED_GENRES.length);
  const add = (genre: string, weight: number) => {
    const idx = genreIndex(genre);
    if (idx !== undefined) vec[idx] = (vec[idx] ?? 0) + weight;
  };

  if (quiz.mood && QUIZ_MOOD_MAP[quiz.mood]) {
    const mapped = QUIZ_MOOD_MAP[quiz.mood]!;
    mapped.forEach((g, i) => add(g, i === 0 ? 1.4 : 0.75));
  }
  if (quiz.vibe && VIBE_GENRE_BOOST[quiz.vibe]) {
    const { boost, penalty } = VIBE_GENRE_BOOST[quiz.vibe]!;
    for (const g of boost) add(g, 0.5);
    for (const g of penalty) add(g, -0.55);
  }
  if (quiz.company && COMPANY_GENRE_BOOST[quiz.company]) {
    const { boost, penalty } = COMPANY_GENRE_BOOST[quiz.company]!;
    for (const g of boost) add(g, 0.55);
    for (const g of penalty) add(g, -0.7);
  }
  if (spaceIntent?.boostedGenres) {
    for (const g of spaceIntent.boostedGenres) add(g, 0.8);
  }
  if (spaceIntent?.penalizedGenres) {
    for (const g of spaceIntent.penalizedGenres) add(g, -0.9);
  }
  return vec;
}

export interface LongTermProfile {
  genreWeights: Float64Array;
  confidence: number; // [0, 1]
  likedPeople: Set<number>;
  likedDirectors: Set<number>;
  likedActors: Set<number>;
  likedKeywords: Set<string>;
}

/** Default ABI v6 scoring weights (director > actor, keywords active, metadata terms off until Wave 6 ablations). */
export const DEFAULT_V2_WEIGHTS = {
  keywordWeight: 0.22,
  directorWeight: 0.28,
  actorWeight: 0.14,
  decadeWeight: 0,
  runtimeWeight: 0,
  popularityWeight: 0,
} as const;

function normalizeKeyword(raw: string): string {
  return raw.toLowerCase().trim();
}

/** Computes Jaccard-like overlap of normalized candidate keywords against liked keywords, bounded `[0, 1]`. */
function keywordOverlap(candKeywords: readonly string[] | undefined, likedKeywords: ReadonlySet<string>): number {
  if (!Array.isArray(candKeywords) || candKeywords.length === 0 || likedKeywords.size === 0) return 0;
  let hits = 0;
  const seen = new Set<string>();
  for (const raw of candKeywords) {
    const kw = normalizeKeyword(raw);
    if (!kw || seen.has(kw)) continue;
    seen.add(kw);
    if (likedKeywords.has(kw)) hits += 1;
  }
  if (hits === 0) return 0;
  // Normalize by min(4, candidate keyword count) so 2-3 matching tropes give strong signal.
  return Math.min(1, hits / Math.min(4, seen.size));
}

/** Rocchio-style online learning from ratings, watchlist, and dismissals.
 * Imported ratings (Letterboxd/IMDb) are downweighted (0.7) vs direct in-app ratings (1.0). */
export function buildLongTermProfile(
  itemMap: ReadonlyMap<string, { item: RichCatalogItem; vec: TasteFeatureVector }>,
  ctx: TasteUserContext
): LongTermProfile {
  const genreWeights = new Float64Array(EXPANDED_GENRES.length);
  const likedPeople = new Set<number>(ctx.favoritePeopleIds ?? []);
  const likedDirectors = new Set<number>();
  const likedActors = new Set<number>();
  const likedKeywords = new Set<string>();
  const nowMs = ctx.nowMs ?? Date.now();
  let weightSum = 0;

  for (const sig of ctx.ratings) {
    const entry = itemMap.get(sig.key);
    if (!entry) continue;
    const val = Number.isFinite(sig.value) ? Math.max(0.5, Math.min(5, sig.value)) : 3;
    const centered = (val - 3.0) / 2.0; // -1.25 .. +1.0
    const sourceW = sig.source && sig.source !== 'in-app' ? 0.7 : 1.0;
    const ageMs = sig.timestampMs && Number.isFinite(sig.timestampMs) ? Math.max(0, nowMs - sig.timestampMs) : 0;
    const decay = Math.pow(0.5, ageMs / HALF_LIFE_MS);
    const w = sourceW * decay;

    for (let i = 0; i < genreWeights.length; i++) {
      genreWeights[i] = genreWeights[i]! + centered * entry.vec.genres[i]! * w;
    }
    if (val >= 4) {
      if (Array.isArray(entry.item.directorIds)) {
        for (const pid of entry.item.directorIds) likedDirectors.add(pid);
      }
      if (Array.isArray(entry.item.actorIds)) {
        for (const pid of entry.item.actorIds) likedActors.add(pid);
      }
      if (Array.isArray(entry.item.peopleIds)) {
        for (const pid of entry.item.peopleIds) likedPeople.add(pid);
      }
      if (Array.isArray(entry.item.keywords)) {
        for (const kw of entry.item.keywords) {
          const norm = normalizeKeyword(kw);
          if (norm) likedKeywords.add(norm);
        }
      }
    }
    weightSum += w;
  }

  for (const wk of ctx.watchlistKeys ?? []) {
    const entry = itemMap.get(wk);
    if (!entry) continue;
    for (let i = 0; i < genreWeights.length; i++) {
      genreWeights[i] = genreWeights[i]! + 0.3 * entry.vec.genres[i]!;
    }
    weightSum += 0.25;
  }

  for (const dk of ctx.dismissedKeys ?? []) {
    const entry = itemMap.get(dk);
    if (!entry) continue;
    for (let i = 0; i < genreWeights.length; i++) {
      genreWeights[i] = genreWeights[i]! - 0.65 * entry.vec.genres[i]!;
    }
    weightSum += 0.35;
  }

  if (weightSum > 0) {
    const norm = Math.max(1, weightSum);
    for (let i = 0; i < genreWeights.length; i++) {
      genreWeights[i] = genreWeights[i]! / norm;
    }
  }
  const confidence = Math.max(0, Math.min(1, weightSum / 10));
  return { genreWeights, confidence, likedPeople, likedDirectors, likedActors, likedKeywords };
}

export function calibrateMatchV2(rawScore: number): number {
  if (!Number.isFinite(rawScore)) return 50;
  // Smooth monotonic logistic centered at 0.35 -> ~68%, clamped [1, 99]
  const sig = 1 / (1 + Math.exp(-3.4 * (rawScore - 0.2)));
  return Math.max(1, Math.min(99, Math.round(sig * 98 + 1)));
}

function fitFromPct(pct: number): 'strong' | 'good' | 'stretch' {
  if (pct >= 74) return 'strong';
  if (pct >= 54) return 'good';
  return 'stretch';
}

/** Main deterministic Taste Engine v2 ranker with MMR diversity & labelled exploration. */
export function rankCandidatesV2(
  candidates: readonly RichCatalogItem[],
  ctx: TasteUserContext
): ScoredV2Item[] {
  const eraFilter = ctx.spaceIntent?.eraOverride ?? ctx.quiz.era;
  const dismissed = new Set(ctx.dismissedKeys ?? []);
  const watched = new Set(ctx.watchedKeys ?? []);
  const ratedKeys = new Set(ctx.ratings.map((r) => r.key));
  const shownCounts = ctx.shownCounts;
  const sessionVec = buildSessionVector(ctx.quiz, ctx.spaceIntent);

  // Deduplicate candidates by composite media key & build feature index
  const deduped = new Map<string, { item: RichCatalogItem; vec: TasteFeatureVector; primaryGenre: string | undefined; genreNorm: number }>();
  for (const item of candidates) {
    if (!item || typeof item.id !== 'number' || !Number.isSafeInteger(item.id)) continue;
    const tmdbType: 'movie' | 'tv' = item.tmdbType === 'tv' ? 'tv' : 'movie';
    const key = keyOf({ id: item.id, tmdbType });
    if (deduped.has(key)) continue;
    const normalizedItem: RichCatalogItem = item.tmdbType === tmdbType ? item : { ...item, tmdbType };
    const { vec, primaryGenre, genreNorm } = extractFeatureVectorWithMeta(normalizedItem);
    deduped.set(key, { item: normalizedItem, vec, primaryGenre, genreNorm });
  }

  // Merge separate profileCatalog so ratings/watchlist/dismissals train the
  // profile even when excluded from the unrated discovery candidate pool.
  const profileMap = new Map(deduped);
  if (Array.isArray(ctx.profileCatalog)) {
    for (const item of ctx.profileCatalog) {
      if (!item || typeof item.id !== 'number' || !Number.isSafeInteger(item.id)) continue;
      const tmdbType: 'movie' | 'tv' = item.tmdbType === 'tv' ? 'tv' : 'movie';
      const key = keyOf({ id: item.id, tmdbType });
      if (profileMap.has(key)) continue;
      const normalizedItem: RichCatalogItem = item.tmdbType === tmdbType ? item : { ...item, tmdbType };
      const { vec, primaryGenre, genreNorm } = extractFeatureVectorWithMeta(normalizedItem);
      profileMap.set(key, { item: normalizedItem, vec, primaryGenre, genreNorm });
    }
  }

  const profile = buildLongTermProfile(profileMap, ctx);
  const sessionNorm = vectorNorm(sessionVec);
  const profileNorm = vectorNorm(profile.genreWeights);
  const useSession = sessionNorm > 1e-6;
  const useProfile = profileNorm > 1e-6 && profile.confidence > 0;

  // Score eligible candidates (era is a HARD filter; exclude rated, watched, dismissed)
  const scored: { entry: ScoredV2Item; genres: Float64Array; genreNorm: number }[] = [];
  for (const [key, { item, vec, primaryGenre, genreNorm }] of deduped) {
    if (dismissed.has(key) || ratedKeys.has(key) || watched.has(key)) continue;
    if (eraFilter && eraFilter !== 'any' && !yearMatchesEra(item.year, item.era, eraFilter)) continue;

    // Session alignment weighted higher for the current session
    const sessionScore = useSession && genreNorm > 0 ? dot(vec.genres, sessionVec) / (genreNorm * sessionNorm) : 0;
    const longTermRaw = useProfile && genreNorm > 0 ? dot(vec.genres, profile.genreWeights) / (genreNorm * profileNorm) : 0;
    const longTermScore = longTermRaw * profile.confidence;
    const qualityBonus = (vec.bayesianQuality - 0.5) * 0.7;
    // Secondary signal from OMDb (Rotten Tomatoes / Metacritic / IMDb) when OMDB_KEY is configured
    let externalBonus = 0;
    const ext = (item as { externalRatings?: { rottenTomatoes?: number; metacritic?: number; imdbRating?: number } }).externalRatings;
    if (ext) {
      const norms: number[] = [];
      if (typeof ext.rottenTomatoes === 'number' && Number.isFinite(ext.rottenTomatoes)) norms.push(ext.rottenTomatoes / 100);
      if (typeof ext.metacritic === 'number' && Number.isFinite(ext.metacritic)) norms.push(ext.metacritic / 100);
      if (typeof ext.imdbRating === 'number' && Number.isFinite(ext.imdbRating)) norms.push(ext.imdbRating / 10);
      if (norms.length > 0) {
        const avg = norms.reduce((s, v) => s + v, 0) / norms.length;
        externalBonus = (avg - 0.65) * 0.25;
      }
    }

    const weights = { ...DEFAULT_V2_WEIGHTS, ...ctx.weights };
    const directorHit =
      Array.isArray(item.directorIds) && profile.likedDirectors.size > 0 && item.directorIds.some((pid) => profile.likedDirectors.has(pid))
        ? 1
        : 0;
    const actorHit =
      Array.isArray(item.actorIds) && profile.likedActors.size > 0 && item.actorIds.some((pid) => profile.likedActors.has(pid))
        ? 1
        : 0;
    let peopleBonus = directorHit * weights.directorWeight + actorHit * weights.actorWeight;
    // Fallback when role split isn't present on legacy stored items.
    if (peopleBonus === 0 && Array.isArray(item.peopleIds) && profile.likedPeople.size > 0) {
      for (const pid of item.peopleIds) {
        if (profile.likedPeople.has(pid)) {
          peopleBonus = 0.25;
          break;
        }
      }
    }

    const kwSim = keywordOverlap(item.keywords, profile.likedKeywords);
    const keywordBonus = kwSim * weights.keywordWeight;
    const metaBonus =
      vec.decadeNorm * weights.decadeWeight +
      vec.runtimeNorm * weights.runtimeWeight +
      vec.popularityNorm * weights.popularityWeight;

    let formatBonus = 0;
    if (ctx.quiz.format === 'movie' && vec.isSeries === 0) formatBonus = 0.15;
    if ((ctx.quiz.format === 'series' || ctx.quiz.format === 'miniseries') && vec.isSeries === 1) formatBonus = 0.15;

    let langPenalty = 0;
    if (ctx.quiz.language === 'english' && item.language && item.language !== 'en') langPenalty = -0.2;
    else if (ctx.quiz.language === 'subtitles' && item.language === 'en') langPenalty = -0.1;
    else if (ctx.quiz.language && ctx.quiz.language !== 'any_lang' && item.language) {
      langPenalty = item.language === ctx.quiz.language ? 0.22 : -0.18;
    }

    let vibeBonus = 0;
    if (ctx.quiz.vibe && Array.isArray(item.vibe) && item.vibe.includes(ctx.quiz.vibe)) {
      vibeBonus = 0.18;
    }

    // Gentle YouTube-style impression fatigue (session-only memory, never persisted/uploaded)
    const shown = shownCounts?.[key] ?? 0;
    const fatiguePenalty = shown >= 2 ? -Math.min(0.18, (shown - 1) * 0.06) : 0;

    const rawScore =
      sessionScore * 0.55 +
      longTermScore * 0.35 +
      qualityBonus +
      keywordBonus +
      peopleBonus +
      metaBonus +
      externalBonus +
      formatBonus +
      langPenalty +
      vibeBonus +
      fatiguePenalty;
    const matchPct = calibrateMatchV2(rawScore);

    const reasons: string[] = [];
    if (sessionScore > 0.25 && primaryGenre) reasons.push(`Matches your ${primaryGenre} mood`);
    else if (vibeBonus > 0 && ctx.quiz.vibe) reasons.push(`Fits your ${ctx.quiz.vibe} vibe`);
    if (longTermScore > 0.12) reasons.push('Fits your past ratings');
    if (directorHit > 0) reasons.push('From a director you liked');
    else if (peopleBonus > 0) reasons.push('Features people you liked');
    if (kwSim >= 0.25) reasons.push('Shares themes you liked');
    if (vec.bayesianQuality >= 0.74 && item.voteCount >= 100) reasons.push('Well-rated by viewers');
    if (reasons.length === 0) reasons.push('Balanced pick for your filters');

    scored.push({
      entry: {
        item,
        key,
        rawScore,
        matchPct,
        fit: fitFromPct(matchPct),
        isExploration: false,
        reasons: reasons.slice(0, 3),
        evidence: {
          sessionScore,
          longTermScore,
          qualityBonus,
          diversityPenalty: 0,
          explorationBonus: 0,
        },
      },
      genres: vec.genres,
      genreNorm,
    });
  }

  // Deterministic tie-breaker: rawScore desc (epsilon-guarded), then key asc
  scored.sort((a, b) =>
    Math.abs(b.entry.rawScore - a.entry.rawScore) > FLOAT_EPS
      ? b.entry.rawScore - a.entry.rawScore
      : compareKeys(a.entry.key, b.entry.key)
  );

  // Incremental O(K * N) MMR diversity re-ranking over the pool
  const sliceSize = Math.max(1, ctx.sliceSize ?? DEFAULT_SLICE_SIZE);
  const explorationTarget = Math.min(
    Math.max(0, ctx.explorationCount ?? DEFAULT_EXPLORATION_COUNT),
    Math.floor(sliceSize / 4)
  );
  const mainTarget = Math.min(sliceSize - explorationTarget, scored.length);
  const lambda = 0.78;
  const oneMinusLambda = 1 - lambda;
  const selected: ScoredV2Item[] = [];
  const remaining = scored;
  if (ctx.disableMmr) {
    for (let i = 0; i < mainTarget; i++) selected.push(remaining.shift()!.entry);
  } else {
    const maxSims = new Float64Array(remaining.length);
    let lastGenres: Float64Array | null = null;
    let lastNorm = 0;

    while (selected.length < mainTarget && remaining.length > 0) {
      let bestIdx = 0;
      if (lastGenres !== null) {
        let bestMmr = -Infinity;
        let bestMaxSim = 0;
        for (let i = 0; i < remaining.length; i++) {
          const cand = remaining[i]!;
          let maxSim = maxSims[i]!;
          if (lastNorm > 0 && cand.genreNorm > 0) {
            const sim = dot(cand.genres, lastGenres) / (cand.genreNorm * lastNorm);
            if (sim > maxSim) {
              maxSim = sim;
              maxSims[i] = sim;
            }
          }
          const mmr = lambda * cand.entry.rawScore - oneMinusLambda * maxSim;
          const isTie = Number.isFinite(bestMmr) && Math.abs(mmr - bestMmr) <= FLOAT_EPS;
          if (mmr > bestMmr + FLOAT_EPS || (isTie && cand.entry.key < remaining[bestIdx]!.entry.key)) {
            bestMmr = mmr;
            bestIdx = i;
            bestMaxSim = maxSim;
          }
        }
        remaining[bestIdx]!.entry.evidence.diversityPenalty = oneMinusLambda * bestMaxSim;
      }

      const chosen = remaining[bestIdx]!;
      selected.push(chosen.entry);
      lastGenres = chosen.genres;
      lastNorm = chosen.genreNorm;

      const lastIdx = remaining.length - 1;
      if (bestIdx !== lastIdx) {
        remaining[bestIdx] = remaining[lastIdx]!;
        maxSims[bestIdx] = maxSims[lastIdx]!;
      }
      remaining.pop();
    }
  }

  // Seeded, deterministic, explicitly labelled exploration slice (~2 of 24)
  if (explorationTarget > 0 && remaining.length > 0) {
    const seed = ctx.sessionSeed ?? 42;
    const candidatesExplore = remaining
      .filter((r) => r.entry.item.voteCount >= 50)
      .map((r) => ({
        entry: r.entry,
        score: r.entry.evidence.qualityBonus + seededHash(seed, r.entry.key) * 0.35,
      }))
      .sort((a, b) =>
        Math.abs(b.score - a.score) > FLOAT_EPS ? b.score - a.score : compareKeys(a.entry.key, b.entry.key)
      );

    const fallbackExplore =
      candidatesExplore.length > 0
        ? candidatesExplore.map((c) => c.entry)
        : remaining
            .map((r) => r.entry)
            .sort((a, b) =>
              Math.abs(b.rawScore - a.rawScore) > FLOAT_EPS ? b.rawScore - a.rawScore : compareKeys(a.key, b.key)
            );
    const pickedExplore = fallbackExplore.slice(0, explorationTarget);
    for (const ex of pickedExplore) {
      ex.isExploration = true;
      ex.bucketLabel = 'Something different';
      ex.evidence.explorationBonus = 0.25;
      ex.reasons = ['Seeded stretch pick for variety', ...ex.reasons].slice(0, 3);
      selected.push(ex);
    }
  }

  return selected;
}
