//! Deterministic Taste Engine v3 kernels (ABI v5).
//! Mirrors pure-TS fallbacks in `src/lib/taste/embeddings.ts`:
//!   - `zscore_batch`
//!   - `rank_norm_batch`
//!   - `rocchio_centroid` (positive minus scaled negative centroid)
//!   - `multi_interest_max_sim` (top-K liked exemplar soft max-sim)
//!   - `mmr_select` (greedy diversity selection with deterministic tie-breaking)

const EPS: f64 = 1e-12;

/// Normalizes finite values to zero mean and unit variance.
/// Constant/empty/non-finite inputs map safely to `0.0`.
pub fn zscore_batch(values: &[f64], out: &mut [f64]) {
    let n = values.len().min(out.len());
    if n == 0 {
        return;
    }
    let mut sum = 0.0;
    let mut count = 0usize;
    for &v in &values[..n] {
        if v.is_finite() {
            sum += v;
            count += 1;
        }
    }
    if count <= 1 {
        for o in &mut out[..n] {
            *o = 0.0;
        }
        return;
    }
    let mean = sum / (count as f64);
    let mut var_sum = 0.0;
    for &v in &values[..n] {
        if v.is_finite() {
            let d = v - mean;
            var_sum += d * d;
        }
    }
    let std = (var_sum / (count as f64)).sqrt();
    if std <= 1e-9 || !std.is_finite() {
        for o in &mut out[..n] {
            *o = 0.0;
        }
        return;
    }
    for i in 0..n {
        let v = values[i];
        out[i] = if v.is_finite() { (v - mean) / std } else { 0.0 };
    }
}

/// Maps values to fractional average-tie percentile ranks in `[0.0, 1.0]`.
/// Singleton or all-tied slices map to `0.5`; non-finite entries map to `0.0`.
pub fn rank_norm_batch(values: &[f64], out: &mut [f64]) {
    let n = values.len().min(out.len());
    if n == 0 {
        return;
    }
    if n == 1 {
        out[0] = if values[0].is_finite() { 0.5 } else { 0.0 };
        return;
    }
    let mut order: Vec<usize> = (0..n).filter(|&i| values[i].is_finite()).collect();
    for o in &mut out[..n] {
        *o = 0.0;
    }
    let m = order.len();
    if m == 0 {
        return;
    }
    if m == 1 {
        out[order[0]] = 0.5;
        return;
    }
    order.sort_by(|&a, &b| {
        values[a]
            .partial_cmp(&values[b])
            .unwrap_or(core::cmp::Ordering::Equal)
            .then_with(|| a.cmp(&b))
    });
    let denom = (m - 1) as f64;
    let mut i = 0usize;
    while i < m {
        let vi = values[order[i]];
        let mut j = i + 1;
        while j < m && (values[order[j]] - vi).abs() <= EPS {
            j += 1;
        }
        let avg_rank = ((i + j - 1) as f64) * 0.5;
        let norm = avg_rank / denom;
        for k in i..j {
            out[order[k]] = norm;
        }
        i = j;
    }
}

