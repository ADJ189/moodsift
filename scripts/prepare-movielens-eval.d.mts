export interface PrepareMovieLensInput {
  ratingsCsv: string;
  linksCsv: string;
  moviesCsv?: string;
  tmdbMetaByKey?: Record<string, Record<string, unknown>>;
  minRatings?: number;
  maxUsers?: number;
}

export interface PrepareMovieLensResult {
  catalog: Array<Record<string, unknown>>;
  ratings: {
    format: string;
    synthetic: boolean;
    ratings: Array<{
      key: string;
      value: number;
      source: string;
      persona: string;
      timestampMs?: number;
    }>;
  };
  stats: {
    totalUsersSeen: number;
    eligibleUsers: number;
    catalogSize: number;
    ratingCount: number;
    minRatings: number;
  };
}

export function prepareMovieLensDataset(input: PrepareMovieLensInput): PrepareMovieLensResult;
