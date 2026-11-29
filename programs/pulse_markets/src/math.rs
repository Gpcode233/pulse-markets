//! pm-AMM pricing in integer arithmetic (Q48 fixed point).
//!
//! With YES reserve x, NO reserve y and liquidity L, let z = (y - x) / L. Then
//!
//!   price of YES = Phi(z)          y = L * g(z)
//!   price of NO  = Phi(-z)         x = L * g(-z)        g(z) = z*Phi(z) + phi(z)
//!
//! Buying n YES moves z to z + n/L and costs L * (g(z + n/L) - g(z)). NO is the
//! mirror image. g(-a) is computed directly and g(a) as a + g(-a), so buying n
//! of each side costs n up to rounding.

pub const Q: u32 = 48;
pub const ONE: u64 = 1 << Q;
/// Prices stay inside Phi(+-3.5), about 0.02% to 99.98%.
pub const Z_MAX: u64 = 7 * ONE / 2;
/// Markets open between roughly 1% and 99%.
pub const Z_OPEN_MAX: u64 = ONE / 100 * 233;

const LN2: u64 = 195_103_586_505_167;
const INV_SQRT_2PI: u64 = 112_292_269_084_889;

fn mul(a: u64, b: u64) -> u64 {
    ((a as u128 * b as u128) >> Q) as u64
}

/// exp(-u) for u in [0, 8].
fn exp_neg(u: u64) -> u64 {
    let (k, r) = (u / LN2, u % LN2);
    let (mut sum, mut term) = (ONE as i64, ONE);
    for n in 1..18u64 {
        term = mul(term, r) / n;
        if term == 0 {
            break;
        }
        if n % 2 == 1 {
            sum -= term as i64
        } else {
            sum += term as i64
        }
    }
    (sum as u64) >> k
}

/// (phi(a), Phi(-a)) for 0 <= a <= Z_MAX.
fn density_and_tail(a: u64) -> (u64, u64) {
    let a2 = mul(a, a);
    let phi = mul(INV_SQRT_2PI, exp_neg(a2 / 2));
    // Phi(a) - 1/2 = phi(a) * (a + a^3/3 + a^5/15 + ...)
    let (mut sum, mut term, mut k) = (a, a, 3u64);
    while term > 0 && k < 200 {
        term = mul(term, a2) / k;
        sum += term;
        k += 2;
    }
    (phi, (ONE / 2).saturating_sub(mul(phi, sum)))
}

/// g(z), or None outside the supported range.
pub fn g(z: i128) -> Option<u64> {
    let a = z.unsigned_abs();
    if a > Z_MAX as u128 {
        return None;
    }
    let a = a as u64;
    let (phi, tail) = density_and_tail(a);
    let h = phi.saturating_sub(mul(a, tail));
    Some(if z < 0 { h } else { a + h })
}

/// Price of YES in parts per million.
pub fn price_yes_ppm(z: i128) -> Option<u32> {
    let a = z.unsigned_abs();
    if a > Z_MAX as u128 {
        return None;
    }
    let (_, tail) = density_and_tail(a as u64);
    let p = if z < 0 { tail } else { ONE - tail };
    Some(((p as u128 * 1_000_000) >> Q) as u32)
}

pub fn z_of(skew: i128, l: u64) -> Option<i128> {
    if l == 0 {
        return None;
    }
    skew.checked_mul(ONE as i128).map(|v| v.div_euclid(l as i128))
}

/// Cushion that keeps approximation error on the pool's side of every trade.
fn margin(l: u64) -> u128 {
    (l >> 36) as u128 + 1
}

/// Value moved when the quoted side's skew goes from `from` to `to` (to > from),
/// and whether it was rounded down.
fn curve(from: i128, to: i128, l: u64) -> Option<(u128, bool)> {
    let lo = g(z_of(from, l)?)?;
    let hi = g(z_of(to, l)?)?;
    let v = l as u128 * hi.saturating_sub(lo) as u128;
    Some((v >> Q, v & (ONE as u128 - 1) != 0))
}

/// USDC needed to buy `n` shares. `skew` is (other reserve - this side's reserve).
pub fn buy_cost(skew: i128, n: u64, l: u64) -> Option<u64> {
    let (v, rem) = curve(skew, skew + n as i128, l)?;
    let c = v + rem as u128 + margin(l);
    // A $1 claim never costs more than $1.
    Some(c.min(n as u128) as u64)
}

/// USDC returned for selling `n` shares.
pub fn sell_proceeds(skew: i128, n: u64, l: u64) -> Option<u64> {
    let (v, _) = curve(skew - n as i128, skew, l)?;
    Some(v.saturating_sub(margin(l)).min(n as u128) as u64)
}

/// Opening (L, yes reserve, no reserve) for a deposit at a given z.
pub fn open_pool(z: i64, deposit: u64) -> Option<(u64, u64, u64)> {
    let a = z.unsigned_abs();
    if a > Z_OPEN_MAX {
        return None;
    }
    let big = g(a as i128)?;
    let small = g(-(a as i128))?;
    let l = u64::try_from(((deposit as u128) << Q) / big as u128).ok()?;
    let minor = ((l as u128 * small as u128) >> Q) as u64;
    Some(if z >= 0 { (l, minor, deposit) } else { (l, deposit, minor) })
}

