export interface ManifestFile {
  path: string;
  size: number;
  sha256: string;
}
export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;
export type EmbedPipe = (texts: string[]) => Promise<{ data: Float32Array }>;

export interface VectorsMeta {
  template?: string;
  modelRevision?: string;
  textVersion?: number;
  dims?: number;
  backend?: string;
  catalogHash?: string;
  wallMs?: number;
  computedCount?: number;
  cachedCount?: number;
  [key: string]: unknown;
}

export const MANIFEST_PATH: string;
export const DEFAULT_CACHE_DIR: string;
export const DEFAULT_GOLDEN_PATH: string;

export function loadManifest(path?: string): ManifestFile[];
export function createVerifiedFetch(opts?: {
  files?: ManifestFile[];
  fetchImpl?: FetchLike;
}): (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
export function loadExtractor(opts?: { cacheDir?: string; files?: ManifestFile[]; fetchImpl?: FetchLike }): Promise<EmbedPipe>;
export function l2Normalize(vec: ArrayLike<number>): Float32Array;
export function embedBatchWithPipe(pipe: EmbedPipe, texts: string[]): Promise<Float32Array[]>;
export function embedTextsTimed(pipe: EmbedPipe, texts: string[]): Promise<{ vectors: Float32Array[]; batchMs: number[]; batchSizes: number[] }>;
export function embedTexts(pipe: EmbedPipe, texts: string[]): Promise<Float32Array[]>;
export function itemKey(item: Record<string, unknown>): string;
export function itemText(item: Record<string, unknown>, template?: string): string;
export function validateCatalogBasic(catalog: unknown): Set<string>;
export function catalogTextHash(catalog: Array<Record<string, unknown>>, template: string): string;
export function makeVectorsPayload(
  catalog: Array<Record<string, unknown>>,
  vectors: ArrayLike<number>[],
  meta: Record<string, unknown>
): { format: string; formatVersion: number; meta: Record<string, unknown>; vectors: Record<string, number[]> };
export function runEmbedToFiles(opts: {
  catalog: Array<Record<string, unknown>>;
  templates: string[];
  outForTemplate: (template: string) => string;
  cacheDir?: string;
  pipeFactory?: () => Promise<EmbedPipe>;
}): Promise<Array<{ template: string; outPath: string; meta: VectorsMeta }>>;
export function writeGolden(opts: {
  catalog: Array<Record<string, unknown>>;
  goldenPath?: string;
  cacheDir?: string;
  pipeFactory?: () => Promise<EmbedPipe>;
}): Promise<{ format: string; formatVersion: number; meta: Record<string, unknown>; items: Array<{ key: string; text: string; vector: number[] }> }>;
export function checkGolden(opts: {
  goldenPath?: string;
  cacheDir?: string;
  pipeFactory?: () => Promise<EmbedPipe>;
  threshold?: number;
}): Promise<Array<{ key: string; cosine: number }>>;
export function main(argv?: string[]): Promise<void>;
