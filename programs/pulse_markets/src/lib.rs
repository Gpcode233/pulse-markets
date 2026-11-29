//! Pulse Markets: two-sided, fully collateralised event markets.
//!
//! Every dollar in the vault backs one YES and one NO share. Exactly one of them
//! pays $1 at settlement, so the losing side funds the winning side and the vault
//! always holds enough. A pm-AMM quotes both sides; LPs fund it and earn the fees.

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

pub mod math;
pub mod pyth;
pub mod state;

use state::*;

declare_id!("9hKk7uXz9aww2Nqvsfx4zKgaKvXwNBYi8Z3tDLKq98wW");

const MIN_OPENING_DEPOSIT: u64 = 10_000_000; // $10
const MAX_LIQUIDITY: u64 = 1_000_000_000_000_000; // $1B
const MIN_LP_SHARES: u64 = 1_000_000;
const MAX_FEE_BPS: u16 = 500;
const MAX_TERM: i64 = 365 * 86_400;
const MIN_CLOSE_GAP: i64 = 60;
const MIN_DISPUTE: i64 = 3_600;
const MAX_DISPUTE: i64 = 7 * 86_400;
const PYTH_MAX_DELAY: i64 = 3_600;
const VOID_AFTER: i64 = 7 * 86_400;

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct CreateArgs {
    pub source: Settlement,
    pub oracle: [u8; 32],
    pub comparator: Comparator,
    pub threshold: i64,
    pub threshold_expo: i32,
    pub close_ts: i64,
    pub expiry_ts: i64,
    pub dispute_secs: i64,
    pub fee_bps: u16,
    /// Normal quantile of the opening YES price, scaled by 2^48.
    pub open_z: i64,
    pub deposit: u64,
}

#[program]
pub mod pulse_markets {
    use super::*;

    /// Open a market and seed its pool. Surplus shares go to the creator.
    pub fn create_market(ctx: Context<CreateMarket>, market_id: [u8; 16], args: CreateArgs) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(args.expiry_ts > now && args.expiry_ts - now <= MAX_TERM, PulseError::BadSchedule);
        require!(args.close_ts > now && args.expiry_ts - args.close_ts >= MIN_CLOSE_GAP, PulseError::BadSchedule);
        require!(args.fee_bps <= MAX_FEE_BPS, PulseError::FeeTooHigh);
        require!((-12..=0).contains(&args.threshold_expo), PulseError::BadExponent);
        require!(args.deposit >= MIN_OPENING_DEPOSIT, PulseError::DepositTooSmall);
        require!(args.deposit <= MAX_LIQUIDITY, PulseError::TooMuchLiquidity);
        if args.source == Settlement::Reporter {
            require!((MIN_DISPUTE..=MAX_DISPUTE).contains(&args.dispute_secs), PulseError::BadSchedule);
            // A dispute only means something if someone else can raise it.
            require!(args.oracle != ctx.accounts.creator.key().to_bytes(), PulseError::ReporterIsCreator);
        }

        let (l, yes, no) = math::open_pool(args.open_z, args.deposit).ok_or(PulseError::BadOpeningPrice)?;
        require!(l <= MAX_LIQUIDITY, PulseError::TooMuchLiquidity);

        ctx.accounts.market.set_inner(Market {
            creator: ctx.accounts.creator.key(),
            market_id,
            usdc_mint: ctx.accounts.usdc_mint.key(),
            source: args.source,
            oracle: args.oracle,
            comparator: args.comparator,
            threshold: args.threshold,
            threshold_expo: args.threshold_expo,
            start_ts: now,
            close_ts: args.close_ts,
            expiry_ts: args.expiry_ts,
            dispute_secs: args.dispute_secs,
            fee_bps: args.fee_bps,
            open_price_ppm: math::price_yes_ppm(args.open_z as i128).ok_or(PulseError::BadOpeningPrice)?,
            l_base: l,
            l_now: l,
            yes_reserve: yes,
            no_reserve: no,
            yes_idle: 0,
            no_idle: 0,
            lp_shares: args.deposit,
            collateral: args.deposit,
            status: Status::Active,
            reading: 0,
            reading_expo: 0,
            proposed_at: 0,
            bump: ctx.bumps.market,
            vault_bump: ctx.bumps.vault,
        });
        ctx.accounts.position.set_inner(Position {
            owner: ctx.accounts.creator.key(),
            market: ctx.accounts.market.key(),
            yes: args.deposit - yes,
            no: args.deposit - no,
            lp: args.deposit,
            bump: ctx.bumps.position,
        });

