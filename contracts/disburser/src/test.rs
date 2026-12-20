extern crate std;

use crate::{
    types::Key, Claim, Config, Disburser, DisburserClient, Error, Officer, Opening, Stats, Tranche,
};
use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::{
    symbol_short,
    testutils::{
        storage::{Instance as _, Persistent as _, Temporary as _},
        Address as _, AuthorizedFunction, Events as _, Ledger as _, MockAuth, MockAuthInvoke,
    },
    token, vec, xdr, Address, BytesN, Env, IntoVal, Symbol, TryIntoVal, Val, Vec,
};

use std::rc::Rc;

const OPENING_XLM: i128 = 15_000_000;
const FUND: i128 = 1_000_000_000;
pub(crate) const CAP: i128 = 100;
const AMOUNT: i128 = 80;
const PAYLOAD_SIZE: usize = 170;

fn account_id(seed: u8) -> xdr::AccountId {
    xdr::AccountId(xdr::PublicKey::PublicKeyTypeEd25519(xdr::Uint256(
        [seed; 32],
    )))
}

fn account(env: &Env, seed: u8) -> Address {
    xdr::ScAddress::Account(account_id(seed))
        .try_into_val(env)
        .unwrap()
}

// The SDK's asset registration helper only creates credit assets. Deploy the
// native SAC through the host and fund it from a pre-existing classic account.
fn fund_native(env: &Env, contract: &Address) -> Address {
    let native: Address = env
        .host()
        .invoke_function(xdr::HostFunction::CreateContract(xdr::CreateContractArgs {
            contract_id_preimage: xdr::ContractIdPreimage::Asset(xdr::Asset::Native),
            executable: xdr::ContractExecutable::StellarAsset,
        }))
        .unwrap()
        .try_into_val(env)
        .unwrap();
    let account_id = account_id(99);
    let key = xdr::LedgerKey::Account(xdr::LedgerKeyAccount {
        account_id: account_id.clone(),
    });
    let entry = xdr::LedgerEntry {
        data: xdr::LedgerEntryData::Account(xdr::AccountEntry {
            account_id,
            balance: 2 * FUND as i64,
            thresholds: xdr::Thresholds([1; 4]),
            ..Default::default()
        }),
        ..Default::default()
    };
    env.host()
        .add_ledger_entry(&Rc::new(key), &Rc::new(entry), None)
        .unwrap();
    token::Client::new(env, &native).transfer(&account(env, 99), contract, &FUND);
    native
}

pub(crate) struct Fixture {
    pub(crate) env: Env,
    pub(crate) client: DisburserClient<'static>,
    admin: Address,
    xlm: Address,
    pub(crate) usdc: Address,
    signer: SigningKey,
    pub(crate) officer: BytesN<32>,
}

impl Fixture {
    fn new() -> Self {
        Self::with_env(Env::default())
    }

    pub(crate) fn with_env(env: Env) -> Self {
        env.ledger().set_base_reserve(5_000_000);
        env.mock_all_auths();
        let admin = Address::generate(&env);
        let id = Address::generate(&env);
        let xlm = fund_native(&env, &id);
        let usdc = env
            .register_stellar_asset_contract_v2(Address::generate(&env))
            .address();
        env.register_at(&id, Disburser, (&admin, &xlm, &usdc, OPENING_XLM, CAP));
        token::StellarAssetClient::new(&env, &usdc).mint(&id, &FUND);
        let client = DisburserClient::new(&env, &id);
        let signer = SigningKey::from_bytes(&[7u8; 32]);
        let officer = BytesN::from_array(&env, &signer.verifying_key().to_bytes());
        client.set_officer(&officer, &10, &true);
        // The recipient authorizes only the nested credit SAC trust call.
        env.mock_all_auths_allowing_non_root_auth();
        Self {
            env,
            client,
            admin,
            xlm,
            usdc,
            signer,
            officer,
        }
    }

    pub(crate) fn opening(&self, id: u8, recipient: u8) -> Opening {
        let claim_id = BytesN::from_array(&self.env, &[id; 32]);
        let recipient = account(&self.env, recipient);
        let payload = self.client.attestation_payload(&claim_id, &recipient);
        let signature = self
            .signer
            .sign(payload.to_buffer::<PAYLOAD_SIZE>().as_slice());
        Opening {
            claim_id,
            recipient,
            officer: self.officer.clone(),
            attestation: BytesN::from_array(&self.env, &signature.to_bytes()),
            amount: AMOUNT,
        }
    }

