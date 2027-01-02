//! Moodsift core Rust/WASM engine — zero-dependency, deterministic, SIMD-ready.
//! Modules mirror the TypeScript reference implementation (`src/lib/taste/*`).

pub mod artwork;
pub mod eval;
pub mod import;
pub mod rank;
pub mod score;
pub mod search;
pub mod v2;
pub mod v3;

/// Hard safety ceilings matching `src/lib/wasm/engine-worker.ts` (H-03).
const MAX_ALLOC_BYTES: usize = 32 * 1024 * 1024;
const MAX_BATCH_ITEMS: usize = 50_000;
const MAX_BATCH_DIMS: usize = 512;

/// Exported ABI version verified by `src/lib/wasm/coreBridge.ts`.
#[no_mangle]
pub extern "C" fn moodsift_abi_version() -> u32 {
    6
}

/// Allocates `len` bytes inside WASM linear memory for typed-array batch calls.
/// Returns null if `len` exceeds `MAX_ALLOC_BYTES` so hostile callers cannot OOM-trap.
#[no_mangle]
pub extern "C" fn moodsift_alloc(len: usize) -> *mut u8 {
    if len > MAX_ALLOC_BYTES {
        return core::ptr::null_mut();
    }
    let cap = len.max(1);
    let mut buf: Vec<u8> = Vec::new();
    if buf.try_reserve_exact(cap).is_err() {
        return core::ptr::null_mut();
    }
    let ptr = buf.as_mut_ptr();
    core::mem::forget(buf);
    ptr
}

/// Frees a buffer previously allocated by `moodsift_alloc`.
///
/// # Safety
/// `ptr` and `len` must match the original `moodsift_alloc` call.
#[no_mangle]
pub unsafe extern "C" fn moodsift_free(ptr: *mut u8, len: usize) {
    if ptr.is_null() || len > MAX_ALLOC_BYTES {
        return;
    }
    unsafe {
        drop(Vec::from_raw_parts(ptr, 0, len.max(1)));
    }
}

/// Exported monotonic match calibration mirroring `calibrateMatchV2` in TS.
#[no_mangle]
pub extern "C" fn moodsift_calibrate_match(raw_score: f64) -> u32 {
    score::calibrate_match_v2(raw_score)
}

/// Exported Bayesian quality smoothing mirroring `bayesianQuality` in TS.
#[no_mangle]
pub extern "C" fn moodsift_bayesian_quality(vote_average: f64, vote_count: f64) -> f64 {
    score::bayesian_quality(vote_average, vote_count)
}

/// Batch cosine-similarity + weighted score kernel over flat `f64` genre vectors.
/// `matrix` holds `n_items * dims` values; `session` and `profile` hold `dims` values;
/// `quality` holds `n_items` Bayesian quality values; writes `n_items` raw scores to `out`.
///
/// # Safety
/// All pointers must be valid for their declared slice lengths and non-overlapping with `out`.
#[no_mangle]
pub unsafe extern "C" fn moodsift_score_batch(
    n_items: usize,
    dims: usize,
    matrix_ptr: *const f64,
    session_ptr: *const f64,
    profile_ptr: *const f64,
    profile_conf: f64,
    quality_ptr: *const f64,
    bonus_ptr: *const f64,
    out_ptr: *mut f64,
) {
    if n_items == 0
        || dims == 0
        || n_items > MAX_BATCH_ITEMS
        || dims > MAX_BATCH_DIMS
        || matrix_ptr.is_null()
        || session_ptr.is_null()
        || profile_ptr.is_null()
        || quality_ptr.is_null()
        || bonus_ptr.is_null()
        || out_ptr.is_null()
    {
        return;
    }
    let Some(matrix_len) = n_items.checked_mul(dims) else {
        return;
    };
    let Some(matrix_bytes) = matrix_len.checked_mul(core::mem::size_of::<f64>()) else {
        return;
    };
    if matrix_bytes > MAX_ALLOC_BYTES {
        return;
    }
    let matrix = unsafe { core::slice::from_raw_parts(matrix_ptr, matrix_len) };
    let session = unsafe { core::slice::from_raw_parts(session_ptr, dims) };
    let profile = unsafe { core::slice::from_raw_parts(profile_ptr, dims) };
    let quality = unsafe { core::slice::from_raw_parts(quality_ptr, n_items) };
    let bonus = unsafe { core::slice::from_raw_parts(bonus_ptr, n_items) };
    let out = unsafe { core::slice::from_raw_parts_mut(out_ptr, n_items) };

    let mut session_norm_sq = 0.0;
    let mut profile_norm_sq = 0.0;
    for d in 0..dims {
        session_norm_sq += session[d] * session[d];
        profile_norm_sq += profile[d] * profile[d];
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
            let rv = row[d];
            row_norm_sq += rv * rv;
            dot_s += rv * session[d];
            dot_p += rv * profile[d];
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
        out[i] = s_score * 0.55 + p_score * 0.35 + (quality[i] - 0.5) * 0.7 + bonus[i];
    }
}

