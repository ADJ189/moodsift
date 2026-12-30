export interface EvalConfig {
  schema: number;
  name: string;
  frozenAt: string;
  runners: string[];
  primaryRunner: string;
  baselineRunner: string;
  blendWeights: number[];
  ablations: Record<string, { flag: string; value: unknown }>;
  ablationFlags?: Record<string, unknown>;
  splits: {
    temporalRatio: number;
    stratifiedFolds: number;
    stratifiedSeeds: number[];
    preferTemporalWhenTimestampsPresent?: boolean;
  };
  bootstrap: { iterations: number; seed: number; confidence: number };
  gate: {
    requireRealData?: boolean;
    minRatings?: number;
    minCatalogSize?: number;
    maxCatalogSize?: number;
    minDeltaNdcgAt10?: number;
    requireBootstrapCiLowerBoundAboveZero?: boolean;
    minDeltaPrecisionAt10?: number;
    maxSliceNdcgRegression?: number;
    maxMaeRegressionStars?: number;
    maxCacheKbPer1000?: number;
    maxDownloadMb?: number;
    requiredChecks?: string[];
  };
}

export interface EvalRating {
  key: string;
  value: number;
  source?: string;
  timestampMs?: number;
  persona?: string;
  slice?: string;
}
export type RankedPrediction = { key: string; matchPct: number };
export type RankFn = (quiz: Record<string, unknown>, train: EvalRating[]) => RankedPrediction[];

export interface EvalRowMetrics {
  evaluatedRatings: number;
  precisionAtK: number;
  recallAtK: number;
  ndcgAtK: number;
  ndcgAt24: number;
  mae: number;
  pairwiseAccuracy: number;
  ild: number;
  catalogueCoverage: number;
  poolSize: number;
  relevantCount: number;
  [key: string]: number;
}
export interface MetricSummary {
  overall: EvalRowMetrics;
  perSlice: Record<string, EvalRowMetrics>;
  bootstrap95: {
    overall: Record<string, [number, number]>;
    perSlice: Record<string, Record<string, [number, number]>>;
  };
  deltasVsBaseline: {
    overall: Record<string, number>;
    perSlice: Record<string, Record<string, number>>;
    bootstrap95: { overall: Record<string, [number, number]> };
  };
  deltasVsPrimary?: {
    overall: Record<string, number>;
    perSlice: Record<string, Record<string, number>>;
    bootstrap95: { overall: Record<string, [number, number]> };
  };
}
export interface GateCriterion {
  id: string;
  pass: boolean;
  actual: unknown;
  threshold: string;
  note?: string;
}
export interface GateResult {
  evaluated: boolean;
  syntheticBlocked: boolean;
  verdict: string;
  pass: boolean;
  criteria: GateCriterion[];
}
export interface EvalReport {
  format: string;
  formatVersion: number;
  mode: string;
  generatedAt: string;
  git: { commit: string | null; dirty: boolean | null };
  synthetic: boolean;
  label: string;
  configHash: string;
  config: EvalConfig;
  dataset: {
    ratingsFormat: string;
    ratingsHash: string;
    catalogHash: string;
    vectorsHash: string | null;
    ratingsCount: number;
    matchedCount: number;
    catalogSize: number;
    catalogKeys: number;
    subjects: string[];
    splitMode: string;
    splitSpecs: string[];
    [key: string]: unknown;
  };
  model: Record<string, unknown>;
  checks: Record<string, boolean>;
  runners: Record<string, MetricSummary>;
  ablations: Record<string, ({ available: true } & MetricSummary) | { available: false; reason: string }>;
  cost: {
    catalogSize: number;
    matchedRatings: number;
    vectorCount: number;
    dims: number;
    bytesPerVector: number;
    cacheKbPer1000: number;
    downloadMb: number;
    embedP50MsPer150: number | null;
    embedP95MsPer150: number | null;
    backend: string;
    costNote: string;
  };
  gate: GateResult;
}

export const DIMS: number;
export const DAY_MS: number;
export const HALF_LIFE_MS: number;
export const NOW: number;
export const DEFAULT_CONFIG_PATH: string;
export const AGG_METRICS: string[];

export function makeRng(seed: number): () => number;
export function randn(rng: () => number): number;
export function normalize(vec: ArrayLike<number>): Float32Array;
export function round(n: number, digits?: number): number;
export function hashJson(value: unknown): string;
export function gitMetadata(): { commit: string | null; dirty: boolean | null };
export function loadConfig(configPath?: string): EvalConfig;
export function configHash(config: EvalConfig): string;
export function buildRunners(
  catalog: Array<Record<string, unknown>>,
  vectorsByKey: Map<string, Float32Array> | null,
  config: EvalConfig
): Record<string, RankFn>;
export function buildAblationRunners(
  catalog: Array<Record<string, unknown>>,
  vectorsByKey: Map<string, Float32Array> | null,
  vectorsByTemplate: Record<string, { vectorsByKey: Map<string, Float32Array>; meta?: Record<string, unknown> }> | null,
  config: EvalConfig
): Record<string, { available: boolean; reason: string; vectorsByKey?: Map<string, Float32Array>; fn: RankFn }>;
export function runPersonas(opts?: { jsonPath?: string }): void;
export function normalizeTitle(title: unknown): string;
export function loadVectorsFile(vectorsPath: string): { vectorsByKey: Map<string, Float32Array>; meta: Record<string, unknown> | null };
export function parseRatingsDataset(
  ratingsPath: string,
  rawRatings: string,
  catalog: Array<Record<string, unknown>>
): { ratings: EvalRating[]; synthetic: boolean; format: string };
export function loadDatasetRatings(
  ratingsPath: string,
  rawRatings: string,
  catalog: Array<Record<string, unknown>>
): EvalRating[];
export function validateCatalogForEval(catalog: unknown): { size: number; keys: number };
export function shuffleWithRng<T>(arr: T[], rng: () => number): T[];
export function buildSplitSpecs(
  ratings: EvalRating[],
  config: EvalConfig
): {
  mode: string;
  splits: Array<{ name: string; ratings: EvalRating[]; strategy: string; foldIndex: number; numFolds: number }>;
};
export function groupSubjects(ratings: EvalRating[]): Array<{ name: string; ratings: EvalRating[] }>;
export function bootstrapCi(values: number[], iterations?: number, seed?: number, confidence?: number): [number, number];
export function evaluateGate(report: unknown, config?: EvalConfig): GateResult;
export function evaluateDataset(opts: {
  ratings: EvalRating[];
  catalog: Array<Record<string, unknown>>;
  vectorsByKey?: Map<string, Float32Array> | null;
  vectorsByTemplate?: Record<string, { vectorsByKey: Map<string, Float32Array>; meta?: Record<string, unknown> }> | null;
  vectorsMeta?: Record<string, unknown> | null;
  templatesMeta?: Record<string, Record<string, unknown> | null> | null;
  config: EvalConfig;
  synthetic?: boolean;
  checks?: Record<string, boolean>;
  ratingsFormat?: string;
}): EvalReport;
export function runDataset(args: Map<string, string>): EvalReport | null;
export function main(argv?: string[]): EvalReport | null;