    fn open(&self, id: u8) -> Opening {
        let item = self.opening(id, id);
        self.client.open_and_pay(&vec![&self.env, item.clone()]);
        item
    }

    pub(crate) fn balance(&self, token: &Address, who: &Address) -> i128 {
        token::Client::new(&self.env, token).balance(who)
    }

    fn check_event(&self, name: Symbol, id: &BytesN<32>, data: impl IntoVal<Env, Val>) {
        let topics: Vec<Val> = (name, id).into_val(&self.env);
        assert_eq!(
            self.env
                .events()
                .all()
                .filter_by_contract(&self.client.address),
            vec![
                &self.env,
                (
                    self.client.address.clone(),
                    topics,
                    data.into_val(&self.env)
                )
            ]
        );
    }

    fn reject_opening(&self, item: Opening, error: Error) {
        assert_eq!(
            self.client.try_open_and_pay(&vec![&self.env, item]),
            Err(Ok(error))
        );
    }
}

fn tranche(item: &Opening, tranche: u32, amount: i128) -> Tranche {
    Tranche {
        claim_id: item.claim_id.clone(),
        tranche,
        amount,
    }
}

#[test]
fn opening_funds_a_classic_account_and_requests_only_trust_from_recipient() {
    let f = Fixture::new();
    let item = f.open(1);
    let auths = f.env.auths();
    assert_eq!(auths.len(), 2);
    assert_eq!(auths[0].0, f.admin);
    assert_eq!(auths[1].0, item.recipient);
    assert_eq!(
        auths[1].1.function,
        AuthorizedFunction::Contract((
            f.usdc.clone(),
            symbol_short!("trust"),
            (&item.recipient,).into_val(&f.env)
        ))
    );
    assert!(auths[1].1.sub_invocations.is_empty());
    f.check_event(symbol_short!("opened"), &item.claim_id, AMOUNT);
    assert_eq!(f.balance(&f.xlm, &item.recipient), OPENING_XLM);
    assert_eq!(f.balance(&f.usdc, &item.recipient), AMOUNT);
    assert_eq!(
        f.client.claim(&item.claim_id),
        Some(Claim {
            recipient: item.recipient,
            officer: f.officer.clone(),
            tranches_paid: 1,
            total_paid: AMOUNT,
            bound: true,
        })
    );
    assert_eq!(
        f.client.stats(),
        Stats {
            accounts_opened: 1,
            total_paid: AMOUNT
        }
    );
}

#[test]
fn three_openings_share_one_admin_authorization() {
    let f = Fixture::new();
    let items = vec![&f.env, f.opening(1, 1), f.opening(2, 2), f.opening(3, 3)];
    f.client.open_and_pay(&items);
    assert_eq!(
        f.env.auths().iter().filter(|(a, _)| a == &f.admin).count(),
        1
    );
    for item in items {
        assert_eq!(f.balance(&f.xlm, &item.recipient), OPENING_XLM);
        assert_eq!(f.balance(&f.usdc, &item.recipient), AMOUNT);
        assert_eq!(
            f.client.claim(&item.claim_id).unwrap().recipient,
            item.recipient
        );
    }
    assert_eq!(
        f.client.stats(),
        Stats {
            accounts_opened: 3,
            total_paid: 3 * AMOUNT
        }
    );
}

#[test]
fn a_bound_claim_rejects_another_opening() {
    let f = Fixture::new();
    f.open(1);
    f.reject_opening(f.opening(1, 2), Error::ClaimAlreadyBound);
}

#[test]
fn duplicate_claim_rolls_back_the_whole_batch_including_daily_quota() {
    let f = Fixture::new();
    f.client.set_officer(&f.officer, &1, &true);
    let item = f.opening(1, 1);
    let items = vec![&f.env, item.clone(), item.clone()];
    assert_eq!(
        f.client.try_open_and_pay(&items),
        Err(Ok(Error::ClaimAlreadyBound))
    );
    assert_eq!(f.balance(&f.xlm, &f.client.address), FUND);
    assert_eq!(f.balance(&f.usdc, &f.client.address), FUND);
    let key = xdr::LedgerKey::Account(xdr::LedgerKeyAccount {
        account_id: account_id(1),
    });
    assert!(f
        .env
        .host()
        .get_ledger_entry(&Rc::new(key))
        .unwrap()
        .is_none());
    assert_eq!(f.client.claim(&item.claim_id), None);
    assert_eq!(
        f.client.stats(),
        Stats {
            accounts_opened: 0,
            total_paid: 0
        }
    );
    f.open(1);
}