/// Batch fuzzy subsequence match over a single UTF-8 query and candidate slice.
///
/// # Safety
/// `query_ptr` and `cand_ptr` must be valid for reads of their given byte lengths.
#[no_mangle]
pub unsafe extern "C" fn moodsift_fuzzy_match(
    query_ptr: *const u8,
    query_len: usize,
    cand_ptr: *const u8,
    cand_len: usize,
) -> u32 {
    if query_ptr.is_null() || cand_ptr.is_null() || query_len == 0 || cand_len == 0 {
        return 0;
    }
    let query = unsafe { core::slice::from_raw_parts(query_ptr, query_len) };
    let cand = unsafe { core::slice::from_raw_parts(cand_ptr, cand_len) };
    search::fuzzy_match_score(query, cand)
}

/// Exported DCG gain mirroring `src/lib/taste/eval.ts`.
#[no_mangle]
pub extern "C" fn moodsift_dcg_gain(rating_stars: f64, rank_index: usize) -> f64 {
    eval::dcg_gain(rating_stars, rank_index)
}

/// Exported seeded deterministic hash mirroring `seededHash` in TS.
///
/// # Safety
/// `ptr` must be valid for reads of `len` bytes when non-null and `len > 0`.
#[no_mangle]
pub unsafe extern "C" fn moodsift_seeded_hash_byte_sum(seed: i32, ptr: *const u8, len: usize) -> f64 {
    if ptr.is_null() || len == 0 {
        return rank::seeded_hash(seed, b"");
    }
    let slice = unsafe { core::slice::from_raw_parts(ptr, len) };
    rank::seeded_hash(seed, slice)
}

/// Batch cosine similarity kernel for Taste v3 dense embeddings (e.g. 384-d MiniLM).
/// `matrix` holds `n_items * dims` values; `query` holds `dims` values; writes
/// `n_items` cosine scores in `[-1, 1]` to `out`.
///
/// # Safety
/// All pointers must be valid for their declared slice lengths and non-overlapping with `out`.
#[no_mangle]
pub unsafe extern "C" fn moodsift_cosine_batch(
    n_items: usize,
    dims: usize,
    matrix_ptr: *const f64,
    query_ptr: *const f64,
    out_ptr: *mut f64,
) {
    if n_items == 0
        || dims == 0
        || n_items > MAX_BATCH_ITEMS
        || dims > MAX_BATCH_DIMS
        || matrix_ptr.is_null()
        || query_ptr.is_null()
        || out_ptr.is_null()
    {
        return;
    }
    let Some(matrix_len) = n_items.checked_mul(dims) else {
        return;
    };
    let Some(matrix_bytes) = matrix_len.checked_mul(core::mem::size_of::<f64>()) else {
        return;
    };
    if matrix_bytes > MAX_ALLOC_BYTES {
        return;
    }
    let matrix = unsafe { core::slice::from_raw_parts(matrix_ptr, matrix_len) };
    let query = unsafe { core::slice::from_raw_parts(query_ptr, dims) };
    let out = unsafe { core::slice::from_raw_parts_mut(out_ptr, n_items) };

    let mut q_norm_sq = 0.0;
    for &qv in query {
        q_norm_sq += qv * qv;
    }
    let q_norm = q_norm_sq.sqrt();
    if q_norm <= 1e-9 {
        for v in out.iter_mut() {
            *v = 0.0;
        }
        return;
    }

    for i in 0..n_items {
        let row = &matrix[i * dims..(i + 1) * dims];
        let mut dot = 0.0;
        let mut r_norm_sq = 0.0;
        for d in 0..dims {
            let rv = row[d];
            dot += rv * query[d];
            r_norm_sq += rv * rv;
        }
        let r_norm = r_norm_sq.sqrt();
        out[i] = if r_norm > 1e-9 {
            (dot / (r_norm * q_norm)).clamp(-1.0, 1.0)
        } else {
            0.0
        };
    }
}

