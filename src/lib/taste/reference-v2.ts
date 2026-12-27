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

import { keyOf } from '../media-key.ts';
import type { QuizAnswers } from '../types.ts';
import { cosineSimilarity, extractExpandedGenres, extractFeatureVector, genreIndex } from './features.ts';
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

/** Deterministic mulberry32 hash/PRNG for reproducible exploration selection. */
export function seededHash(seed: number, input: string): number {
  let h = (seed | 0) ^ 2166136261;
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
  documentary: ['documentary', 'history'],
  family: ['family', 'animation', 'adventure'],
};

const COMPANY_GENRE_BOOST: Readonly<Record<string, { boost: readonly string[]; penalty: readonly string[] }>> = {
  family: { boost: ['family', 'animation', 'adventure', 'comedy'], penalty: ['horror', 'crime'] },
  date: { boost: ['romance', 'comedy', 'drama'], penalty: [] },
  friends: { boost: ['comedy', 'action', 'scifi', 'thriller'], penalty: [] },
  solo: { boost: ['drama', 'mystery', 'scifi', 'documentary'], penalty: [] },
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
}

/** Rocchio-style online learning from ratings, watchlist, and dismissals.
 * Imported ratings (Letterboxd/IMDb) are downweighted (0.7) vs direct in-app ratings (1.0). */
export function buildLongTermProfile(
  itemMap: ReadonlyMap<string, { item: RichCatalogItem; vec: TasteFeatureVector }>,
  ctx: TasteUserContext
): LongTermProfile {
  const genreWeights = new Float64Array(EXPANDED_GENRES.length);
  const likedPeople = new Set<number>(ctx.favoritePeopleIds ?? []);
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
    if (val >= 4 && Array.isArray(entry.item.peopleIds)) {
      for (const pid of entry.item.peopleIds) likedPeople.add(pid);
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
  return { genreWeights, confidence, likedPeople };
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
  const ratedKeys = new Set(ctx.ratings.map((r) => r.key));
  const sessionVec = buildSessionVector(ctx.quiz, ctx.spaceIntent);

  // Deduplicate by composite media key & build feature index
  const deduped = new Map<string, { item: RichCatalogItem; vec: TasteFeatureVector }>();
  for (const item of candidates) {
    if (!item || typeof item.id !== 'number' || !Number.isSafeInteger(item.id)) continue;
    const tmdbType = item.tmdbType === 'tv' ? 'tv' : 'movie';
    const key = keyOf({ id: item.id, tmdbType });
    if (deduped.has(key)) continue;
    deduped.set(key, { item: { ...item, tmdbType }, vec: extractFeatureVector(item) });
  }

  const profile = buildLongTermProfile(deduped, ctx);

  // Score eligible candidates (era is a HARD filter)
  const scored: ScoredV2Item[] = [];
  for (const [key, { item, vec }] of deduped) {
    if (dismissed.has(key) || ratedKeys.has(key)) continue;
    if (eraFilter && eraFilter !== 'any' && item.era !== eraFilter) continue;

    // Session alignment weighted higher for the current session
    const sessionScore = cosineSimilarity(vec.genres, sessionVec);
    const longTermRaw = cosineSimilarity(vec.genres, profile.genreWeights);
    const longTermScore = longTermRaw * profile.confidence;
    const qualityBonus = (vec.bayesianQuality - 0.5) * 0.7;

    let peopleBonus = 0;
    if (Array.isArray(item.peopleIds) && profile.likedPeople.size > 0) {
      for (const pid of item.peopleIds) {
        if (profile.likedPeople.has(pid)) {
          peopleBonus = 0.25;
          break;
        }
      }
    }

    let formatBonus = 0;
    if (ctx.quiz.format === 'movie' && vec.isSeries === 0) formatBonus = 0.15;
    if (ctx.quiz.format === 'series' && vec.isSeries === 1) formatBonus = 0.15;

    let langPenalty = 0;
    if (ctx.quiz.language === 'english' && item.language && item.language !== 'en') langPenalty = -0.2;
    if (ctx.quiz.language === 'subtitles' && item.language === 'en') langPenalty = -0.1;

    const rawScore = sessionScore * 0.55 + longTermScore * 0.35 + qualityBonus + peopleBonus + formatBonus + langPenalty;
    const matchPct = calibrateMatchV2(rawScore);

    const reasons: string[] = [];
    const expanded = extractExpandedGenres(item);
    if (sessionScore > 0.25 && expanded[0]) reasons.push(`Matches your ${expanded[0]} mood`);
    if (longTermScore > 0.12) reasons.push('Fits your past ratings');
    if (peopleBonus > 0) reasons.push('Features people you liked');
    if (vec.bayesianQuality >= 0.74 && item.voteCount >= 100) reasons.push('Well-rated by viewers');
    if (reasons.length === 0) reasons.push('Balanced pick for your filters');

    scored.push({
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
    });
  }

  // Deterministic tie-breaker: rawScore desc, then key asc
  scored.sort((a, b) => (b.rawScore !== a.rawScore ? b.rawScore - a.rawScore : a.key.localeCompare(b.key)));

  // MMR diversity re-ranking over the pool
  const sliceSize = Math.max(1, ctx.sliceSize ?? DEFAULT_SLICE_SIZE);
  const explorationTarget = Math.min(
    Math.max(0, ctx.explorationCount ?? DEFAULT_EXPLORATION_COUNT),
    Math.floor(sliceSize / 4)
  );
  const lambda = 0.78;
  const selected: ScoredV2Item[] = [];
  const remaining = [...scored];

  while (selected.length < Math.min(sliceSize - explorationTarget, scored.length) && remaining.length > 0) {
    let bestIdx = 0;
    let bestMmr = -Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i]!;
      const candVec = deduped.get(cand.key)!.vec.genres;
      let maxSim = 0;
      for (const s of selected) {
        const sim = cosineSimilarity(candVec, deduped.get(s.key)!.vec.genres);
        if (sim > maxSim) maxSim = sim;
      }
      const mmr = lambda * cand.rawScore - (1 - lambda) * maxSim;
      if (mmr > bestMmr || (mmr === bestMmr && cand.key < remaining[bestIdx]!.key)) {
        bestMmr = mmr;
        bestIdx = i;
        cand.evidence.diversityPenalty = (1 - lambda) * maxSim;
      }
    }
    selected.push(remaining.splice(bestIdx, 1)[0]!);
  }

  // Seeded, deterministic, explicitly labelled exploration slice (~2 of 24)
  if (explorationTarget > 0 && remaining.length > 0) {
    const seed = ctx.sessionSeed ?? 42;
    const candidatesExplore = remaining
      .filter((r) => r.item.voteCount >= 50)
      .map((r) => ({
        entry: r,
        score: r.evidence.qualityBonus + seededHash(seed, r.key) * 0.35,
      }))
      .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.entry.key.localeCompare(b.entry.key)));

    const pickedExplore = (candidatesExplore.length > 0 ? candidatesExplore.map((c) => c.entry) : remaining).slice(
      0,
      explorationTarget
    );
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