#[test]
fn second_tranche_needs_only_admin_and_rejects_replay_and_gaps() {
    let f = Fixture::new();
    let item = f.open(1);
    let second = vec![&f.env, tranche(&item, 2, 150)];
    f.client.pay_tranche(&second);
    let auths = f.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, f.admin);
    f.check_event(symbol_short!("paid"), &item.claim_id, (2u32, 150i128));
    assert_eq!(
        f.client.try_pay_tranche(&second),
        Err(Ok(Error::WrongTranche))
    );
    assert_eq!(
        f.client
            .try_pay_tranche(&vec![&f.env, tranche(&item, 4, 1)]),
        Err(Ok(Error::WrongTranche))
    );
    assert_eq!(f.balance(&f.usdc, &item.recipient), AMOUNT + 150);
    let claim = f.client.claim(&item.claim_id).unwrap();
    assert_eq!((claim.tranches_paid, claim.total_paid), (2, AMOUNT + 150));
    assert_eq!(
        f.client.stats(),
        Stats {
            accounts_opened: 1,
            total_paid: AMOUNT + 150
        }
    );
}

#[test]
fn a_bad_second_tranche_rolls_back_the_first_payment() {
    let f = Fixture::new();
    let a = f.open(1);
    let b = f.open(2);
    let items = vec![&f.env, tranche(&a, 2, 5), tranche(&b, 3, 6)];
    assert_eq!(
        f.client.try_pay_tranche(&items),
        Err(Ok(Error::WrongTranche))
    );
    assert_eq!(f.balance(&f.usdc, &a.recipient), AMOUNT);
    assert_eq!(f.client.claim(&a.claim_id).unwrap().tranches_paid, 1);
    assert_eq!(f.client.stats().total_paid, 2 * AMOUNT);
    f.client
        .pay_tranche(&vec![&f.env, tranche(&a, 2, 5), tranche(&b, 2, 6)]);
    assert_eq!(f.client.stats().total_paid, 2 * AMOUNT + 11);
}

#[test]
fn missing_claim_cannot_be_paid_or_unbound() {
    let f = Fixture::new();
    let item = f.opening(1, 1);
    assert_eq!(
        f.client
            .try_pay_tranche(&vec![&f.env, tranche(&item, 1, 10)]),
        Err(Ok(Error::ClaimNotFound))
    );
    assert_eq!(
        f.client.try_unbind(&item.claim_id),
        Err(Ok(Error::ClaimNotFound))
    );
}

#[test]
fn unknown_and_disabled_officers_cannot_open_claims() {
    let f = Fixture::new();
    let mut item = f.opening(1, 1);
    item.officer = BytesN::from_array(&f.env, &[9; 32]);
    assert_eq!(f.client.officer(&item.officer), None);
    f.reject_opening(item, Error::UnknownOfficer);
    f.client.set_officer(&f.officer, &5, &false);
    assert_eq!(
        f.client.officer(&f.officer),
        Some(Officer {
            daily_cap: 5,
            active: false
        })
    );
    f.reject_opening(f.opening(1, 1), Error::OfficerInactive);
}

#[test]
#[should_panic(expected = "failed ED25519 verification")]
fn attestation_for_another_recipient_is_rejected() {
    let f = Fixture::new();
    let mut item = f.opening(1, 1);
    item.recipient = account(&f.env, 2);
    f.client.open_and_pay(&vec![&f.env, item]);
}

#[test]
#[should_panic(expected = "failed ED25519 verification")]
fn attestation_for_another_claim_is_rejected() {
    let f = Fixture::new();
    let mut item = f.opening(1, 1);
    item.claim_id = BytesN::from_array(&f.env, &[2; 32]);
    f.client.open_and_pay(&vec![&f.env, item]);
}

#[test]
#[should_panic(expected = "failed ED25519 verification")]
fn another_officers_signature_is_rejected() {
    let f = Fixture::new();
    let mut item = f.opening(1, 1);
    let payload = f
        .client
        .attestation_payload(&item.claim_id, &item.recipient);
    let signature =
        SigningKey::from_bytes(&[8; 32]).sign(payload.to_buffer::<PAYLOAD_SIZE>().as_slice());
    item.attestation = BytesN::from_array(&f.env, &signature.to_bytes());
    f.client.open_and_pay(&vec![&f.env, item]);
}

