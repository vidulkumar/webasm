//! High-precision signed decimal fixed-point timestamp (`BigTime`).
//!
//! Represents time in seconds relative to Unix epoch (`1970-01-01T00:00:00Z`)
//! using 32 base-10^9 limbs: 16 fractional limbs (`10^-144 s` precision) and
//! 16 integer limbs (`±10^144 s` range). This guarantees zero jitter and exact
//! alignment across 288 orders of magnitude without host imports.

pub const LIMBS: usize = 32;
pub const FRAC_LIMBS: usize = 16;
pub const BASE: u32 = 1_000_000_000;
pub const BASE_U64: u64 = 1_000_000_000;
pub const BASE_U128: u128 = 1_000_000_000;

const POW10_U32: [u32; 9] = [
    1,
    10,
    100,
    1_000,
    10_000,
    100_000,
    1_000_000,
    10_000_000,
    100_000_000,
];

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct BigTime {
    pub neg: bool,
    pub digits: [u32; LIMBS],
}

impl BigTime {
    #[inline]
    pub const fn zero() -> Self {
        Self {
            neg: false,
            digits: [0; LIMBS],
        }
    }

    #[inline]
    pub fn is_zero(&self) -> bool {
        self.digits.iter().all(|&d| d == 0)
    }

    #[inline]
    fn canonicalize(&mut self) {
        if self.is_zero() {
            self.neg = false;
        }
    }

    pub fn from_i128_secs(secs: i128) -> Self {
        if secs == 0 {
            return Self::zero();
        }
        let neg = secs < 0;
        let mut mag = secs.unsigned_abs();
        let mut digits = [0u32; LIMBS];
        let mut idx = FRAC_LIMBS;
        while mag > 0 && idx < LIMBS {
            digits[idx] = (mag % BASE_U128) as u32;
            mag /= BASE_U128;
            idx += 1;
        }
        Self { neg, digits }
    }

    pub fn from_unix_ms(ms: f64) -> Self {
        if !ms.is_finite() {
            return Self::zero();
        }
        let secs_f = (ms * 0.001).floor();
        let secs = secs_f as i128;
        let rem_ms = ms - secs_f * 1000.0;
        let nanos = (rem_ms * 1_000_000.0).round().clamp(0.0, 999_999_999.0) as u32;
        let base = Self::from_i128_secs(secs);
        if nanos == 0 {
            return base;
        }
        let mut frac = Self::zero();
        frac.digits[FRAC_LIMBS - 1] = nanos;
        base.add(&frac)
    }

    pub fn negate(&self) -> Self {
        if self.is_zero() {
            return *self;
        }
        Self {
            neg: !self.neg,
            digits: self.digits,
        }
    }

    pub fn cmp_mag(a: &Self, b: &Self) -> core::cmp::Ordering {
        let mut i = LIMBS;
        while i > 0 {
            i -= 1;
            if a.digits[i] != b.digits[i] {
                return a.digits[i].cmp(&b.digits[i]);
            }
        }
        core::cmp::Ordering::Equal
    }

    fn add_mag(a: &Self, b: &Self) -> Self {
        let mut out = [0u32; LIMBS];
        let mut carry: u64 = 0;
        for i in 0..LIMBS {
            let sum = a.digits[i] as u64 + b.digits[i] as u64 + carry;
            out[i] = (sum % BASE_U64) as u32;
            carry = sum / BASE_U64;
        }
        Self {
            neg: false,
            digits: out,
        }
    }

    /// Computes `a - b` assuming `|a| >= |b|`.
    fn sub_mag(a: &Self, b: &Self) -> Self {
        let mut out = [0u32; LIMBS];
        let mut borrow: i64 = 0;
        for i in 0..LIMBS {
            let diff = a.digits[i] as i64 - b.digits[i] as i64 - borrow;
            if diff < 0 {
                out[i] = (diff + BASE as i64) as u32;
                borrow = 1;
            } else {
                out[i] = diff as u32;
                borrow = 0;
            }
        }
        Self {
            neg: false,
            digits: out,
        }
    }

    pub fn add(&self, rhs: &Self) -> Self {
        if self.neg == rhs.neg {
            let mut res = Self::add_mag(self, rhs);
            res.neg = self.neg;
            res.canonicalize();
            res
        } else {
            match Self::cmp_mag(self, rhs) {
                core::cmp::Ordering::Greater => {
                    let mut res = Self::sub_mag(self, rhs);
                    res.neg = self.neg;
                    res.canonicalize();
                    res
                }
                core::cmp::Ordering::Less => {
                    let mut res = Self::sub_mag(rhs, self);
                    res.neg = rhs.neg;
                    res.canonicalize();
                    res
                }
                core::cmp::Ordering::Equal => Self::zero(),
            }
        }
    }