/// L * sqrt(remaining / span). Liquidity fades as the event approaches.
pub fn decayed(l_base: u64, remaining: u64, span: u64) -> u64 {
    if remaining >= span {
        return l_base;
    }
    let ratio = ((remaining as u128) << 62) / span as u128;
    let root = isqrt(ratio as u64); // Q31
    ((l_base as u128 * root as u128) >> 31) as u64
}

fn isqrt(n: u64) -> u64 {
    let (mut rem, mut root, mut bit) = (n, 0u64, 1u64 << 62);
    while bit > n {
        bit >>= 2;
    }
    while bit != 0 {
        if rem >= root + bit {
            rem -= root + bit;
            root = (root >> 1) + bit;
        } else {
            root >>= 1;
        }
        bit >>= 2;
    }
    root
}

pub fn mul_div(a: u64, b: u64, c: u64) -> Option<u64> {
    if c == 0 {
        return None;
    }
    u64::try_from(a as u128 * b as u128 / c as u128).ok()
}

pub fn mul_div_ceil(a: u64, b: u64, c: u64) -> Option<u64> {
    if c == 0 {
        return None;
    }
    u64::try_from((a as u128 * b as u128).div_ceil(c as u128)).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn q(v: f64) -> i128 {
        (v * ONE as f64) as i128
    }

    #[test]
    fn constants_are_right() {
        assert_eq!(LN2, (std::f64::consts::LN_2 * ONE as f64).round() as u64);
        assert!((INV_SQRT_2PI as f64 / ONE as f64 - 0.398_942_280_401_432_7).abs() < 1e-14);
    }

    #[test]
    fn matches_reference_normal_table() {
        for (z, p) in [
            (0.0, 0.5),
            (0.5, 0.691462461),
            (1.0, 0.841344746),
            (1.96, 0.975002105),
            (3.0, 0.998650102),
            (3.5, 0.999767371),
        ] {
            assert!((price_yes_ppm(q(z)).unwrap() as f64 / 1e6 - p).abs() < 2e-6, "{z}");
            assert!((price_yes_ppm(q(-z)).unwrap() as f64 / 1e6 - (1.0 - p)).abs() < 2e-6, "-{z}");
        }
    }

    #[test]
    fn g_matches_reference() {
        // g(-a) = phi(a) - a * Phi(-a)
        for (a, want) in [(0.0, 0.39894228040), (1.0, 0.08331547058), (2.0, 0.00849070261)] {
            let got = g(q(-a)).unwrap() as f64 / ONE as f64;
            assert!((got - want).abs() < 2e-8, "{a}: {got}");
        }
        assert!(g(Z_MAX as i128 + 1).is_none());
        assert!(g(-(Z_MAX as i128) - 1).is_none());
    }

    #[test]
    fn g_is_monotone_and_convex() {
        let pts: Vec<i128> =
            (-350..=350).map(|i| g(i * ONE as i128 / 100).unwrap() as i128).collect();
        for w in pts.windows(3) {
            assert!(w[1] >= w[0] && w[2] - w[1] >= w[1] - w[0]);
        }
    }

    #[test]
    fn both_sides_together_cost_a_dollar() {
        for l in [5_000_000u64, 1_000_000_000, 1_000_000_000_000] {
            for s in [-2.0, -0.7, 0.0, 0.4, 2.0] {
                let skew = (s * l as f64) as i128;
                let n = l / 10;
                let yes = buy_cost(skew, n, l).unwrap();
                let no = buy_cost(-(skew + n as i128), n, l).unwrap();
                assert!(yes + no >= n, "{yes}+{no}<{n}");
                assert!(yes + no <= n + 2 * margin(l) as u64 + 4);
            }
        }
    }

    #[test]
    fn round_trips_and_splits_never_profit() {
        let mut seed = 7u64;
        let mut rnd = |m: u64| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed % m
        };
        for _ in 0..20_000 {
            let l = 4_000_000 + rnd(1_000_000_000_000);
            let skew = rnd(4 * l) as i128 - 2 * l as i128;
            let n = 1 + rnd(l);
            let cost = buy_cost(skew, n, l).unwrap();
            assert!(cost <= n);
            assert!(sell_proceeds(skew + n as i128, n, l).unwrap() <= cost);
            let a = n / 2;
            if a > 0 {
                let split = buy_cost(skew, a, l).unwrap()
                    + buy_cost(skew + a as i128, n - a, l).unwrap();
                assert!(split + 1 >= cost);
            }
        }
    }

    #[test]
    fn decay_follows_square_root() {
        assert_eq!(decayed(1_000_000, 100, 100), 1_000_000);
        assert!((decayed(1_000_000, 25, 100) as i64 - 500_000).abs() <= 1);
        assert_eq!(decayed(1_000_000, 0, 100), 0);
        for n in [0u64, 1, 2, 3, 4, 15, 16, 1 << 40, 1 << 62] {
            let r = isqrt(n);
            assert!(r * r <= n && (r + 1) * (r + 1) > n);
        }
    }

    #[test]
    fn opening_pool_is_on_curve() {
        for z in [-2.3, -0.772, 0.0, 1.1, 2.3] {
            let (l, x, y) = open_pool(q(z) as i64, 1_000_000_000).unwrap();
            let z2 = z_of(y as i128 - x as i128, l).unwrap();
            assert!((z2 - q(z)).abs() < q(1e-6));
            assert_eq!(x.max(y), 1_000_000_000);
        }
        assert!(open_pool(i64::MIN, 1).is_none());
    }
}
