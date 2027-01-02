//! Deterministic ranking utilities (seeded FNV/murmur hash for exploration slice).

pub fn seeded_hash(seed: i32, bytes: &[u8]) -> f64 {
    let mut h: u32 = (seed as u32) ^ 2166136261;
    for &b in bytes {
        h ^= b as u32;
        h = h.wrapping_mul(16777619);
    }
    h ^= h >> 16;
    h = h.wrapping_mul(0x7feb352d);
    h ^= h >> 15;
    h = h.wrapping_mul(0x846ca68b);
    h ^= h >> 16;
    (h as f64) / 4294967296.0
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::score::{bayesian_quality, calibrate_match_v2, cosine_similarity};

    #[test]
    fn calibrate_monotonic_and_clamped() {
        assert_eq!(calibrate_match_v2(f64::NAN), 50);
        let low = calibrate_match_v2(-5.0);
        let mid = calibrate_match_v2(0.2);
        let high = calibrate_match_v2(5.0);
        assert!(low >= 1 && low <= mid && mid <= high && high <= 99);
        assert_eq!(mid, 50);
    }

    #[test]
    fn bayesian_smooths_low_votes() {
        let low_votes = bayesian_quality(9.5, 2.0);
        let high_votes = bayesian_quality(9.5, 10_000.0);
        assert!(high_votes > low_votes);
        assert!((low_votes - 0.6715).abs() < 0.01);
    }

    #[test]
    fn cosine_handles_zero_vectors() {
        assert_eq!(cosine_similarity(&[0.0, 0.0], &[1.0, 2.0]), 0.0);
        assert!((cosine_similarity(&[1.0, 0.0], &[1.0, 0.0]) - 1.0).abs() < 1e-9);
    }

    #[test]
    fn seeded_hash_is_deterministic() {
        let a = seeded_hash(42, b"movie:123");
        let b = seeded_hash(42, b"movie:123");
        assert_eq!(a, b);
        assert!((0.0..1.0).contains(&a));
    }
}