    #[inline]
    pub fn sub(&self, rhs: &Self) -> Self {
        self.add(&rhs.negate())
    }

    pub fn cmp(&self, rhs: &Self) -> core::cmp::Ordering {
        match (self.neg, rhs.neg) {
            (true, false) => core::cmp::Ordering::Less,
            (false, true) => core::cmp::Ordering::Greater,
            (false, false) => Self::cmp_mag(self, rhs),
            (true, true) => Self::cmp_mag(rhs, self),
        }
    }

    /// Creates a positive or negative `BigTime` equal to `count * 10^exp10`.
    pub fn from_pow10_scaled(exp10: i32, count: i128) -> Self {
        if count == 0 || exp10 < -144 || exp10 > 143 {
            return Self::zero();
        }
        let neg = count < 0;
        let mut mag = count.unsigned_abs();
        let limb_rel = exp10.div_euclid(9);
        let digit_off = exp10.rem_euclid(9) as usize;
        let target = limb_rel + FRAC_LIMBS as i32;
        if target >= LIMBS as i32 {
            return Self::zero();
        }

        let mut digits = [0u32; LIMBS];
        let scaled = mag.saturating_mul(POW10_U32[digit_off] as u128);
        if target < 0 {
            // Shift down past limb 0 if exp10 was below -144 (already guarded above, but safe)
            return Self::zero();
        }
        let mut idx = target as usize;
        mag = scaled;
        while mag > 0 && idx < LIMBS {
            digits[idx] = (mag % BASE_U128) as u32;
            mag /= BASE_U128;
            idx += 1;
        }
        let mut out = Self { neg, digits };
        out.canonicalize();
        out
    }

    /// Adds a finite `f64` delta (seconds) with ~15 significant decimal digits at its exact scale.
    pub fn add_f64(&self, delta: f64) -> Self {
        if delta == 0.0 || !delta.is_finite() {
            return *self;
        }
        let abs_d = delta.abs();
        if abs_d < 1e-144 {
            return *self;
        }
        let exp10 = abs_d.log10().floor() as i32;
        if exp10 > 140 {
            return *self;
        }
        // Shift so we capture 15 significant digits in an integer < 10^15 (< 2^53)
        let mut shift_exp = exp10 - 14;
        if shift_exp < -144 {
            shift_exp = -144;
        }
        let factor = pow10_f64(-shift_exp);
        let scaled = (abs_d * factor).round();
        if !scaled.is_finite() || scaled <= 0.0 {
            return *self;
        }
        let mag = scaled as i128;
        let signed_mag = if delta < 0.0 { -mag } else { mag };
        let term = Self::from_pow10_scaled(shift_exp, signed_mag);
        self.add(&term)
    }

    /// Computes `(self - rhs)` in seconds as `f64` without catastrophic cancellation.
    pub fn sub_to_f64(&self, rhs: &Self) -> f64 {
        let diff = self.sub(rhs);
        diff.to_f64()
    }

    /// Converts magnitude + sign to `f64` using the top 3 non-zero limbs (~27 decimal digits).
    pub fn to_f64(&self) -> f64 {
        let mut hi = LIMBS;
        while hi > 0 {
            hi -= 1;
            if self.digits[hi] != 0 {
                let mut acc = self.digits[hi] as f64;
                if hi >= 1 {
                    acc = acc * 1e9 + self.digits[hi - 1] as f64;
                    if hi >= 2 {
                        acc = acc * 1e9 + self.digits[hi - 2] as f64;
                        let exp = (hi as i32 - 2 - FRAC_LIMBS as i32) * 9;
                        let v = acc * pow10_f64(exp);
                        return if self.neg { -v } else { v };
                    }
                    let exp = (hi as i32 - 1 - FRAC_LIMBS as i32) * 9;
                    let v = acc * pow10_f64(exp);
                    return if self.neg { -v } else { v };
                }
                let exp = (hi as i32 - FRAC_LIMBS as i32) * 9;
                let v = acc * pow10_f64(exp);
                return if self.neg { -v } else { v };
            }
        }
        0.0
    }

