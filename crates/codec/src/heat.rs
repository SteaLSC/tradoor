//! The order book heatmap's columns as they are stored and sent: what rested in
//! the book at each price, sampled every few seconds (bins/server/src/heatmap.rs
//! records them; crates/heatmap-wasm reads them in the browser).
//!
//! A column is `ROWS` rows of a price step from row `base` up (rows are
//! `floor(price / step)`), each a size in coins. Sizes are kept on a log scale,
//! sixteen steps a doubling — within 2.2% of what rested, finer than any colour
//! of the heatmap shows — and a column is written as its change from the one
//! before at the same price: a book mostly stands still from one sample to the
//! next, so most rows change by nothing, and a run of rows that did not is one
//! number.
//!
//! ```text
//! count                              varint
//! a column each:
//!   gap                              varint: columns skipped since the one before (the first: its index k)
//!   base                             signed varint: change from the one before's
//!   rows                             runs: unchanged rows (varint), then one change (signed varint),
//!                                    until ROWS rows are told; a run that ends the column needs no change
//! ```
//!
//! Measured on Binance's BTC perpetual: some 110 bytes a column, 64 deflated.

use crate::varint::{self, Reader};

/// Rows a column holds.
pub const ROWS: usize = 256;
/// Log steps a doubling of size.
const PER_DOUBLING: f64 = 16.0;
/// The smallest size told apart from none: a hundredth of a coin.
const UNIT: f64 = 100.0;

/// A size in coins as it is kept: 0 for none.
pub fn quantize(size: f64) -> u32 {
    if !(size > 0.0) {
        return 0;
    }
    ((1.0 + size * UNIT).log2() * PER_DOUBLING).round().clamp(1.0, f64::from(u32::MAX)) as u32
}