#[test]
fn officer_quota_resets_at_the_next_utc_day() {
    let f = Fixture::new();
    f.env.ledger().set_timestamp(86_399);
    f.client.set_officer(&f.officer, &2, &true);
    f.open(1);
    f.open(2);
    f.reject_opening(f.opening(3, 3), Error::OfficerDailyCapExceeded);
    f.env.ledger().set_timestamp(86_400);
    f.open(3);
    assert_eq!(f.client.stats().accounts_opened, 3);
}

#[test]
fn empty_batches_and_invalid_amounts_are_rejected() {
    let f = Fixture::new();
    assert_eq!(
        f.client.try_open_and_pay(&vec![&f.env]),
        Err(Ok(Error::EmptyBatch))
    );
    assert_eq!(
        f.client.try_pay_tranche(&vec![&f.env]),
        Err(Ok(Error::EmptyBatch))
    );
    let mut item = f.opening(1, 1);
    for amount in [0, -1] {
        item.amount = amount;
        f.reject_opening(item.clone(), Error::InvalidAmount);
        assert_eq!(
            f.client
                .try_pay_tranche(&vec![&f.env, tranche(&item, 1, amount)]),
            Err(Ok(Error::InvalidAmount))
        );
    }
    item.amount = CAP + 1;
    f.reject_opening(item.clone(), Error::FirstTrancheCapExceeded);
    item.amount = CAP;
    f.client.open_and_pay(&vec![&f.env, item]);
    assert_eq!(f.client.stats().total_paid, CAP);
}

#[test]
fn rebinding_keeps_history_and_routes_future_payments_to_the_new_recipient() {
    let f = Fixture::new();
    let old = f.open(1);
    let id = &old.claim_id;
    f.client.pay_tranche(&vec![&f.env, tranche(&old, 2, 20)]);
    f.client.unbind(id);
    f.check_event(symbol_short!("unbound"), id, ());
    let claim = f.client.claim(id).unwrap();
    assert_eq!(
        (claim.bound, claim.tranches_paid, claim.total_paid),
        (false, 2, AMOUNT + 20)
    );
    assert_eq!(f.client.try_unbind(id), Err(Ok(Error::ClaimUnbound)));
    assert_eq!(
        f.client
            .try_pay_tranche(&vec![&f.env, tranche(&old, 3, 20)]),
        Err(Ok(Error::ClaimUnbound))
    );
    let new = f.opening(1, 2);
    f.client.open_and_pay(&vec![&f.env, new.clone()]);
    assert_eq!(
        f.client.claim(id),
        Some(Claim {
            recipient: new.recipient.clone(),
            officer: f.officer.clone(),
            tranches_paid: 3,
            total_paid: 2 * AMOUNT + 20,
            bound: true,
        })
    );
    f.client.pay_tranche(&vec![&f.env, tranche(&new, 4, 30)]);
    assert_eq!(f.balance(&f.usdc, &old.recipient), AMOUNT + 20);
    assert_eq!(f.balance(&f.usdc, &new.recipient), AMOUNT + 30);
    assert_eq!(
        f.client.stats(),
        Stats {
            accounts_opened: 2,
            total_paid: 2 * AMOUNT + 50
        }
    );
}

#[test]
fn withdrawals_only_accept_the_configured_assets_and_positive_amounts() {
    let f = Fixture::new();
    let to = Address::generate(&f.env);
    for asset in [&f.usdc, &f.xlm] {
        f.client.withdraw(asset, &to, &200);
        assert_eq!(f.balance(asset, &to), 200);
        assert_eq!(f.balance(asset, &f.client.address), FUND - 200);
        for amount in [0, -1] {
            assert_eq!(
                f.client.try_withdraw(asset, &to, &amount),
                Err(Ok(Error::InvalidAmount))
            );
        }
    }
    assert_eq!(
        f.client.try_withdraw(&Address::generate(&f.env), &to, &100),
        Err(Ok(Error::InvalidToken))
    );
    assert_eq!(
        f.client.stats(),
        Stats {
            accounts_opened: 0,
            total_paid: 0
        }
    );
}

