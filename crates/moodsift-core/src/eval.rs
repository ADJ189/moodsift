//! Holdout evaluation helpers (precision@k, DCG/NDCG).

pub fn dcg_gain(rating_stars: f64, rank_index: usize) -> f64 {
    let rel = (rating_stars - 2.5).max(0.0);
    let denom = ((rank_index + 2) as f64).log2();
    (2.0_f64.powf(rel) - 1.0) / denom
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dcg_gain_drops_with_rank() {
        assert!(dcg_gain(5.0, 0) > dcg_gain(5.0, 4));
        assert_eq!(dcg_gain(2.0, 0), 0.0);
    }
}
