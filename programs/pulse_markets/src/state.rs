use anchor_lang::prelude::*;

use crate::{math, PulseError};

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub enum Side {
    Yes,
    No,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub enum Comparator {
    /// YES wins when the reading is at or below the threshold.
    AtOrBelow,
    /// YES wins when the reading is at or above the threshold.
    AtOrAbove,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub enum Settlement {
    /// `oracle` is a Pyth feed id. Anyone can settle.
    Pyth,
    /// `oracle` is a reporter's public key. The creator can dispute.
    Reporter,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub enum Status {
    Active,
    /// A reporter posted a reading; the dispute window is running.
    Proposed,
    YesWon,
    NoWon,
    /// No trustworthy reading. Both sides redeem at the opening price.
    Void,
}

#[account]
#[derive(InitSpace)]
pub struct Market {
    pub creator: Pubkey,
    pub market_id: [u8; 16],
    pub usdc_mint: Pubkey,
    pub source: Settlement,
    pub oracle: [u8; 32],
    pub comparator: Comparator,
    pub threshold: i64,
    pub threshold_expo: i32,
    pub start_ts: i64,
    /// Trading stops here, before the reading is taken at `expiry_ts`.
    pub close_ts: i64,
    pub expiry_ts: i64,
    pub dispute_secs: i64,
    pub fee_bps: u16,
    /// Price of YES at opening, in parts per million. Used only if voided.
    pub open_price_ppm: u32,

    /// Liquidity with the full term left, and as of the last update.
    pub l_base: u64,
    pub l_now: u64,
    /// Pool reserves that are trading.
    pub yes_reserve: u64,
    pub no_reserve: u64,
    /// Pool holdings released by time decay and fees. Owned by LPs, not trading.
    pub yes_idle: u64,
    pub no_idle: u64,
    pub lp_shares: u64,
    /// USDC owed to holders. While trading, equals all YES and also all NO.
    pub collateral: u64,

    pub status: Status,
    pub reading: i64,
    pub reading_expo: i32,
    pub proposed_at: i64,
    pub bump: u8,
    pub vault_bump: u8,
}

impl Market {
    pub fn is_settled(&self) -> bool {
        matches!(self.status, Status::YesWon | Status::NoWon | Status::Void)
    }

    pub fn require_trading(&self, now: i64) -> Result<()> {
        require!(self.status == Status::Active, PulseError::NotActive);
        require!(now < self.close_ts, PulseError::TradingClosed);
        Ok(())
    }

    /// Shrink the trading reserves to match time left, keeping the price fixed.
    pub fn accrue(&mut self, now: i64) -> Result<()> {
        let at = now.clamp(self.start_ts, self.close_ts);
        let span = (self.expiry_ts - self.start_ts) as u64;
        let l = math::decayed(self.l_base, (self.expiry_ts - at) as u64, span);
        if l >= self.l_now {
            return Ok(());
        }
        let yes = math::mul_div(self.yes_reserve, l, self.l_now).ok_or(PulseError::Math)?;
        let no = math::mul_div(self.no_reserve, l, self.l_now).ok_or(PulseError::Math)?;
        self.yes_idle += self.yes_reserve - yes;
        self.no_idle += self.no_reserve - no;
        self.yes_reserve = yes;
        self.no_reserve = no;
        self.l_now = l;
        Ok(())
    }

    /// Reserve imbalance as seen from `side`.
    pub fn skew(&self, side: Side) -> i128 {
        let s = self.no_reserve as i128 - self.yes_reserve as i128;
        if side == Side::Yes { s } else { -s }
    }

    pub fn reserves_mut(&mut self, side: Side) -> (&mut u64, &mut u64) {
        match side {
            Side::Yes => (&mut self.yes_reserve, &mut self.no_reserve),
            Side::No => (&mut self.no_reserve, &mut self.yes_reserve),
        }
    }

    pub fn fee_on(&self, amount: u64) -> Result<u64> {
        Ok(math::mul_div_ceil(amount, self.fee_bps as u64, 10_000).ok_or(PulseError::Math)?)
    }

    /// Settle from a reading, comparing across decimal exponents.
    pub fn settle(&mut self, value: i64, expo: i32) -> Result<()> {
        require!((-12..=12).contains(&expo), PulseError::BadExponent);
        let low = expo.min(self.threshold_expo);
        // i64 * 10^18 fits i128; larger gaps would not.
        require!((expo - low) <= 18 && (self.threshold_expo - low) <= 18, PulseError::BadExponent);
        let scale = |v: i64, e: i32| v as i128 * 10i128.pow((e - low) as u32);
        let (v, t) = (scale(value, expo), scale(self.threshold, self.threshold_expo));
        let yes = match self.comparator {
            Comparator::AtOrBelow => v <= t,
            Comparator::AtOrAbove => v >= t,
        };
        self.reading = value;
        self.reading_expo = expo;
        self.status = if yes { Status::YesWon } else { Status::NoWon };
        Ok(())
    }

    pub fn payout(&self, yes: u64, no: u64) -> Result<u64> {
        Ok(match self.status {
            Status::YesWon => yes,
            Status::NoWon => no,
            Status::Void => {
                let p = self.open_price_ppm as u128;
                let v = yes as u128 * p + no as u128 * (1_000_000 - p);
                (v / 1_000_000) as u64
            }
            _ => return err!(PulseError::NotSettled),
        })
    }
}

/// One person's holdings in one market.
#[account]
#[derive(InitSpace)]
pub struct Position {
    pub owner: Pubkey,
    pub market: Pubkey,
    pub yes: u64,
    pub no: u64,
    pub lp: u64,
    pub bump: u8,
}

impl Position {
    pub fn shares_mut(&mut self, side: Side) -> &mut u64 {
        match side {
            Side::Yes => &mut self.yes,
            Side::No => &mut self.no,
        }
    }
}