#[test]
fn writes_refresh_instance_claim_officer_and_daily_counter_lifetimes() {
    let f = Fixture::new();
    let item = f.open(1);
    let key = Key::Claim(item.claim_id.clone());
    let ttl = 45 * 17_280;
    f.env.as_contract(&f.client.address, || {
        let storage = f.env.storage();
        assert_eq!(storage.instance().get_ttl(), ttl);
        assert_eq!(
            storage
                .persistent()
                .get_ttl(&Key::Officer(f.officer.clone())),
            ttl
        );
        assert_eq!(storage.persistent().get_ttl(&key), ttl);
        assert!(
            storage
                .temporary()
                .get_ttl(&Key::OfficerDay(f.officer.clone(), 0))
                >= 2 * 17_280
        );
    });
    f.env.ledger().set_sequence_number(100);
    f.client.unbind(&item.claim_id);
    f.env.as_contract(&f.client.address, || {
        assert_eq!(f.env.storage().instance().get_ttl(), ttl);
        assert_eq!(f.env.storage().persistent().get_ttl(&key), ttl);
    });
}

fn register(opening_xlm: i128, first_tranche_cap: i128) -> DisburserClient<'static> {
    let env = Env::default();
    let args = (
        Address::generate(&env),
        Address::generate(&env),
        Address::generate(&env),
        opening_xlm,
        first_tranche_cap,
    );
    let id = env.register(Disburser, args);
    DisburserClient::new(&env, &id)
}

#[test]
#[should_panic(expected = "Error(Auth, InvalidAction)")]
fn opening_requires_admin_before_processing_items() {
    let c = register(OPENING_XLM, CAP);
    c.open_and_pay(&vec![&c.env]);
}

#[test]
#[should_panic(expected = "Error(Auth, InvalidAction)")]
fn paying_requires_admin_before_processing_items() {
    let c = register(OPENING_XLM, CAP);
    c.pay_tranche(&vec![&c.env]);
}

#[test]
#[should_panic(expected = "Error(Auth, InvalidAction)")]
fn setting_an_officer_requires_admin() {
    let c = register(OPENING_XLM, CAP);
    c.set_officer(&BytesN::from_array(&c.env, &[7; 32]), &1, &true);
}

#[test]
#[should_panic(expected = "Error(Auth, InvalidAction)")]
fn unbinding_requires_admin() {
    let c = register(OPENING_XLM, CAP);
    c.unbind(&BytesN::from_array(&c.env, &[1; 32]));
}

#[test]
#[should_panic(expected = "Error(Auth, InvalidAction)")]
fn withdrawal_requires_admin() {
    let c = register(OPENING_XLM, CAP);
    c.withdraw(&c.config().xlm, &Address::generate(&c.env), &1);
}

#[test]
#[should_panic(expected = "Error(Contract, #9)")]
fn zero_opening_amount_is_rejected() {
    register(0, CAP);
}

#[test]
#[should_panic(expected = "Error(Contract, #9)")]
fn negative_opening_amount_is_rejected() {
    register(-1, CAP);
}

#[test]
#[should_panic(expected = "Error(Contract, #9)")]
fn zero_first_tranche_cap_is_rejected() {
    register(OPENING_XLM, 0);
}

#[test]
#[should_panic(expected = "Error(Contract, #9)")]
fn negative_first_tranche_cap_is_rejected() {
    register(OPENING_XLM, -1);
}

#[test]
fn configuration_is_public_and_matches_constructor_arguments() {
    let f = Fixture::new();
    f.env.set_auths(&[]);
    assert_eq!(
        f.client.config(),
        Config {
            admin: f.admin.clone(),
            xlm: f.xlm.clone(),
            usdc: f.usdc.clone(),
            opening_xlm: OPENING_XLM,
            first_tranche_cap: CAP,
        }
    );
    assert_eq!(
        f.client.officer(&f.officer),
        Some(Officer {
            daily_cap: 10,
            active: true
        })
    );
    assert_eq!(
        f.client.stats(),
        Stats {
            accounts_opened: 0,
            total_paid: 0
        }
    );
    assert_eq!(f.client.claim(&f.opening(1, 1).claim_id), None);
}

