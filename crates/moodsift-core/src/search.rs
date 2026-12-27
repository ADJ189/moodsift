//! Allocation-lean bounded fuzzy subsequence scorer for instant local search.

pub fn fuzzy_match_score(query: &[u8], candidate: &[u8]) -> u32 {
    if query.is_empty() {
        return 0;
    }
    let mut qi = 0usize;
    let mut score = 0u32;
    let mut streak = 0u32;
    for (ci, &cb) in candidate.iter().enumerate() {
        let cl = cb.to_ascii_lowercase();
        let ql = query[qi].to_ascii_lowercase();
        if cl == ql {
            streak += 1;
            score += 10 + streak * 4 + if ci == 0 { 15 } else { 0 };
            qi += 1;
            if qi == query.len() {
                return score;
            }
        } else {
            streak = 0;
        }
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_prefix_beats_scattered_match() {
        let prefix = fuzzy_match_score(b"dune", b"Dune: Part Two");
        let scattered = fuzzy_match_score(b"dune", b"Doctor Unknown Never Ends");
        assert!(prefix > scattered && scattered > 0);
        assert_eq!(fuzzy_match_score(b"zzz", b"Dune"), 0);
    }
}