        token::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.creator_usdc.to_account_info(),
                    mint: ctx.accounts.usdc_mint.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.creator.to_account_info(),
                },
            ),
            args.deposit,
            ctx.accounts.usdc_mint.decimals,
        )
    }

    /// Buy `shares` of either side for at most `max_cost`, fee included.
    pub fn buy(ctx: Context<Trade>, side: Side, shares: u64, max_cost: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(shares > 0, PulseError::ZeroAmount);
        ctx.accounts.open_position(ctx.bumps.position);
        let m = &mut ctx.accounts.market;
        m.require_trading(now)?;
        m.accrue(now)?;

        let cost = math::buy_cost(m.skew(side), shares, m.l_now).ok_or(PulseError::PriceOutOfRange)?;
        let fee = m.fee_on(cost)?;
        let total = cost.checked_add(fee).ok_or(PulseError::Math)?;
        require!(total <= max_cost, PulseError::Slippage);

        // Mint `total` pairs, keep them all in the pool, hand over `shares`.
        let (own, other) = m.reserves_mut(side);
        *own = (*own + cost).checked_sub(shares).ok_or(PulseError::PriceOutOfRange)?;
        *other += cost;
        m.yes_idle += fee;
        m.no_idle += fee;
        m.collateral += total;
        *ctx.accounts.position.shares_mut(side) += shares;

        emit!(Traded {
            market: ctx.accounts.market.key(),
            owner: ctx.accounts.owner.key(),
            side,
            buy: true,
            shares,
            usdc: total,
            fee,
        });
        ctx.accounts.pull(total)
    }

    /// Sell `shares` of either side for at least `min_proceeds`, after the fee.
    pub fn sell(ctx: Context<Trade>, side: Side, shares: u64, min_proceeds: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(shares > 0, PulseError::ZeroAmount);
        ctx.accounts.open_position(ctx.bumps.position);
        let held = ctx.accounts.position.shares_mut(side);
        *held = held.checked_sub(shares).ok_or(PulseError::NotEnoughShares)?;

        let m = &mut ctx.accounts.market;
        m.require_trading(now)?;
        m.accrue(now)?;

        let gross = math::sell_proceeds(m.skew(side), shares, m.l_now).ok_or(PulseError::PriceOutOfRange)?;
        let fee = m.fee_on(gross)?;
        let net = gross - fee;
        require!(net > 0, PulseError::ZeroAmount);
        require!(net >= min_proceeds, PulseError::Slippage);

        // Take the shares, then burn `net` pairs to free the USDC.
        let (own, other) = m.reserves_mut(side);
        *own = (*own + shares).checked_sub(gross).ok_or(PulseError::PriceOutOfRange)?;
        *other = other.checked_sub(gross).ok_or(PulseError::PriceOutOfRange)?;
        m.yes_idle += fee;
        m.no_idle += fee;
        m.collateral -= net;

        emit!(Traded {
            market: ctx.accounts.market.key(),
            owner: ctx.accounts.owner.key(),
            side,
            buy: false,
            shares,
            usdc: net,
            fee,
        });
        ctx.accounts.push(net)
    }

    /// Turn USDC into equal YES and NO.
    pub fn split(ctx: Context<Trade>, amount: u64) -> Result<()> {
        require!(amount > 0, PulseError::ZeroAmount);
        ctx.accounts.market.require_trading(Clock::get()?.unix_timestamp)?;
        ctx.accounts.open_position(ctx.bumps.position);
        ctx.accounts.market.collateral += amount;
        ctx.accounts.position.yes += amount;
        ctx.accounts.position.no += amount;
        ctx.accounts.pull(amount)
    }

    /// Turn equal YES and NO back into USDC, any time before settlement.
    pub fn merge(ctx: Context<Trade>, amount: u64) -> Result<()> {
        require!(amount > 0, PulseError::ZeroAmount);
        require!(!ctx.accounts.market.is_settled(), PulseError::NotActive);
        let p = &mut ctx.accounts.position;
        p.yes = p.yes.checked_sub(amount).ok_or(PulseError::NotEnoughShares)?;
        p.no = p.no.checked_sub(amount).ok_or(PulseError::NotEnoughShares)?;
        ctx.accounts.market.collateral -= amount;
        ctx.accounts.push(amount)
    }

    /// Fund the pool in proportion to what it holds. Surplus shares go to the LP.
    pub fn add_liquidity(ctx: Context<Trade>, amount: u64, min_lp: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(amount > 0, PulseError::ZeroAmount);
        ctx.accounts.open_position(ctx.bumps.position);
        let m = &mut ctx.accounts.market;
        m.require_trading(now)?;
        m.accrue(now)?;

        let (yes, no, supply) = (m.yes_reserve + m.yes_idle, m.no_reserve + m.no_idle, m.lp_shares);
        let lp = math::mul_div(amount, supply, yes.max(no)).ok_or(PulseError::Math)?;
        require!(lp > 0, PulseError::ZeroAmount);
        require!(lp >= min_lp, PulseError::Slippage);

        let part = |v: u64| math::mul_div(v, lp, supply).ok_or(PulseError::Math);
        let yes_in = math::mul_div_ceil(yes, lp, supply).ok_or(PulseError::Math)?.min(amount);
        let no_in = math::mul_div_ceil(no, lp, supply).ok_or(PulseError::Math)?.min(amount);
        let (yes_live, no_live) = (part(m.yes_reserve)?, part(m.no_reserve)?);
        let (base_up, now_up) = (part(m.l_base)?, part(m.l_now)?);
        m.yes_reserve += yes_live;
        m.no_reserve += no_live;
        m.yes_idle += yes_in - yes_live;
        m.no_idle += no_in - no_live;
        m.l_base += base_up;
        m.l_now += now_up;
        require!(m.l_base <= MAX_LIQUIDITY, PulseError::TooMuchLiquidity);
        m.lp_shares += lp;
        m.collateral += amount;

        let p = &mut ctx.accounts.position;
        p.lp += lp;
        p.yes += amount - yes_in;
        p.no += amount - no_in;
        emit!(LiquidityChanged { market: ctx.accounts.market.key(), owner: ctx.accounts.owner.key(), added: true, lp });
        ctx.accounts.pull(amount)
    }

    /// Take a share of the pool out as YES and NO. Merge or redeem to get USDC.
    pub fn remove_liquidity(ctx: Context<Trade>, lp: u64, min_yes: u64, min_no: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(lp > 0, PulseError::ZeroAmount);
        let p = &mut ctx.accounts.position;
        p.lp = p.lp.checked_sub(lp).ok_or(PulseError::NotEnoughShares)?;

        let m = &mut ctx.accounts.market;
        m.accrue(now)?;
        let supply = m.lp_shares;
        let left = supply - lp;
        // Never leave a trading pool empty.
        require!(m.require_trading(now).is_err() || left >= MIN_LP_SHARES, PulseError::PoolWouldBeEmpty);

        let part = |v: u64| math::mul_div(v, lp, supply).ok_or(PulseError::Math);
        let (yr, nr) = (part(m.yes_reserve)?, part(m.no_reserve)?);
        let (yi, ni) = (part(m.yes_idle)?, part(m.no_idle)?);
        require!(yr + yi >= min_yes && nr + ni >= min_no, PulseError::Slippage);
        m.yes_reserve -= yr;
        m.no_reserve -= nr;
        m.yes_idle -= yi;
        m.no_idle -= ni;
        m.l_base = math::mul_div(m.l_base, left, supply).ok_or(PulseError::Math)?;
        m.l_now = math::mul_div(m.l_now, left, supply).ok_or(PulseError::Math)?;
        m.lp_shares = left;

        p.yes += yr + yi;
        p.no += nr + ni;
        emit!(LiquidityChanged { market: ctx.accounts.market.key(), owner: ctx.accounts.owner.key(), added: false, lp });
        Ok(())
    }

    /// Settle from the Pyth update that straddles expiry. Anyone can call.
    pub fn settle_with_pyth(ctx: Context<SettleWithPyth>) -> Result<()> {
        let m = &mut ctx.accounts.market;
        require!(m.source == Settlement::Pyth, PulseError::WrongSource);
        require!(m.status == Status::Active, PulseError::NotActive);
        require!(Clock::get()?.unix_timestamp >= m.expiry_ts, PulseError::NotYetExpired);
        let r = pyth::read_at(&ctx.accounts.price_update, &m.oracle, m.expiry_ts, PYTH_MAX_DELAY)?;
        m.settle(r.price, r.exponent)?;
        emit!(Settled { market: m.key(), status: m.status, reading: m.reading, reading_expo: m.reading_expo });
        Ok(())
    }

    /// The reporter posts a reading, in the threshold's units.
    pub fn propose(ctx: Context<Resolve>, reading: i64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &mut ctx.accounts.market;
        require!(m.source == Settlement::Reporter, PulseError::WrongSource);
        require!(m.status == Status::Active, PulseError::NotActive);
        require!(ctx.accounts.signer.key().to_bytes() == m.oracle, PulseError::Unauthorized);
        require!(now >= m.expiry_ts, PulseError::NotYetExpired);
        m.reading = reading;
        m.reading_expo = m.threshold_expo;
        m.proposed_at = now;
        m.status = Status::Proposed;
        emit!(Proposed { market: m.key(), reading });
        Ok(())
    }

    /// The creator rejects a reading inside the dispute window. Voids the market.
    pub fn dispute(ctx: Context<Resolve>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &mut ctx.accounts.market;
        require!(m.status == Status::Proposed, PulseError::NotProposed);
        require_keys_eq!(ctx.accounts.signer.key(), m.creator, PulseError::Unauthorized);
        require!(now < m.proposed_at + m.dispute_secs, PulseError::DisputeClosed);
        m.status = Status::Void;
        emit!(Settled { market: m.key(), status: m.status, reading: m.reading, reading_expo: m.reading_expo });
        Ok(())
    }

    /// Accept an undisputed reading. Anyone can call.
    pub fn finalize(ctx: Context<Resolve>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &mut ctx.accounts.market;
        require!(m.status == Status::Proposed, PulseError::NotProposed);
        require!(now >= m.proposed_at + m.dispute_secs, PulseError::DisputeOpen);
        let (v, e) = (m.reading, m.reading_expo);
        m.settle(v, e)?;
        emit!(Settled { market: m.key(), status: m.status, reading: v, reading_expo: e });
        Ok(())
    }

    /// Free the funds if no reading arrived in a week. Anyone can call.
    pub fn void_stale(ctx: Context<Resolve>) -> Result<()> {
        let m = &mut ctx.accounts.market;
        require!(m.status == Status::Active, PulseError::NotActive);
        require!(Clock::get()?.unix_timestamp >= m.expiry_ts + VOID_AFTER, PulseError::NotYetExpired);
        m.status = Status::Void;
        emit!(Settled { market: m.key(), status: m.status, reading: 0, reading_expo: 0 });
        Ok(())
    }

    /// Cash in every YES and NO share held, after settlement.
    pub fn redeem(ctx: Context<Trade>) -> Result<()> {
        let p = &mut ctx.accounts.position;
        let amount = ctx.accounts.market.payout(p.yes, p.no)?;
        require!(amount > 0, PulseError::NothingToRedeem);
        p.yes = 0;
        p.no = 0;
        let m = &mut ctx.accounts.market;
        m.collateral = m.collateral.checked_sub(amount).ok_or(PulseError::Math)?;
        emit!(Redeemed { market: m.key(), owner: ctx.accounts.owner.key(), amount });
        ctx.accounts.push(amount)
    }
}

