export const CF_WORKERS_MAX_ASSET_MIB: number;

export interface MultilingualModelSpec {
  id: string;
  languages: string;
  dims: number;
  quantizedWeightsMb: number;
  tokenizerMb: number;
  maxSingleFileMb: number;
  license: string;
  fitsStaticAssets25MiB: boolean;
  crossLingualReady: boolean;
  recommendedRole: string;
}

export interface MultilingualModelBudget extends MultilingualModelSpec {
  totalDownloadMb: number;
  cacheKbPer1000: number;
  fitsWorkersStatic: boolean;
  downloadMultipleVsBaseline: number;
}

export const CANDIDATE_MODELS: MultilingualModelSpec[];
export function evaluateModelBudgets(models?: MultilingualModelSpec[]): MultilingualModelBudget[];
