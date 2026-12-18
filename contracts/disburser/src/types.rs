//! Public data, event formats, errors, and storage keys for the disburser.
use soroban_sdk::{contracterror, contractevent, contracttype, Address, BytesN};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub xlm: Address,
    pub usdc: Address,
    pub opening_xlm: i128,
    pub first_tranche_cap: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Officer {
    pub daily_cap: u32,
    pub active: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Claim {
    pub recipient: Address,
    pub officer: BytesN<32>,
    pub tranches_paid: u32,
    pub total_paid: i128,
    pub bound: bool,
}

#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Stats {
    pub accounts_opened: u32,
    pub total_paid: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Opening {
    pub claim_id: BytesN<32>,
    pub recipient: Address,
    pub officer: BytesN<32>,
    pub attestation: BytesN<64>,
    pub amount: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Tranche {
    pub claim_id: BytesN<32>,
    pub tranche: u32,
    pub amount: i128,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    ClaimAlreadyBound = 1,
    ClaimNotFound = 2,
    ClaimUnbound = 3,
    WrongTranche = 4,
    UnknownOfficer = 5,
    OfficerInactive = 6,
    OfficerDailyCapExceeded = 7,
    FirstTrancheCapExceeded = 8,
    InvalidAmount = 9,
    EmptyBatch = 10,
    InvalidToken = 11,
}

#[contracttype]
pub(crate) enum Key {
    Config,
    Stats,
    Officer(BytesN<32>),
    Claim(BytesN<32>),
    OfficerDay(BytesN<32>, u64),
}

#[contractevent(topics = ["opened"], data_format = "single-value")]
pub struct Opened {
    #[topic]
    pub claim_id: BytesN<32>,
    pub amount: i128,
}

#[contractevent(topics = ["paid"], data_format = "vec")]
pub struct Paid {
    #[topic]
    pub claim_id: BytesN<32>,
    pub tranche: u32,
    pub amount: i128,
}

#[contractevent(topics = ["unbound"], data_format = "single-value")]
pub struct Unbound {
    #[topic]
    pub claim_id: BytesN<32>,
}