// ---------------------------------------------------------------- accounts

#[derive(Accounts)]
#[instruction(market_id: [u8; 16])]
pub struct CreateMarket<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(
        init, payer = creator, space = 8 + Market::INIT_SPACE,
        seeds = [b"market", creator.key().as_ref(), market_id.as_ref()], bump,
    )]
    pub market: Box<Account<'info, Market>>,
    #[account(
        init, payer = creator, space = 8 + Position::INIT_SPACE,
        seeds = [b"position", market.key().as_ref(), creator.key().as_ref()], bump,
    )]
    pub position: Box<Account<'info, Position>>,
    #[account(constraint = usdc_mint.decimals == 6 @ PulseError::BadMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(
        init, payer = creator, token::mint = usdc_mint, token::authority = market,
        seeds = [b"vault", market.key().as_ref()], bump,
    )]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = usdc_mint, token::authority = creator)]
    pub creator_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Trade<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(
        mut, has_one = usdc_mint,
        seeds = [b"market", market.creator.as_ref(), market.market_id.as_ref()], bump = market.bump,
    )]
    pub market: Box<Account<'info, Market>>,
    #[account(
        init_if_needed, payer = owner, space = 8 + Position::INIT_SPACE,
        seeds = [b"position", market.key().as_ref(), owner.key().as_ref()], bump,
    )]
    pub position: Box<Account<'info, Position>>,
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(mut, seeds = [b"vault", market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = usdc_mint, token::authority = owner)]
    pub owner_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

