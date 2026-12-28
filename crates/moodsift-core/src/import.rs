//! Fast bounded CSV line counter / quote-aware field scanner for large imports.

pub fn count_csv_rows(data: &[u8]) -> usize {
    let mut in_quotes = false;
    let mut rows = 0usize;
    let mut has_content = false;
    let mut i = 0;
    while i < data.len() {
        let b = data[i];
        if b == b'"' {
            if in_quotes && i + 1 < data.len() && data[i + 1] == b'"' {
                i += 1;
            } else {
                in_quotes = !in_quotes;
            }
            has_content = true;
        } else if (b == b'\n' || b == b'\r') && !in_quotes {
            if b == b'\r' && i + 1 < data.len() && data[i + 1] == b'\n' {
                i += 1;
            }
            if has_content {
                rows += 1;
                has_content = false;
            }
        } else {
            has_content = true;
        }
        i += 1;
    }
    if has_content {
        rows += 1;
    }
    rows
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_quoted_multiline_csv_rows() {
        let sample = b"Name,Rating\r\n\"A\nB\",4.5\r\n\"C\"\"D\",5.0\r\n";
        assert_eq!(count_csv_rows(sample), 3);
    }
}