/// ABI v5: Z-score normalize `n` finite `f64` values in place to `out`.
///
/// # Safety
/// Pointers must be valid for `n` `f64` elements and non-overlapping.
#[no_mangle]
pub unsafe extern "C" fn moodsift_zscore_batch(n: usize, values_ptr: *const f64, out_ptr: *mut f64) {
    if n == 0 || n > MAX_BATCH_ITEMS || values_ptr.is_null() || out_ptr.is_null() {
        return;
    }
    let values = unsafe { core::slice::from_raw_parts(values_ptr, n) };
    let out = unsafe { core::slice::from_raw_parts_mut(out_ptr, n) };
    v3::zscore_batch(values, out);
}

/// ABI v5: Fractional average-tie rank normalization in `[0.0, 1.0]`.
///
/// # Safety
/// Pointers must be valid for `n` `f64` elements and non-overlapping.
#[no_mangle]
pub unsafe extern "C" fn moodsift_rank_norm_batch(
    n: usize,
    values_ptr: *const f64,
    out_ptr: *mut f64,
) {
    if n == 0 || n > MAX_BATCH_ITEMS || values_ptr.is_null() || out_ptr.is_null() {
        return;
    }
    let values = unsafe { core::slice::from_raw_parts(values_ptr, n) };
    let out = unsafe { core::slice::from_raw_parts_mut(out_ptr, n) };
    v3::rank_norm_batch(values, out);
}

/// ABI v5: Rocchio positive/negative centroid (`mean(pos) - neg_scale * mean(neg)`).
///
/// # Safety
/// All pointers must be valid for their declared slice lengths and non-overlapping with `out`.
#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub unsafe extern "C" fn moodsift_rocchio_centroid(
    n_items: usize,
    dims: usize,
    matrix_ptr: *const f64,
    pos_weights_ptr: *const f64,
    neg_weights_ptr: *const f64,
    neg_scale: f64,
    out_ptr: *mut f64,
) {
    if n_items == 0
        || dims == 0
        || n_items > MAX_BATCH_ITEMS
        || dims > MAX_BATCH_DIMS
        || matrix_ptr.is_null()
        || pos_weights_ptr.is_null()
        || neg_weights_ptr.is_null()
        || out_ptr.is_null()
    {
        return;
    }
    let Some(matrix_len) = n_items.checked_mul(dims) else {
        return;
    };
    let Some(matrix_bytes) = matrix_len.checked_mul(core::mem::size_of::<f64>()) else {
        return;
    };
    if matrix_bytes > MAX_ALLOC_BYTES {
        return;
    }
    let matrix = unsafe { core::slice::from_raw_parts(matrix_ptr, matrix_len) };
    let pos_w = unsafe { core::slice::from_raw_parts(pos_weights_ptr, n_items) };
    let neg_w = unsafe { core::slice::from_raw_parts(neg_weights_ptr, n_items) };
    let out = unsafe { core::slice::from_raw_parts_mut(out_ptr, dims) };
    v3::rocchio_centroid(n_items, dims, matrix, pos_w, neg_w, neg_scale, out);
}