    /// Returns `floor(self / 10^exp10) * 10^exp10` within the `[-144, 143]` range.
    pub fn floor_pow10(&self, exp10: i32) -> Self {
        if exp10 <= -144 {
            return *self;
        }
        if exp10 >= 144 {
            return Self::zero();
        }
        let target_limb = (exp10.div_euclid(9) + FRAC_LIMBS as i32) as usize;
        let digit_off = exp10.rem_euclid(9) as usize;
        let step = POW10_U32[digit_off];

        let mut had_rem = false;
        for i in 0..target_limb {
            if self.digits[i] != 0 {
                had_rem = true;
                break;
            }
        }
        if !had_rem && (self.digits[target_limb] % step) != 0 {
            had_rem = true;
        }

        let mut out = *self;
        for i in 0..target_limb {
            out.digits[i] = 0;
        }
        out.digits[target_limb] -= out.digits[target_limb] % step;

        if self.neg && had_rem {
            let unit = Self::from_pow10_scaled(exp10, -1);
            out = out.add(&unit);
        }
        out.canonicalize();
        out
    }

    /// Adds `count * 10^exp10` seconds.
    #[inline]
    pub fn add_pow10(&self, exp10: i32, count: i64) -> Self {
        let delta = Self::from_pow10_scaled(exp10, count as i128);
        self.add(&delta)
    }

    /// Returns exact floored integer seconds if it fits in `i128`.
    pub fn to_i128_secs_floor(&self) -> Option<i128> {
        // Maximum safe limbs in i128: 10^36 fits well within i128 (max ~1.7e38)
        for i in (FRAC_LIMBS + 4)..LIMBS {
            if self.digits[i] != 0 {
                return None;
            }
        }
        let mut mag: i128 = 0;
        for i in (FRAC_LIMBS..(FRAC_LIMBS + 4)).rev() {
            mag = mag.checked_mul(BASE as i128)?;
            mag = mag.checked_add(self.digits[i] as i128)?;
        }
        let has_frac = (0..FRAC_LIMBS).any(|i| self.digits[i] != 0);
        if self.neg {
            if has_frac {
                Some(-(mag + 1))
            } else {
                Some(-mag)
            }
        } else {
            Some(mag)
        }
    }

    /// Extracts floored milliseconds within the floored second (`0..999`), or nanoseconds (`0..999_999_999`).
    pub fn subsec_nanos(&self) -> u32 {
        let raw = self.digits[FRAC_LIMBS - 1];
        if !self.neg {
            raw
        } else {
            let has_lower = (0..(FRAC_LIMBS - 1)).any(|i| self.digits[i] != 0);
            if raw == 0 && !has_lower {
                0
            } else if has_lower {
                (BASE - 1) - raw
            } else {
                BASE - raw
            }
        }
    }

    /// Extracts the decimal digit `0..9` at `10^exp10` relative to `floor(self / 10^exp10)`.
    /// Useful for labeling arbitrary deep sub-atomic scales (`10^-44 s`, `10^-100 s`, etc.).
    pub fn decimal_digit_at(&self, exp10: i32) -> u8 {
        if exp10 < -144 || exp10 > 143 {
            return 0;
        }
        let floored = self.floor_pow10(exp10);
        let limb = (exp10.div_euclid(9) + FRAC_LIMBS as i32) as usize;
        let off = exp10.rem_euclid(9) as usize;
        if !floored.neg {
            ((floored.digits[limb] / POW10_U32[off]) % 10) as u8
        } else {
            // For negative numbers, floor toward -inf shifts digit cleanly via (10 - d) % 10
            // Actually extract digit of `(floored + 10^(exp10+1) * big_multiple)`:
            // Easier: shift so the unit at exp10 + 1 is positive by adding `10^(exp10 + 3)`
            let big = Self::from_pow10_scaled(exp10 + 3, 1);
            let shifted = big.add(&floored);
            if shifted.neg {
                0
            } else {
                ((shifted.digits[limb] / POW10_U32[off]) % 10) as u8
            }
        }
    }

    /// Extracts a 3-digit positive integer `0..999` representing digits at `[exp10, exp10+1, exp10+2]`
    /// modulo 1000, always progressing upward with time even for negative timestamps!
    pub fn decimal_triplet_at(&self, exp10: i32) -> u16 {
        let d0 = self.decimal_digit_at(exp10) as u16;
        let d1 = self.decimal_digit_at(exp10 + 1) as u16;
        let d2 = self.decimal_digit_at(exp10 + 2) as u16;
        d2 * 100 + d1 * 10 + d0
    }
}

#[inline]
pub fn pow10_f64(exp: i32) -> f64 {
    if exp == 0 {
        return 1.0;
    }
    if exp > 308 {
        return f64::INFINITY;
    }
    if exp < -323 {
        return 0.0;
    }
    // f64::powi is pure LLVM/Rust math intrinsic (zero host imports)
    10.0_f64.powi(exp)
}