/// Computes a Rocchio centroid: `mean(pos) - neg_scale * mean(neg)`.
/// Zero positive weight zeroes `out`.
pub fn rocchio_centroid(
    n_items: usize,
    dims: usize,
    matrix: &[f64],
    pos_weights: &[f64],
    neg_weights: &[f64],
    neg_scale: f64,
    out: &mut [f64],
) {
    for v in out.iter_mut().take(dims) {
        *v = 0.0;
    }
    if n_items == 0 || dims == 0 {
        return;
    }
    let mut pos_sum = 0.0;
    let mut neg_sum = 0.0;
    for i in 0..n_items {
        let pw = if pos_weights[i].is_finite() && pos_weights[i] > 0.0 {
            pos_weights[i]
        } else {
            0.0
        };
        let nw = if neg_weights[i].is_finite() && neg_weights[i] > 0.0 {
            neg_weights[i]
        } else {
            0.0
        };
        pos_sum += pw;
        neg_sum += nw;
    }
    if pos_sum <= 1e-12 {
        return;
    }
    let safe_neg_scale = if neg_scale.is_finite() && neg_scale > 0.0 {
        neg_scale
    } else {
        0.0
    };
    let mut pos_acc = vec![0.0f64; dims];
    let mut neg_acc = vec![0.0f64; dims];
    for i in 0..n_items {
        let row = &matrix[i * dims..(i + 1) * dims];
        let pw = if pos_weights[i].is_finite() && pos_weights[i] > 0.0 {
            pos_weights[i]
        } else {
            0.0
        };
        let nw = if neg_weights[i].is_finite() && neg_weights[i] > 0.0 {
            neg_weights[i]
        } else {
            0.0
        };
        if pw > 0.0 {
            for d in 0..dims {
                let rv = row[d];
                if rv.is_finite() {
                    pos_acc[d] += rv * pw;
                }
            }
        }
        if nw > 0.0 && safe_neg_scale > 0.0 {
            for d in 0..dims {
                let rv = row[d];
                if rv.is_finite() {
                    neg_acc[d] += rv * nw;
                }
            }
        }
    }
    for d in 0..dims {
        let p = pos_acc[d] / pos_sum;
        let n = if neg_sum > 1e-12 && safe_neg_scale > 0.0 {
            safe_neg_scale * (neg_acc[d] / neg_sum)
        } else {
            0.0
        };
        out[d] = p - n;
    }
}

/// Multi-interest soft max-sim: for each candidate, compute cosine similarity
/// against all liked exemplars and return the weighted mean of the top-`top_k`.
pub fn multi_interest_max_sim(
    dims: usize,
    cand_matrix: &[f64],
    liked_matrix: &[f64],
    liked_weights: &[f64],
    top_k: usize,
    out: &mut [f64],
) {
    let n_cands = out.len();
    let n_liked = liked_weights.len();
    if n_cands == 0 || dims == 0 || n_liked == 0 || top_k == 0 {
        for v in out.iter_mut().take(n_cands) {
            *v = 0.0;
        }
        return;
    }
    let k = top_k.min(n_liked);
    let mut liked_norms = vec![0.0f64; n_liked];
    for j in 0..n_liked {
        let row = &liked_matrix[j * dims..(j + 1) * dims];
        let mut s = 0.0;
        for &v in row {
            s += v * v;
        }
        liked_norms[j] = s.sqrt();
    }

    let mut sims: Vec<(f64, f64)> = Vec::with_capacity(n_liked);
    for i in 0..n_cands {
        let crow = &cand_matrix[i * dims..(i + 1) * dims];
        let mut c_norm_sq = 0.0;
        for &v in crow {
            c_norm_sq += v * v;
        }
        let c_norm = c_norm_sq.sqrt();
        if c_norm <= 1e-9 {
            out[i] = 0.0;
            continue;
        }
        sims.clear();
        for j in 0..n_liked {
            let l_norm = liked_norms[j];
            let lw = if liked_weights[j].is_finite() && liked_weights[j] > 0.0 {
                liked_weights[j]
            } else {
                0.0
            };
            if l_norm <= 1e-9 || lw <= 0.0 {
                continue;
            }
            let lrow = &liked_matrix[j * dims..(j + 1) * dims];
            let mut dot = 0.0;
            for d in 0..dims {
                dot += crow[d] * lrow[d];
            }
            let cos = (dot / (c_norm * l_norm)).clamp(-1.0, 1.0);
            sims.push((cos, lw));
        }
        if sims.is_empty() {
            out[i] = 0.0;
            continue;
        }
        sims.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(core::cmp::Ordering::Equal));
        let take = k.min(sims.len());
        let mut num = 0.0;
        let mut den = 0.0;
        for &(sim, w) in &sims[..take] {
            num += sim * w;
            den += w;
        }
        out[i] = if den > 1e-12 { num / den } else { 0.0 };
    }
}