#[test]
fn attestation_matches_the_shared_classic_account_vector() {
    let env = Env::default();
    let network = core::array::from_fn(|i| i as u8);
    env.ledger().set_network_id(network);
    let contract = "CAIRCEIRCEIRCEIRCEIRCEIRCEIRCEIRCEIRCEIRCEIRCEIRCEIRDB3V";
    let recipient = "GAZTGMZTGMZTGMZTGMZTGMZTGMZTGMZTGMZTGMZTGMZTGMZTGMZTHCM6";
    let id = Address::from_str(&env, contract);
    let claim_id = BytesN::from_array(&env, &[0x22; 32]);
    env.register_at(
        &id,
        Disburser,
        (
            Address::generate(&env),
            Address::generate(&env),
            Address::generate(&env),
            OPENING_XLM,
            CAP,
        ),
    );
    let bytes = DisburserClient::new(&env, &id)
        .attestation_payload(&claim_id, &Address::from_str(&env, recipient));
    let expected = concat!(
        "4661726669656c642f6174746573742f7631",
        "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f",
        "0000001200000001",
        "1111111111111111111111111111111111111111111111111111111111111111",
        "2222222222222222222222222222222222222222222222222222222222222222",
        "000000120000000000000000",
        "3333333333333333333333333333333333333333333333333333333333333333"
    );
    let hex = |bytes: &[u8]| {
        bytes
            .iter()
            .map(|b| std::format!("{b:02x}"))
            .collect::<std::string::String>()
    };
    assert_eq!(hex(bytes.to_buffer::<PAYLOAD_SIZE>().as_slice()), expected);
    let vector = include_str!("../test-vectors/attestation.json");
    for value in [
        contract,
        recipient,
        &hex(&network),
        &hex(&claim_id.to_array()),
        expected,
    ] {
        assert!(vector.contains(&std::format!("\"{value}\"")));
    }
}

#[test]
fn admin_alone_cannot_create_a_trustline_but_can_rebind_an_existing_one() {
    let f = Fixture::new();
    let item = f.opening(1, 1);
    let items = vec![&f.env, item.clone()];
    let admin_only = || {
        f.env.mock_auths(&[MockAuth {
            address: &f.admin,
            invoke: &MockAuthInvoke {
                contract: &f.client.address,
                fn_name: "open_and_pay",
                args: (&items,).into_val(&f.env),
                sub_invokes: &[],
            },
        }]);
    };

    admin_only();
    assert!(f.client.try_open_and_pay(&items).is_err());
    assert_eq!(f.balance(&f.xlm, &f.client.address), FUND);
    assert_eq!(f.client.claim(&item.claim_id), None);

    f.env.mock_all_auths_allowing_non_root_auth();
    f.client.open_and_pay(&items);
    f.client.unbind(&item.claim_id);
    // The SAC skips recipient authorization when the trustline already exists.
    // The original officer attestation still covers this claim and recipient.
    admin_only();
    f.client.open_and_pay(&items);
    assert_eq!(f.balance(&f.usdc, &item.recipient), 2 * AMOUNT);
    assert_eq!(f.client.claim(&item.claim_id).unwrap().tranches_paid, 2);
}

#[test]
fn aggregate_overflow_rolls_back_the_transfer_and_claim_update() {
    let f = Fixture::new();
    let item = f.open(1);
    let before = f.client.claim(&item.claim_id);
    let stats = Stats {
        accounts_opened: 1,
        total_paid: i128::MAX,
    };
    f.env.as_contract(&f.client.address, || {
        f.env.storage().instance().set(&Key::Stats, &stats);
    });
    let second = vec![&f.env, tranche(&item, 2, 1)];
    assert!(f.client.try_pay_tranche(&second).is_err());
    assert_eq!(f.client.claim(&item.claim_id), before);
    assert_eq!(f.client.stats(), stats);
    assert_eq!(f.balance(&f.usdc, &item.recipient), AMOUNT);
}

#[test]
fn quotas_are_independent_and_officer_updates_do_not_clear_usage() {
    let f = Fixture::new();
    f.client.set_officer(&f.officer, &1, &true);
    f.open(1);
    f.client.set_officer(&f.officer, &1, &false);
    f.client.set_officer(&f.officer, &1, &true);
    f.reject_opening(f.opening(2, 2), Error::OfficerDailyCapExceeded);
    let mut item = f.opening(2, 2);
    let other = SigningKey::from_bytes(&[8; 32]);
    item.officer = BytesN::from_array(&f.env, &other.verifying_key().to_bytes());
    f.client.set_officer(&item.officer, &1, &true);
    let payload = f
        .client
        .attestation_payload(&item.claim_id, &item.recipient);
    let signature = other.sign(payload.to_buffer::<PAYLOAD_SIZE>().as_slice());
    item.attestation = BytesN::from_array(&f.env, &signature.to_bytes());
    f.client.open_and_pay(&vec![&f.env, item]);
    assert_eq!(f.client.stats().accounts_opened, 2);
}