/// ABI v5: Multi-interest soft max-sim over top-`top_k` liked exemplars.
///
/// # Safety
/// All pointers must be valid for their declared slice lengths and non-overlapping with `out`.
#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub unsafe extern "C" fn moodsift_multi_interest_max_sim(
    n_cands: usize,
    n_liked: usize,
    dims: usize,
    cand_matrix_ptr: *const f64,
    liked_matrix_ptr: *const f64,
    liked_weights_ptr: *const f64,
    top_k: usize,
    out_ptr: *mut f64,
) {
    if n_cands == 0
        || n_liked == 0
        || dims == 0
        || top_k == 0
        || n_cands > MAX_BATCH_ITEMS
        || n_liked > MAX_BATCH_ITEMS
        || dims > MAX_BATCH_DIMS
        || cand_matrix_ptr.is_null()
        || liked_matrix_ptr.is_null()
        || liked_weights_ptr.is_null()
        || out_ptr.is_null()
    {
        return;
    }
    let (Some(cand_len), Some(liked_len)) = (n_cands.checked_mul(dims), n_liked.checked_mul(dims))
    else {
        return;
    };
    if cand_len.saturating_mul(8) > MAX_ALLOC_BYTES || liked_len.saturating_mul(8) > MAX_ALLOC_BYTES
    {
        return;
    }
    let cand_matrix = unsafe { core::slice::from_raw_parts(cand_matrix_ptr, cand_len) };
    let liked_matrix = unsafe { core::slice::from_raw_parts(liked_matrix_ptr, liked_len) };
    let liked_weights = unsafe { core::slice::from_raw_parts(liked_weights_ptr, n_liked) };
    let out = unsafe { core::slice::from_raw_parts_mut(out_ptr, n_cands) };
    v3::multi_interest_max_sim(
        dims,
        cand_matrix,
        liked_matrix,
        liked_weights,
        top_k,
        out,
    );
}

/// ABI v5: Deterministic incremental MMR selection returning number of selected indices.
///
/// # Safety
/// All pointers must be valid for their declared slice lengths and non-overlapping with `out`.
#[no_mangle]
pub unsafe extern "C" fn moodsift_mmr_select(
    n_items: usize,
    dims: usize,
    scores_ptr: *const f64,
    matrix_ptr: *const f64,
    lambda: f64,
    select_k: usize,
    out_indices_ptr: *mut u32,
) -> usize {
    if n_items == 0
        || dims == 0
        || select_k == 0
        || n_items > MAX_BATCH_ITEMS
        || dims > MAX_BATCH_DIMS
        || scores_ptr.is_null()
        || matrix_ptr.is_null()
        || out_indices_ptr.is_null()
    {
        return 0;
    }
    let Some(matrix_len) = n_items.checked_mul(dims) else {
        return 0;
    };
    if matrix_len.saturating_mul(8) > MAX_ALLOC_BYTES {
        return 0;
    }
    let scores = unsafe { core::slice::from_raw_parts(scores_ptr, n_items) };
    let matrix = unsafe { core::slice::from_raw_parts(matrix_ptr, matrix_len) };
    let out_indices = unsafe { core::slice::from_raw_parts_mut(out_indices_ptr, select_k) };
    v3::mmr_select(n_items, dims, scores, matrix, lambda, select_k, out_indices)
}