/// Deterministic incremental MMR selection returning `select_k` indices into `0..n_items`.
pub fn mmr_select(
    n_items: usize,
    dims: usize,
    scores: &[f64],
    matrix: &[f64],
    lambda: f64,
    select_k: usize,
    out_indices: &mut [u32],
) -> usize {
    let target = n_items.min(select_k).min(out_indices.len());
    if target == 0 || dims == 0 {
        return 0;
    }
    let lam = if lambda.is_finite() {
        lambda.clamp(0.0, 1.0)
    } else {
        0.78
    };
    let one_minus = 1.0 - lam;

    let mut norms = vec![0.0f64; n_items];
    for i in 0..n_items {
        let row = &matrix[i * dims..(i + 1) * dims];
        let mut s = 0.0;
        for &v in row {
            s += v * v;
        }
        norms[i] = s.sqrt();
    }

    let mut chosen = vec![false; n_items];
    let mut max_sims = vec![0.0f64; n_items];
    let mut last_idx: Option<usize> = None;
    let mut count = 0usize;

    while count < target {
        let mut best_idx: Option<usize> = None;
        let mut best_val = f64::NEG_INFINITY;

        if let Some(prev) = last_idx {
            let prow = &matrix[prev * dims..(prev + 1) * dims];
            let pnorm = norms[prev];
            if pnorm > 1e-9 {
                for i in 0..n_items {
                    if chosen[i] || norms[i] <= 1e-9 {
                        continue;
                    }
                    let row = &matrix[i * dims..(i + 1) * dims];
                    let mut dot = 0.0;
                    for d in 0..dims {
                        dot += row[d] * prow[d];
                    }
                    let sim = (dot / (norms[i] * pnorm)).clamp(0.0, 1.0);
                    if sim > max_sims[i] {
                        max_sims[i] = sim;
                    }
                }
            }
        }

        for i in 0..n_items {
            if chosen[i] {
                continue;
            }
            let base = if scores[i].is_finite() { scores[i] } else { 0.0 };
            let mmr = if last_idx.is_none() {
                base
            } else {
                lam * base - one_minus * max_sims[i]
            };
            let take = match best_idx {
                None => true,
                Some(b) => mmr > best_val + EPS || ((mmr - best_val).abs() <= EPS && i < b),
            };
            if take {
                best_val = mmr;
                best_idx = Some(i);
            }
        }

        let Some(pick) = best_idx else {
            break;
        };
        chosen[pick] = true;
        out_indices[count] = pick as u32;
        last_idx = Some(pick);
        count += 1;
    }

    count
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zscore_and_rank_norm_handle_ties_and_nonfinite() {
        let mut out = [0.0; 4];
        zscore_batch(&[1.0, 2.0, 3.0, f64::NAN], &mut out);
        assert!((out[0] + 1.224744871391589).abs() < 1e-9);
        assert!(out[1].abs() < 1e-9);
        assert!((out[2] - 1.224744871391589).abs() < 1e-9);
        assert_eq!(out[3], 0.0);

        let mut r = [0.0; 4];
        rank_norm_batch(&[10.0, 20.0, 20.0, 30.0], &mut r);
        assert!((r[0] - 0.0).abs() < 1e-9);
        assert!((r[1] - 0.5).abs() < 1e-9);
        assert!((r[2] - 0.5).abs() < 1e-9);
        assert!((r[3] - 1.0).abs() < 1e-9);
    }

    #[test]
    fn rocchio_and_multi_interest_match_expected() {
        let matrix = [1.0, 0.0, 0.0, 1.0];
        let mut out = [0.0; 2];
        rocchio_centroid(2, 2, &matrix, &[1.0, 0.0], &[0.0, 1.0], 0.5, &mut out);
        assert!((out[0] - 1.0).abs() < 1e-9);
        assert!((out[1] + 0.5).abs() < 1e-9);

        let mut sims = [0.0; 2];
        let cands = [1.0, 0.0, 0.0, 1.0];
        let liked = [1.0, 0.0, 0.8, 0.6];
        multi_interest_max_sim(2, &cands, &liked, &[1.0, 1.0], 1, &mut sims);
        assert!((sims[0] - 1.0).abs() < 1e-9);
        assert!((sims[1] - 0.6).abs() < 1e-9);
    }

    #[test]
    fn mmr_prefers_diverse_second_pick() {
        let scores = [1.0, 0.99, 0.92];
        let matrix = [1.0, 0.0, 1.0, 0.0, 0.0, 1.0];
        let mut idx = [0u32; 3];
        let n = mmr_select(3, 2, &scores, &matrix, 0.78, 3, &mut idx);
        assert_eq!(n, 3);
        assert_eq!(idx[0], 0);
        assert_eq!(idx[1], 2);
        assert_eq!(idx[2], 1);
    }
}
