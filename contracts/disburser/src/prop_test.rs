use crate::{
    test::{Fixture, CAP},
    Claim, Error, Stats, Tranche,
};
use proptest::{collection, prelude::*};
use soroban_sdk::{
    testutils::{EnvTestConfig, Ledger as _},
    vec, BytesN, Env,
};

const CLAIM_COUNT: usize = 3;
const MAX_STEPS: usize = 12;
const SECONDS_PER_DAY: u64 = 86_400;

fn fixture() -> Fixture {
    Fixture::with_env(Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
        ..EnvTestConfig::default()
    }))
}

#[derive(Clone, Debug)]
enum TrancheNumber {
    Next,
    Repeat,
    Skip,
}

#[derive(Clone, Debug)]
enum Action {
    Open(i128),
    Pay(TrancheNumber, i128),
    Unbind,
}

fn action() -> impl Strategy<Value = Action> {
    prop_oneof![
        4 => (1..=CAP).prop_map(Action::Open),
        5 => (
            prop_oneof![2 => Just(TrancheNumber::Next), 1 => Just(TrancheNumber::Repeat), 1 => Just(TrancheNumber::Skip)],
            1..=2 * CAP,
        ).prop_map(|(number, amount)| Action::Pay(number, amount)),
        2 => Just(Action::Unbind),
    ]
}

fn bound_claim(claim: &mut Option<Claim>) -> Result<&mut Claim, Error> {
    let claim = claim.as_mut().ok_or(Error::ClaimNotFound)?;
    if !claim.bound {
        return Err(Error::ClaimUnbound);
    }
    Ok(claim)
}