/// A kept size back in coins.
pub fn size_of(q: u32) -> f64 {
    if q == 0 { 0.0 } else { ((f64::from(q) / PER_DOUBLING).exp2() - 1.0) / UNIT }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Column {
    /// Its place in time: `floor(time / ms)` at the columns' own `ms`.
    pub k: i64,
    pub base: i64,
    /// `ROWS` kept sizes, the lowest row first.
    pub q: Vec<u32>,
}

/// The columns, oldest first, as bytes.
pub fn encode(columns: &[Column]) -> Vec<u8> {
    let mut out = Vec::with_capacity(columns.len() * 128);
    varint::put_u(&mut out, columns.len() as u64);
    let mut before: Option<&Column> = None;
    for c in columns {
        let (gap, base_was) = match before {
            Some(b) => ((c.k - b.k - 1).max(0) as u64, b.base),
            None => (c.k.max(0) as u64, 0),
        };
        varint::put_u(&mut out, gap);
        varint::put_i(&mut out, c.base - base_was);
        let mut run = 0u64;
        for r in 0..ROWS {
            let was = before.map_or(0, |b| row_at(b, c.base + r as i64));
            let change = i64::from(c.q.get(r).copied().unwrap_or(0)) - i64::from(was);
            if change == 0 {
                run += 1;
            } else {
                varint::put_u(&mut out, run);
                varint::put_i(&mut out, change);
                run = 0;
            }
        }
        if run > 0 {
            varint::put_u(&mut out, run);
        }
        before = Some(c);
    }
    out
}

/// What `encode` wrote, or none where the bytes are not a whole set of columns.
pub fn decode(bytes: &[u8]) -> Option<Vec<Column>> {
    let mut r = Reader::new(bytes);
    let count = r.u()? as usize;
    let mut out: Vec<Column> = Vec::with_capacity(count.min(1 << 16));
    for _ in 0..count {
        let gap = r.u()? as i64;
        let (k, base) = match out.last() {
            Some(b) => (b.k + 1 + gap, b.base + r.i()?),
            None => (gap, r.i()?),
        };
        let mut q = vec![0u32; ROWS];
        let before = out.last();
        let mut row = 0usize;
        while row < ROWS {
            let run = r.u()? as usize;
            for (i, slot) in q.iter_mut().enumerate().skip(row).take(run.min(ROWS - row)) {
                *slot = before.map_or(0, |b| row_at(b, base + i as i64));
            }
            row = row.saturating_add(run);
            if row >= ROWS {
                break;
            }
            let was = before.map_or(0, |b| row_at(b, base + row as i64));
            q[row] = u32::try_from(i64::from(was) + r.i()?).ok()?;
            row += 1;
        }
        out.push(Column { k, base, q });
    }
    r.is_empty().then_some(out)
}

/// A column's kept size at global row `g`, 0 outside it.
fn row_at(c: &Column, g: i64) -> u32 {
    let r = g - c.base;
    if (0..ROWS as i64).contains(&r) { c.q.get(r as usize).copied().unwrap_or(0) } else { 0 }
}

/// Columns folded into wider ones `by` of them across, each the book as it
/// stood at the last of them — a snapshot just before the wider column closes,
/// so liquidity filled or pulled inside it is gone from it, as it was from the book.
pub fn fold(columns: &[Column], by: i64) -> Vec<Column> {
    let mut out: Vec<Column> = Vec::new();
    for c in columns {
        let k = c.k.div_euclid(by.max(1));
        match out.last_mut() {
            Some(o) if o.k == k => (o.base, o.q) = (c.base, c.q.clone()),
            _ => out.push(Column { k, base: c.base, q: c.q.clone() }),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn column(k: i64, base: i64, f: impl Fn(usize) -> f64) -> Column {
        Column { k, base, q: (0..ROWS).map(|r| quantize(f(r))).collect() }
    }

    #[test]
    fn sizes_keep_within_a_few_percent() {
        assert_eq!(quantize(0.0), 0);
        assert_eq!(size_of(0), 0.0);
        for size in [0.01, 0.5, 3.2, 47.0, 1_250.0] {
            let back = size_of(quantize(size));
            assert!((back / size - 1.0).abs() < 0.03, "{size} came back as {back}");
        }
    }

    #[test]
    fn columns_come_back_as_they_went() {
        let a = column(1_000, 2_300, |r| if r % 7 == 0 { 1.5 } else { 0.2 });
        // The next, moved up two rows, a wall added; then a gap of three.
        let b = column(1_001, 2_302, |r| if r == 100 { 40.0 } else if (r + 2) % 7 == 0 { 1.5 } else { 0.2 });
        let c = column(1_005, 2_302, |r| if r == 100 { 40.0 } else if (r + 2) % 7 == 0 { 1.5 } else { 0.2 });
        let bytes = encode(&[a.clone(), b.clone(), c.clone()]);
        assert_eq!(decode(&bytes).unwrap(), vec![a, b, c.clone()]);
        // A column that did not change is a handful of bytes.
        let same = encode(&[c.clone(), Column { k: 1_006, ..c }]);
        assert!(same.len() < encode(&[column(1_005, 2_302, |_| 1.0)]).len() + 6, "{}", same.len());
        assert!(decode(&bytes[..bytes.len() - 1]).is_none());
        assert_eq!(decode(&encode(&[])).unwrap(), vec![]);
    }

    #[test]
    fn folding_keeps_the_book_as_it_stood_at_the_close() {
        let a = column(20, 100, |r| if r == 10 { 9.0 } else { 1.0 });
        let b = column(21, 101, |r| if r == 50 { 5.0 } else { 1.0 });
        let c = column(40, 101, |_| 2.0);
        let f = fold(&[a, b.clone(), c], 20);
        assert_eq!(f.len(), 2);
        assert_eq!((f[0].k, f[1].k), (1, 2));
        // a's wall was eaten before the wider column closed: gone from it.
        assert_eq!((f[0].base, &f[0].q), (b.base, &b.q));
    }
}
