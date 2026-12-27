//! Moodsift core Rust/WASM engine — zero-dependency, deterministic, SIMD-ready.
//! Modules mirror the TypeScript reference implementation (`src/lib/taste/*`).

pub mod artwork;
pub mod eval;
pub mod import;
pub mod rank;
pub mod score;
pub mod search;

/// Exported ABI version verified by `src/lib/wasm/coreBridge.ts`.
#[no_mangle]
pub extern "C" fn moodsift_abi_version() -> u32 {
    2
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
