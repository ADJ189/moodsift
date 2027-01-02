//! Deterministic Taste Engine v2 batch scoring & holdout evaluation kernels (ABI v6).
//! Mirrors pure-TS fallbacks in `src/lib/taste/reference-v2.ts` and `src/lib/wasm/coreBridge.ts`.

use crate::score::calibrate_match_v2;

const FLOAT_EPS: f64 = 1e-12;

fn finite_or_zero(v: f64) -> f64 {
    if v.is_finite() { v } else { 0.0 }
}

/// Packed scalar weight parameters for `score_v2_batch` (keeps C ABI arg count compact).
/// Layout: `[profile_conf, w_keyword, w_director, w_actor, w_decade, w_runtime, w_popularity]`.
pub const WEIGHT_PARAM_COUNT: usize = 7;

/// Batch Taste v2 scorer incorporating:
/// - session & long-term genre cosine similarity
/// - keyword overlap similarity (`keyword_sim[i] * w_keyword`)
/// - separate director vs. actor match weights (`director_hit * w_director + actor_hit * w_actor`)
/// - Bayesian quality smoothing (`(quality - 0.5) * 0.7`)
/// - tunable decade/runtime/popularity terms
/// - additive `bonus` (format + language + vibe + external + fatigue)
///
/// Non-finite inputs are coerced safely to `0.0`.
#[allow(clippy::too_many_arguments)]
pub fn score_v2_batch(
    n_items: usize,
    dims: usize,
    matrix: &[f64],
    session: &[f64],
    profile: &[f64],
    quality: &[f64],
    keyword_sim: &[f64],
    director_hit: &[f64],
    actor_hit: &[f64],
    decade_norm: &[f64],
    runtime_norm: &[f64],
    popularity_norm: &[f64],
    bonus: &[f64],
    weights: &[f64; WEIGHT_PARAM_COUNT],
    out: &mut [f64],
) {
    let profile_conf = finite_or_zero(weights[0]).clamp(0.0, 1.0);
    let w_keyword = finite_or_zero(weights[1]);
    let w_director = finite_or_zero(weights[2]);
    let w_actor = finite_or_zero(weights[3]);
    let w_decade = finite_or_zero(weights[4]);
    let w_runtime = finite_or_zero(weights[5]);
    let w_popularity = finite_or_zero(weights[6]);

    let mut session_norm_sq = 0.0;
    let mut profile_norm_sq = 0.0;
    for d in 0..dims {
        let sv = finite_or_zero(session[d]);
        let pv = finite_or_zero(profile[d]);
        session_norm_sq += sv * sv;
        profile_norm_sq += pv * pv;
    }
    let session_norm = session_norm_sq.sqrt();
    let profile_norm = profile_norm_sq.sqrt();
    let use_session = session_norm > 1e-6;
    let use_profile = profile_norm > 1e-6 && profile_conf > 0.0;

    for i in 0..n_items {
        let row = &matrix[i * dims..(i + 1) * dims];
        let mut row_norm_sq = 0.0;
        let mut dot_s = 0.0;
        let mut dot_p = 0.0;
        for d in 0..dims {
            let rv = finite_or_zero(row[d]);
            row_norm_sq += rv * rv;
            dot_s += rv * finite_or_zero(session[d]);
            dot_p += rv * finite_or_zero(profile[d]);
        }
        let row_norm = row_norm_sq.sqrt();
        let s_score = if use_session && row_norm > 0.0 {
            dot_s / (row_norm * session_norm)
        } else {
            0.0
        };
        let p_score = if use_profile && row_norm > 0.0 {
            (dot_p / (row_norm * profile_norm)) * profile_conf
        } else {
            0.0
        };

        let q = (finite_or_zero(quality[i]) - 0.5) * 0.7;
        let kw = finite_or_zero(keyword_sim[i]) * w_keyword;
        let role = finite_or_zero(director_hit[i]) * w_director + finite_or_zero(actor_hit[i]) * w_actor;
        let meta = finite_or_zero(decade_norm[i]) * w_decade
            + finite_or_zero(runtime_norm[i]) * w_runtime
            + finite_or_zero(popularity_norm[i]) * w_popularity;
        out[i] = s_score * 0.55 + p_score * 0.35 + q + kw + role + meta + finite_or_zero(bonus[i]);
    }
}

