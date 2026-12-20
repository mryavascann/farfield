#![no_std]
//! Farfield opens a classic account, creates its USDC trustline, and pays
//! aid in one transaction. The recipient signs trust offline, the officer signs
//! an attestation offline, and the admin authorizes the payout.

#[cfg(test)] mod prop_test;
#[cfg(test)]
mod test;
mod types;

use soroban_sdk::{
    contract, contractimpl, token, vec, xdr::ToXdr, Address, Bytes, BytesN, Env, IntoVal, Symbol,
    Vec,
};
use types::Key;
pub use types::{Claim, Config, Error, Officer, Opened, Opening, Paid, Stats, Tranche, Unbound};

const LEDGERS_PER_DAY: u32 = 17_280;
const SECONDS_PER_DAY: u64 = 86_400;
/// Records live 45 days past their last write: one monthly tranche cycle plus slack.
/// Storage rent is paid up front, so a longer lifetime makes every opening cost more.
const RECORD_TTL: u32 = 45 * LEDGERS_PER_DAY;
const DAILY_COUNTER_TTL: u32 = 2 * LEDGERS_PER_DAY;

#[contract]
pub struct Disburser;

#[contractimpl]
impl Disburser {
    /// The deployer sets the admin, asset contracts, opening reserve and payout limit.
    pub fn __constructor(
        env: Env,
        admin: Address,
        xlm: Address,
        usdc: Address,
        opening_xlm: i128,
        first_tranche_cap: i128,
    ) -> Result<(), Error> {
        positive(opening_xlm)?;
        positive(first_tranche_cap)?;
        let config = Config {
            admin,
            xlm,
            usdc,
            opening_xlm,
            first_tranche_cap,
        };
        let instance = env.storage().instance();
        instance.set(&Key::Config, &config);
        instance.set(&Key::Stats, &Stats::default());
        instance.extend_ttl(RECORD_TTL, RECORD_TTL);
        Ok(())
    }

    /// The admin registers or updates an officer without resetting the daily count.
    pub fn set_officer(env: Env, officer: BytesN<32>, daily_cap: u32, active: bool) {
        authorize_admin(&env);
        let key = Key::Officer(officer);
        let storage = env.storage().persistent();
        storage.set(&key, &Officer { daily_cap, active });
        storage.extend_ttl(&key, RECORD_TTL, RECORD_TTL);
    }

    /// The admin opens or rebinds attested claims and funds their recipients atomically.
    pub fn open_and_pay(env: Env, items: Vec<Opening>) -> Result<(), Error> {
        let config = authorize_admin(&env);
        if items.is_empty() {
            return Err(Error::EmptyBatch);
        }
        let mut stats = Self::stats(env.clone());
        for item in items {
            open_one(&env, &config, item, &mut stats)?;
        }
        env.storage().instance().set(&Key::Stats, &stats);
        Ok(())
    }

    /// The admin pays the next numbered tranche of each bound claim.
    pub fn pay_tranche(env: Env, items: Vec<Tranche>) -> Result<(), Error> {
        let config = authorize_admin(&env);
        if items.is_empty() {
            return Err(Error::EmptyBatch);
        }
        let mut stats = Self::stats(env.clone());
        for item in items {
            positive(item.amount)?;
            let mut claim = bound_claim(&env, &item.claim_id)?;
            if item.tranche != claim.tranches_paid.checked_add(1).unwrap() {
                return Err(Error::WrongTranche);
            }
            transfer_usdc(&env, &config, &claim.recipient, item.amount);
            claim.tranches_paid = item.tranche;
            claim.total_paid = claim.total_paid.checked_add(item.amount).unwrap();
            save_claim(&env, &item.claim_id, &claim);
            stats.total_paid = stats.total_paid.checked_add(item.amount).unwrap();
            Paid {
                claim_id: item.claim_id,
                tranche: item.tranche,
                amount: item.amount,
            }
            .publish(&env);
        }
        env.storage().instance().set(&Key::Stats, &stats);
        Ok(())
    }

    /// The admin releases a claim for rebinding while preserving its payment history.
    pub fn unbind(env: Env, claim_id: BytesN<32>) -> Result<(), Error> {
        authorize_admin(&env);
        let mut claim = bound_claim(&env, &claim_id)?;
        claim.bound = false;
        save_claim(&env, &claim_id, &claim);
        Unbound { claim_id }.publish(&env);
        Ok(())
    }

    /// The admin withdraws a positive amount of either configured asset.
    pub fn withdraw(env: Env, token: Address, to: Address, amount: i128) -> Result<(), Error> {
        let config = authorize_admin(&env);
        if token != config.xlm && token != config.usdc {
            return Err(Error::InvalidToken);
        }
        positive(amount)?;
        token::Client::new(&env, &token).transfer(&env.current_contract_address(), &to, &amount);
        Ok(())
    }

    /// Anyone can read a claim's binding and payment history.
    pub fn claim(env: Env, claim_id: BytesN<32>) -> Option<Claim> {
        env.storage().persistent().get(&Key::Claim(claim_id))
    }