impl<'info> Trade<'info> {
    fn open_position(&mut self, bump: u8) {
        self.position.owner = self.owner.key();
        self.position.market = self.market.key();
        self.position.bump = bump;
    }

    fn pull(&self, amount: u64) -> Result<()> {
        token::transfer_checked(
            CpiContext::new(
                self.token_program.key(),
                TransferChecked {
                    from: self.owner_usdc.to_account_info(),
                    mint: self.usdc_mint.to_account_info(),
                    to: self.vault.to_account_info(),
                    authority: self.owner.to_account_info(),
                },
            ),
            amount,
            self.usdc_mint.decimals,
        )
    }

    fn push(&self, amount: u64) -> Result<()> {
        let m = &self.market;
        let seeds: &[&[u8]] = &[b"market", m.creator.as_ref(), m.market_id.as_ref(), &[m.bump]];
        token::transfer_checked(
            CpiContext::new_with_signer(
                self.token_program.key(),
                TransferChecked {
                    from: self.vault.to_account_info(),
                    mint: self.usdc_mint.to_account_info(),
                    to: self.owner_usdc.to_account_info(),
                    authority: self.market.to_account_info(),
                },
                &[seeds],
            ),
            amount,
            self.usdc_mint.decimals,
        )
    }
}

#[derive(Accounts)]
pub struct SettleWithPyth<'info> {
    #[account(mut)]
    pub market: Box<Account<'info, Market>>,
    /// CHECK: owner, layout, feed and time are verified in `pyth::read_at`.
    pub price_update: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Resolve<'info> {
    pub signer: Signer<'info>,
    #[account(mut)]
    pub market: Box<Account<'info, Market>>,
}