/// Computes within-holdout `(precision_at_k, ndcg_at_k, mae)` matching TS `evaluateHoldoutWith`.
/// Sorts deterministically by `pred_scores` descending, breaking ties by ascending index.
pub fn holdout_metrics(
    pred_scores: &[f64],
    truth_stars: &[f64],
    k: usize,
    out: &mut [f64; 3],
) {
    let n = pred_scores.len().min(truth_stars.len());
    let safe_k = k.clamp(1, 50);
    if n == 0 {
        *out = [0.0, 0.0, 0.0];
        return;
    }

    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by(|&a, &b| {
        let sa = finite_or_zero(pred_scores[a]);
        let sb = finite_or_zero(pred_scores[b]);
        if (sb - sa).abs() > FLOAT_EPS {
            sb.partial_cmp(&sa).unwrap_or(core::cmp::Ordering::Equal)
        } else {
            a.cmp(&b)
        }
    });

    let top_n = safe_k.min(n);
    let mut relevant = 0usize;
    let mut dcg = 0.0;
    for (rank, &idx) in order[..top_n].iter().enumerate() {
        let actual = finite_or_zero(truth_stars[idx]);
        if actual >= 3.5 {
            relevant += 1;
        }
        let rel = (actual - 2.5).max(0.0);
        dcg += (2.0_f64.powf(rel) - 1.0) / ((rank + 2) as f64).log2();
    }

    let mut ideal_rels: Vec<f64> = truth_stars[..n]
        .iter()
        .map(|&s| (finite_or_zero(s) - 2.5).max(0.0))
        .collect();
    ideal_rels.sort_by(|a, b| b.partial_cmp(a).unwrap_or(core::cmp::Ordering::Equal));
    let mut idcg = 0.0;
    for (rank, &rel) in ideal_rels[..top_n].iter().enumerate() {
        idcg += (2.0_f64.powf(rel) - 1.0) / ((rank + 2) as f64).log2();
    }

    let mut abs_err_sum = 0.0;
    for &idx in &order {
        let actual = finite_or_zero(truth_stars[idx]);
        let match_pct = calibrate_match_v2(pred_scores[idx]) as f64;
        let predicted = 1.0 + (match_pct / 100.0) * 4.0;
        abs_err_sum += (predicted - actual).abs();
    }

    out[0] = (relevant as f64) / (safe_k as f64);
    out[1] = if idcg > 0.0 { dcg / idcg } else { 0.0 };
    out[2] = abs_err_sum / (n as f64);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn score_v2_weights_director_above_actor_and_adds_keywords() {
        let matrix = [1.0, 0.0, 1.0, 0.0, 1.0, 0.0, 1.0, 0.0];
        let session = [1.0, 0.0];
        let profile = [0.0, 0.0];
        let quality = [0.7, 0.7, 0.7, 0.7];
        let kw = [0.0, 0.0, 0.5, 0.0];
        let dir = [1.0, 0.0, 0.0, 0.0];
        let act = [0.0, 1.0, 0.0, 0.0];
        let zero = [0.0, 0.0, 0.0, 0.0];
        let weights = [0.0, 0.22, 0.28, 0.14, 0.0, 0.0, 0.0];
        let mut out = [0.0; 4];
        score_v2_batch(
            4, 2, &matrix, &session, &profile, &quality, &kw, &dir, &act, &zero, &zero, &zero,
            &zero, &weights, &mut out,
        );
        assert!(out[0] > out[1], "director match must outscore actor match");
        assert!(out[2] > out[3], "keyword overlap must boost candidate over baseline");
        assert!((out[0] - out[1] - 0.14).abs() < 1e-12);
        assert!((out[2] - out[3] - 0.11).abs() < 1e-12);
    }

    #[test]
    fn score_v2_handles_nan_and_metadata_terms() {
        let matrix = [f64::NAN, 0.0];
        let session = [1.0, 0.0];
        let profile = [0.0, 0.0];
        let quality = [f64::NAN];
        let kw = [f64::INFINITY];
        let dir = [0.0];
        let act = [0.0];
        let dec = [0.8];
        let rt = [0.5];
        let pop = [0.6];
        let bonus = [0.1];
        let weights = [0.0, 0.22, 0.28, 0.14, 0.1, 0.05, 0.05];
        let mut out = [0.0; 1];
        score_v2_batch(
            1, 2, &matrix, &session, &profile, &quality, &kw, &dir, &act, &dec, &rt, &pop, &bonus,
            &weights, &mut out,
        );
        assert!(out[0].is_finite());
        let expected = -0.35 + 0.08 + 0.025 + 0.03 + 0.1;
        assert!((out[0] - expected).abs() < 1e-12);
    }

    #[test]
    fn holdout_metrics_deterministic_tie_break() {
        let preds = [0.5, 0.5, 0.1];
        let truth = [5.0, 2.0, 4.0];
        let mut out = [0.0; 3];
        holdout_metrics(&preds, &truth, 2, &mut out);
        // Tie between index 0 and 1 keeps index 0 first -> [5.0, 2.0]
        assert!((out[0] - 0.5).abs() < 1e-12);
        assert!(out[1] > 0.5 && out[1] <= 1.0);
        assert!(out[2] > 0.0);
    }
}