proptest! {
    #![proptest_config(ProptestConfig {
        cases: 64,
        // Soroban snapshots and proptest regression files are kept out of the worktree.
        failure_persistence: None,
        ..ProptestConfig::default()
    })]

    #[test]
    fn claim_history_and_usdc_balance_match_the_payments(
        actions in collection::vec((0..CLAIM_COUNT, action()), 1..=MAX_STEPS),
    ) {
        let f = fixture();
        f.client.set_officer(&f.officer, &(MAX_STEPS as u32), &true);
        let initial_usdc = f.balance(&f.usdc, &f.client.address);
        let claim_ids: [BytesN<32>; CLAIM_COUNT] = core::array::from_fn(|i| {
            BytesN::from_array(&f.env, &[(i + 1) as u8; 32])
        });
        let mut claims: [Option<Claim>; CLAIM_COUNT] = core::array::from_fn(|_| None);
        let mut accounts_opened = 0;

        for (step, (index, action)) in actions.into_iter().enumerate() {
            let id = &claim_ids[index];
            let claim = &mut claims[index];
            let paid = claim.as_ref().map_or(0, |claim| claim.tranches_paid);

            let (actual, expected) = match action {
                Action::Open(amount) => {
                    // Each opening attempt has a fresh classic account, including rebindings.
                    let mut item = f.opening((index + 1) as u8, (step + 1) as u8);
                    item.amount = amount;
                    let recipient = item.recipient.clone();
                    let actual = f.client.try_open_and_pay(&vec![&f.env, item]);
                    let expected = if claim.as_ref().is_some_and(|claim| claim.bound) {
                        Err(Error::ClaimAlreadyBound)
                    } else {
                        let previous_total = claim.as_ref().map_or(0, |claim| claim.total_paid);
                        *claim = Some(Claim {
                            recipient,
                            officer: f.officer.clone(),
                            tranches_paid: paid + 1,
                            total_paid: previous_total + amount,
                            bound: true,
                        });
                        accounts_opened += 1;
                        Ok(())
                    };
                    (actual, expected)
                }
                Action::Pay(ref number, amount) => {
                    let tranche = match number {
                        TrancheNumber::Next => paid + 1,
                        TrancheNumber::Repeat => paid,
                        TrancheNumber::Skip => paid + 2,
                    };
                    let item = Tranche { claim_id: id.clone(), tranche, amount };
                    let actual = f.client.try_pay_tranche(&vec![&f.env, item]);
                    let expected = bound_claim(claim).and_then(|claim| {
                        if !matches!(number, TrancheNumber::Next) {
                            return Err(Error::WrongTranche);
                        }
                        claim.tranches_paid += 1;
                        claim.total_paid += amount;
                        Ok(())
                    });
                    (actual, expected)
                }
                Action::Unbind => (
                    f.client.try_unbind(id),
                    bound_claim(claim).map(|claim| claim.bound = false),
                ),
            };
            prop_assert_eq!(actual, expected.map(Ok).map_err(Ok), "step {}: claim {}, {:?}", step, index, action);

            for (id, expected_claim) in claim_ids.iter().zip(&claims) {
                let actual_claim = f.client.claim(id);
                prop_assert_eq!(actual_claim.as_ref(), expected_claim.as_ref(), "step {}, claim {:?}", step, id);
            }
            let total_paid: i128 = claims.iter().flatten().map(|claim| claim.total_paid).sum();
            prop_assert_eq!(f.client.stats(), Stats { accounts_opened, total_paid });
            prop_assert_eq!(initial_usdc - f.balance(&f.usdc, &f.client.address), total_paid);
        }
    }

    #[test]
    fn officer_daily_cap_holds_across_days(
        daily_cap in 0u32..=4,
        extra_attempts in 1usize..=2,
        day in 0u64..30,
        first_day_amounts in collection::vec(1..=CAP, 6),
        next_day_amounts in collection::vec(1..=CAP, 6),
    ) {
        let f = fixture();
        f.client.set_officer(&f.officer, &daily_cap, &true);
        let initial_usdc = f.balance(&f.usdc, &f.client.address);
        let mut next_id = 1;
        let mut accounts_opened = 0;
        let mut total_paid = 0;
        let attempts = daily_cap as usize + extra_attempts;

        for (timestamp, amounts) in [
            ((day + 1) * SECONDS_PER_DAY - 1, first_day_amounts),
            ((day + 1) * SECONDS_PER_DAY, next_day_amounts),
        ] {
            f.env.ledger().set_timestamp(timestamp);
            for (attempt, amount) in amounts.into_iter().take(attempts).enumerate() {
                let mut item = f.opening(next_id, next_id);
                next_id += 1;
                item.amount = amount;
                let result = f.client.try_open_and_pay(&vec![&f.env, item]);
                if (attempt as u32) < daily_cap {
                    prop_assert_eq!(result, Ok(Ok(())));
                    accounts_opened += 1;
                    total_paid += amount;
                } else {
                    prop_assert_eq!(result, Err(Ok(Error::OfficerDailyCapExceeded)));
                }
                prop_assert_eq!(f.client.stats(), Stats { accounts_opened, total_paid });
                prop_assert_eq!(initial_usdc - f.balance(&f.usdc, &f.client.address), total_paid);
            }
        }
    }

    #[test]
    fn an_over_cap_first_tranche_leaves_even_a_partial_batch_unpaid(
        valid in 1..=CAP,
        excess in 1i128..=1_000_000,
    ) {
        let f = fixture();
        let initial_usdc = f.balance(&f.usdc, &f.client.address);
        let mut allowed = f.opening(1, 1);
        let mut over_cap = f.opening(2, 2);
        allowed.amount = valid;
        over_cap.amount = CAP + excess;

        let batch = vec![&f.env, allowed.clone(), over_cap.clone()];
        prop_assert_eq!(f.client.try_open_and_pay(&batch), Err(Ok(Error::FirstTrancheCapExceeded)));
        prop_assert_eq!(f.client.claim(&allowed.claim_id), None);
        prop_assert_eq!(f.client.claim(&over_cap.claim_id), None);
        prop_assert_eq!(f.client.stats(), Stats::default());
        prop_assert_eq!(f.balance(&f.usdc, &f.client.address), initial_usdc);
    }
}