// ---------------------------------------------------------------- events, errors

#[event]
pub struct Traded {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub side: Side,
    pub buy: bool,
    pub shares: u64,
    pub usdc: u64,
    pub fee: u64,
}

#[event]
pub struct LiquidityChanged {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub added: bool,
    pub lp: u64,
}

#[event]
pub struct Proposed {
    pub market: Pubkey,
    pub reading: i64,
}

#[event]
pub struct Settled {
    pub market: Pubkey,
    pub status: Status,
    pub reading: i64,
    pub reading_expo: i32,
}

#[event]
pub struct Redeemed {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub amount: u64,
}

#[error_code]
pub enum PulseError {
    #[msg("Market is not active")]
    NotActive,
    #[msg("Trading has closed")]
    TradingClosed,
    #[msg("Too early")]
    NotYetExpired,
    #[msg("Market is not settled")]
    NotSettled,
    #[msg("No reading has been proposed")]
    NotProposed,
    #[msg("Dispute window is still open")]
    DisputeOpen,
    #[msg("Dispute window has closed")]
    DisputeClosed,
    #[msg("Amount must be above zero")]
    ZeroAmount,
    #[msg("Not enough shares")]
    NotEnoughShares,
    #[msg("Price moved past your limit")]
    Slippage,
    #[msg("Trade is too large for this pool")]
    PriceOutOfRange,
    #[msg("Nothing to redeem")]
    NothingToRedeem,
    #[msg("Trading pool cannot be emptied")]
    PoolWouldBeEmpty,
    #[msg("Too much liquidity")]
    TooMuchLiquidity,
    #[msg("Opening deposit is too small")]
    DepositTooSmall,
    #[msg("Opening price is out of range")]
    BadOpeningPrice,
    #[msg("Invalid schedule")]
    BadSchedule,
    #[msg("Fee is too high")]
    FeeTooHigh,
    #[msg("Exponent is out of range")]
    BadExponent,
    #[msg("Mint must have 6 decimals")]
    BadMint,
    #[msg("Reporter must differ from creator")]
    ReporterIsCreator,
    #[msg("Wrong settlement source for this market")]
    WrongSource,
    #[msg("Signer is not allowed to do this")]
    Unauthorized,
    #[msg("Not a fully verified Pyth price account")]
    BadPriceAccount,
    #[msg("Wrong price feed")]
    WrongFeed,
    #[msg("Price update does not straddle expiry")]
    WrongPriceTime,
    #[msg("Price is too uncertain")]
    PriceTooUncertain,
    #[msg("Arithmetic error")]
    Math,
}
