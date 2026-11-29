//! Minimal reader for Pyth `PriceUpdateV2` accounts (Pyth Solana Receiver).

use anchor_lang::prelude::*;

use crate::PulseError;

pub const RECEIVER: Pubkey = pubkey!("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
/// sha256("account:PriceUpdateV2")[..8]
pub const DISCRIMINATOR: [u8; 8] = [34, 241, 35, 99, 157, 126, 244, 205];
const FULL_VERIFICATION: u8 = 1;

#[derive(AnchorDeserialize)]
struct PriceMessage {
    feed_id: [u8; 32],
    price: i64,
    conf: u64,
    exponent: i32,
    publish_time: i64,
    prev_publish_time: i64,
}

pub struct Reading {
    pub price: i64,
    pub exponent: i32,
}

/// The one Pyth update that straddles `at`: published at or after it, with the
/// previous update before it. Nobody can pick a friendlier price.
pub fn read_at(account: &AccountInfo, feed_id: &[u8; 32], at: i64, max_delay: i64) -> Result<Reading> {
    require_keys_eq!(*account.owner, RECEIVER, PulseError::BadPriceAccount);
    let data = account.try_borrow_data()?;
    // discriminator, write authority, verification level
    require!(data.len() > 41 && data[..8] == DISCRIMINATOR, PulseError::BadPriceAccount);
    // Partially verified updates carry an extra byte and are not accepted.
    require!(data[40] == FULL_VERIFICATION, PulseError::BadPriceAccount);
    let m = PriceMessage::deserialize(&mut &data[41..]).map_err(|_| PulseError::BadPriceAccount)?;

    require!(m.feed_id == *feed_id, PulseError::WrongFeed);
    require!(m.publish_time >= at && m.prev_publish_time < at, PulseError::WrongPriceTime);
    require!(m.publish_time <= at.saturating_add(max_delay), PulseError::WrongPriceTime);
    // Confidence interval within 2% of price.
    require!(m.price > 0 && (m.conf as u128) * 50 <= m.price as u128, PulseError::PriceTooUncertain);
    Ok(Reading { price: m.price, exponent: m.exponent })
}