    /// Anyone can look up an officer by Ed25519 public key.
    pub fn officer(env: Env, officer: BytesN<32>) -> Option<Officer> {
        env.storage().persistent().get(&Key::Officer(officer))
    }

    /// Anyone can read the immutable deployment settings.
    pub fn config(env: Env) -> Config {
        env.storage().instance().get(&Key::Config).unwrap()
    }

    /// Anyone can read cumulative openings and USDC payouts.
    pub fn stats(env: Env) -> Stats {
        env.storage().instance().get(&Key::Stats).unwrap()
    }

    /// Anyone can obtain the network- and contract-specific bytes an officer signs.
    pub fn attestation_payload(env: Env, claim_id: BytesN<32>, recipient: Address) -> Bytes {
        let mut bytes = Bytes::from_slice(&env, b"Farfield/attest/v1");
        bytes.append(&env.ledger().network_id().into());
        bytes.append(&env.current_contract_address().to_xdr(&env));
        bytes.append(&claim_id.into());
        bytes.append(&recipient.to_xdr(&env));
        bytes
    }
}

fn positive(amount: i128) -> Result<(), Error> {
    if amount <= 0 {
        return Err(Error::InvalidAmount);
    }
    Ok(())
}

fn authorize_admin(env: &Env) -> Config {
    let config = Disburser::config(env.clone());
    config.admin.require_auth();
    env.storage().instance().extend_ttl(RECORD_TTL, RECORD_TTL);
    config
}

fn bound_claim(env: &Env, id: &BytesN<32>) -> Result<Claim, Error> {
    let claim = Disburser::claim(env.clone(), id.clone()).ok_or(Error::ClaimNotFound)?;
    if !claim.bound {
        return Err(Error::ClaimUnbound);
    }
    Ok(claim)
}

fn save_claim(env: &Env, id: &BytesN<32>, claim: &Claim) {
    let key = Key::Claim(id.clone());
    let storage = env.storage().persistent();
    storage.set(&key, claim);
    storage.extend_ttl(&key, RECORD_TTL, RECORD_TTL);
}

fn verify_officer(env: &Env, item: &Opening) -> Result<Officer, Error> {
    let officer =
        Disburser::officer(env.clone(), item.officer.clone()).ok_or(Error::UnknownOfficer)?;
    if !officer.active {
        return Err(Error::OfficerInactive);
    }
    let payload =
        Disburser::attestation_payload(env.clone(), item.claim_id.clone(), item.recipient.clone());
    env.crypto()
        .ed25519_verify(&item.officer, &payload, &item.attestation);
    Ok(officer)
}

fn count_opening(env: &Env, officer: &BytesN<32>, cap: u32) -> Result<(), Error> {
    let day = env.ledger().timestamp() / SECONDS_PER_DAY;
    let key = Key::OfficerDay(officer.clone(), day);
    let storage = env.storage().temporary();
    let count: u32 = storage.get(&key).unwrap_or(0);
    if count >= cap {
        return Err(Error::OfficerDailyCapExceeded);
    }
    storage.set(&key, &(count + 1));
    storage.extend_ttl(&key, DAILY_COUNTER_TTL, DAILY_COUNTER_TTL);
    Ok(())
}

fn open_one(env: &Env, config: &Config, item: Opening, stats: &mut Stats) -> Result<(), Error> {
    positive(item.amount)?;
    if item.amount > config.first_tranche_cap {
        return Err(Error::FirstTrancheCapExceeded);
    }
    let officer = verify_officer(env, &item)?;
    let (paid, total) = match Disburser::claim(env.clone(), item.claim_id.clone()) {
        Some(claim) if claim.bound => return Err(Error::ClaimAlreadyBound),
        Some(claim) => (claim.tranches_paid, claim.total_paid),
        None => (0, 0),
    };
    count_opening(env, &item.officer, officer.daily_cap)?;
    fund_recipient(env, config, &item.recipient, item.amount);

    let claim = Claim {
        recipient: item.recipient,
        officer: item.officer,
        tranches_paid: paid.checked_add(1).unwrap(),
        total_paid: total.checked_add(item.amount).unwrap(),
        bound: true,
    };
    save_claim(env, &item.claim_id, &claim);
    stats.accounts_opened = stats.accounts_opened.checked_add(1).unwrap();
    stats.total_paid = stats.total_paid.checked_add(item.amount).unwrap();
    Opened {
        claim_id: item.claim_id,
        amount: item.amount,
    }
    .publish(env);
    Ok(())
}

fn fund_recipient(env: &Env, config: &Config, recipient: &Address, amount: i128) {
    // The account must exist before the SAC verifies the offline trust authorization.
    let contract = env.current_contract_address();
    token::Client::new(env, &config.xlm).transfer(&contract, recipient, &config.opening_xlm);
    env.invoke_contract::<()>(
        &config.usdc,
        &Symbol::new(env, "trust"),
        vec![env, recipient.into_val(env)],
    );
    transfer_usdc(env, config, recipient, amount);
}

fn transfer_usdc(env: &Env, config: &Config, recipient: &Address, amount: i128) {
    token::Client::new(env, &config.usdc).transfer(
        &env.current_contract_address(),
        recipient,
        &amount,
    );
}
