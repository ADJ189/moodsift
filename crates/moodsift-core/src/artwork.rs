//! Perceptual 64-bit dHash helper for artwork similarity / adaptive theming.

pub fn dhash64_from_luma_9x8(luma: &[u8; 72]) -> u64 {
    let mut hash: u64 = 0;
    for y in 0..8 {
        for x in 0..8 {
            let left = luma[y * 9 + x];
            let right = luma[y * 9 + x + 1];
            if left > right {
                hash |= 1u64 << (y * 8 + x);
            }
        }
    }
    hash
}

pub fn hamming_distance(a: u64, b: u64) -> u32 {
    (a ^ b).count_ones()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dhash_identical_is_zero_distance() {
        let mut luma = [0u8; 72];
        for (i, v) in luma.iter_mut().enumerate() {
            *v = (i % 9) as u8 * 20;
        }
        let h = dhash64_from_luma_9x8(&luma);
        assert_eq!(hamming_distance(h, h), 0);
    }
}