/// ABI v6: Full batch Taste v2 scoring with keyword overlap, separate director/actor
/// weights, and tunable decade/runtime/popularity terms.
/// `weights_ptr` points to 7 `f64` values:
/// `[profile_conf, w_keyword, w_director, w_actor, w_decade, w_runtime, w_popularity]`.
///
/// # Safety
/// All pointers must be valid for their declared slice lengths and non-overlapping with `out_ptr`.
#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub unsafe extern "C" fn moodsift_score_v2_batch(
    n_items: usize,
    dims: usize,
    matrix_ptr: *const f64,
    session_ptr: *const f64,
    profile_ptr: *const f64,
    quality_ptr: *const f64,
    keyword_sim_ptr: *const f64,
    director_hit_ptr: *const f64,
    actor_hit_ptr: *const f64,
    decade_norm_ptr: *const f64,
    runtime_norm_ptr: *const f64,
    popularity_norm_ptr: *const f64,
    bonus_ptr: *const f64,
    weights_ptr: *const f64,
    out_ptr: *mut f64,
) {
    if n_items == 0
        || dims == 0
        || n_items > MAX_BATCH_ITEMS
        || dims > MAX_BATCH_DIMS
        || matrix_ptr.is_null()
        || session_ptr.is_null()
        || profile_ptr.is_null()
        || quality_ptr.is_null()
        || keyword_sim_ptr.is_null()
        || director_hit_ptr.is_null()
        || actor_hit_ptr.is_null()
        || decade_norm_ptr.is_null()
        || runtime_norm_ptr.is_null()
        || popularity_norm_ptr.is_null()
        || bonus_ptr.is_null()
        || weights_ptr.is_null()
        || out_ptr.is_null()
    {
        return;
    }
    let Some(matrix_len) = n_items.checked_mul(dims) else {
        return;
    };
    let Some(matrix_bytes) = matrix_len.checked_mul(core::mem::size_of::<f64>()) else {
        return;
    };
    if matrix_bytes > MAX_ALLOC_BYTES {
        return;
    }
    let matrix = unsafe { core::slice::from_raw_parts(matrix_ptr, matrix_len) };
    let session = unsafe { core::slice::from_raw_parts(session_ptr, dims) };
    let profile = unsafe { core::slice::from_raw_parts(profile_ptr, dims) };
    let quality = unsafe { core::slice::from_raw_parts(quality_ptr, n_items) };
    let keyword_sim = unsafe { core::slice::from_raw_parts(keyword_sim_ptr, n_items) };
    let director_hit = unsafe { core::slice::from_raw_parts(director_hit_ptr, n_items) };
    let actor_hit = unsafe { core::slice::from_raw_parts(actor_hit_ptr, n_items) };
    let decade_norm = unsafe { core::slice::from_raw_parts(decade_norm_ptr, n_items) };
    let runtime_norm = unsafe { core::slice::from_raw_parts(runtime_norm_ptr, n_items) };
    let popularity_norm = unsafe { core::slice::from_raw_parts(popularity_norm_ptr, n_items) };
    let bonus = unsafe { core::slice::from_raw_parts(bonus_ptr, n_items) };
    let weights_slice = unsafe { core::slice::from_raw_parts(weights_ptr, v2::WEIGHT_PARAM_COUNT) };
    let mut weights = [0.0f64; v2::WEIGHT_PARAM_COUNT];
    weights.copy_from_slice(weights_slice);
    let out = unsafe { core::slice::from_raw_parts_mut(out_ptr, n_items) };
    v2::score_v2_batch(
        n_items,
        dims,
        matrix,
        session,
        profile,
        quality,
        keyword_sim,
        director_hit,
        actor_hit,
        decade_norm,
        runtime_norm,
        popularity_norm,
        bonus,
        &weights,
        out,
    );
}

/// ABI v6: Computes deterministic within-holdout `(precision@k, ndcg@k, mae)` into `out_ptr` (3 `f64`).
///
/// # Safety
/// `pred_scores_ptr` and `truth_stars_ptr` must be valid for `n` `f64` elements;
/// `out_ptr` must be valid for 3 `f64` elements and non-overlapping.
#[no_mangle]
pub unsafe extern "C" fn moodsift_holdout_metrics(
    n: usize,
    pred_scores_ptr: *const f64,
    truth_stars_ptr: *const f64,
    k: usize,
    out_ptr: *mut f64,
) {
    if n == 0
        || n > MAX_BATCH_ITEMS
        || pred_scores_ptr.is_null()
        || truth_stars_ptr.is_null()
        || out_ptr.is_null()
    {
        return;
    }
    let preds = unsafe { core::slice::from_raw_parts(pred_scores_ptr, n) };
    let truth = unsafe { core::slice::from_raw_parts(truth_stars_ptr, n) };
    let out = unsafe { core::slice::from_raw_parts_mut(out_ptr, 3) };
    let mut buf = [0.0f64; 3];
    v2::holdout_metrics(preds, truth, k, &mut buf);
    out.copy_from_slice(&buf);
}
