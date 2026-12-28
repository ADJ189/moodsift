//! Deterministic scoring primitives matching `src/lib/taste/features.ts` and `reference-v2.ts`.

const PRIOR_MEAN: f64 = 6.7;
const PRIOR_VOTES: f64 = 350.0;

pub fn bayesian_quality(vote_average: f64, vote_count: f64) -> f64 {
    let avg = if vote_average.is_finite() && vote_average > 0.0 {
        vote_average.min(10.0)
    } else {
        PRIOR_MEAN
    };
    let votes = if vote_count.is_finite() && vote_count > 0.0 {
        vote_count
    } else {
        0.0
    };
    let weighted =
        (votes / (votes + PRIOR_VOTES)) * avg + (PRIOR_VOTES / (votes + PRIOR_VOTES)) * PRIOR_MEAN;
    (weighted / 10.0).clamp(0.0, 1.0)
}

pub fn calibrate_match_v2(raw_score: f64) -> u32 {
    if !raw_score.is_finite() {
        return 50;
    }
    let sig = 1.0 / (1.0 + (-3.4 * (raw_score - 0.2)).exp());
    (sig * 98.0 + 1.0).round().clamp(1.0, 99.0) as u32
}

pub fn cosine_similarity(a: &[f64], b: &[f64]) -> f64 {
    let len = a.len().min(b.len());
    let mut dot = 0.0;
    let mut norm_a = 0.0;
    let mut norm_b = 0.0;
    for i in 0..len {
        let av = a[i];
        let bv = b[i];
        dot += av * bv;
        norm_a += av * av;
        norm_b += bv * bv;
    }
    if norm_a <= 1e-12 || norm_b <= 1e-12 {
        return 0.0;
    }
    dot / (norm_a.sqrt() * norm_b.sqrt())
}
