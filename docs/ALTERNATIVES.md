# Alternatives without CAP-73

Four other routes on Stellar can pay someone who was offline when they registered. We ran each of them on testnet. This page records what happened and where each route fits. The short version is in the [README](../README.md#why-not-without-cap-73).

## A trustline signed in advance

The recipient signs a classic transaction with one operation, `changeTrust` for USDC, from their own account before it exists. A [minimum sequence number](https://developers.stellar.org/docs/learn/fundamentals/transactions/operations-and-transactions#minimum-sequence-number) of 0 and a high sequence number make it valid whenever the account is opened. We tried it on 22 December 2026 with two recipients who signed with the network locked, and submitted their transactions in the opposite order.

| Step | Transaction |
|---|---|
| The organisation opens both accounts with 1.6 XLM each | [`26448f70b9…`](https://stellar.expert/explorer/testnet/tx/26448f70b90d6c684bfee061def7d2048306a613b1835f97076d02d6d567cbe4) |
| It submits the second recipient's trustline in a fee-bump envelope | [`70a92b79f0…`](https://stellar.expert/explorer/testnet/tx/70a92b79f0cba2361eccd9cea0de47b583985449258749e6f4bcfdca50d42db6) |
| It submits the first recipient's trustline the same way | [`647bce4c05…`](https://stellar.expert/explorer/testnet/tx/647bce4c056d385def78f31aa66f99db08882c94051a296311520baea8b2f66d) |
| It pays them 5 and 7 USDC, amounts chosen after they signed | [`55c4cb20d2…`](https://stellar.expert/explorer/testnet/tx/55c4cb20d26327cff6fe1c7743d2622258ebb4e417a0251c3ba589b89fd6a8f9) |

**What it does well.**

- The signature holds no amount, no sender and no order, as with CAP-73, and no recipient needs a separate source account.
- The four transactions cost 800 stroops in all, far less than one contract call.
- With no time bounds the signature does not expire. A Soroban authorisation carries an expiration ledger.
- It needs no contract.

The organisation funded the reserves here, 1.5 XLM per account. We did not try sponsored reserves with this form. After the trustline the account's sequence number stays high, and later transactions count on from it.

**What CAP-73 and the contract add.**

- **All or nothing.** Here the account, the trustline and the payment are separate transactions, and the organisation's software has to finish the sequence for every recipient. If it stops between them, an account is open without its aid. In Farfield the three succeed or fail together.
- **One transaction for many people.** Every signed trustline is a transaction of its own. One Farfield transaction [opened and paid 29 accounts](EVIDENCE.md#flows).
- **Rules on the ledger.** The [contract](../contracts/disburser/src/lib.rs) requires an officer's attestation for every opening, keeps one current recipient per programme number, pays tranches in order and limits an officer's openings per day. Classic payments leave these rules to the organisation's own system.

## One classic transaction, signed in advance

The organisation prepares a transaction with `createAccount`, `changeTrust` and `payment`. The recipient signs it offline and the organisation submits it later. A [transaction signature](https://developers.stellar.org/docs/learn/fundamentals/transactions/operations-and-transactions#list-of-signatures) covers the hash of the complete transaction.

Flow +2 of `npm run demo` repeats this test. The latest codes, fee and transaction are in the [recorded run](EVIDENCE.md#flows), and the code is in [presigned.ts](../scripts/lib/presigned.ts).

| Step | Result |
|---|---|
| Two recipients sign offline for 5 USDC each, against the same source account and sequence number | Signed with the network locked |
| The organisation changes 5 USDC to 6 USDC and submits | `tx_failed` with `op_bad_auth` |
| It submits the first transaction unchanged | The account opens with 1.6 XLM, its trustline and 5 USDC, for a 300-stroop fee |
| It submits the second transaction, whose sequence number is now used | `tx_bad_seq` |

Both refusals were rejected at submission and are not recorded on the ledger. They have no explorer page and are not counted as ledger evidence. The demo checks two ledgers later that the network has no record of either hash.

**What this asks of the programme.** The transaction starts from the organisation's account, so the amount, that account and the sequence number must be known before the field visit. By default a transaction needs a sequence number exactly one above its account's. A [minimum sequence number](https://developers.stellar.org/docs/learn/fundamentals/transactions/operations-and-transactions#minimum-sequence-number) allows gaps, and a lower number is still lost once a higher one is used. In practice each recipient needs a separate source account, or the submission order is fixed in advance.
Moving `payment` to a second transaction frees the amount. The account then opens in one transaction and the aid arrives in another.

**What it does well.**

- The organisation can [sponsor the reserves](https://developers.stellar.org/docs/build/guides/transactions/sponsored-reserves). In a separate trial on 22 December 2026, [one transaction](https://stellar.expert/explorer/testnet/tx/c7ae5d46c66843c2585915c2a2fd597d059c6f272b8a8031a3cace052a239e5d) opened an account that held 5 USDC and 0 XLM, with all three base reserves sponsored by the organisation. The fee was 500 stroops. The `trust` function of [CAP-73](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0073.md) does not support sponsorship.
- With no [time bounds](https://developers.stellar.org/docs/learn/fundamentals/transactions/operations-and-transactions#time-bounds), the signature stays valid for as long as the sequence number does. A Soroban authorisation carries an expiration ledger.
- It needs no contract.

## Claimable balance

The organisation locks USDC on the ledger for an address, and that address claims it later. No signature is needed to send. In our trial on 22 December 2026 the [balance was created](https://stellar.expert/explorer/testnet/tx/557a4b6d365f7a9858aea33abe810517be1f4f10e6a17c48a70a35c42566da7a) for an address with no account, and the address still had no account afterwards.

To [claim](https://developers.stellar.org/docs/build/guides/transactions/claimable-balances), the recipient needs an open account, a USDC trustline and a paid fee. Without the trustline the claim failed with `op_no_trust`. With it, the [claim succeeded](https://stellar.expert/explorer/testnet/tx/41a9ec34702c9e3bd6841b77f5b89b8ca4b56679607710df9ee555b1528a5cb5). Until then the sender carries one base reserve per claimant.

## USDC to a contract address before its contract exists

A contract (`C…`) address can hold USDC without a trustline, even before a contract is deployed there. On 18 December 2026 we tried the full route with Circle's TEST USDC and an account contract written for the trial.

| Step | Result | Fee (stroops) | Transaction |
|---|---|---:|---|
| Send 3 USDC to an address with no contract | Balance recorded, no signature from the recipient | 581,681 | [`f94c8b0bbb…`](https://stellar.expert/explorer/testnet/tx/f94c8b0bbbf1c8b364df5b3c58192b73d3423d18b451ddafe6da79d677d688a0) |
| Upload the account contract's Wasm, once | Stored | 11,467,694 | [`cb9d23a7ff…`](https://stellar.expert/explorer/testnet/tx/cb9d23a7ff2a02cf260461123fd61512284f384a999c7a6e2a76e05b66d7e54b) |
| Deploy it at the funded address | The balance is still there | 109,938 | [`83c67e63fb…`](https://stellar.expert/explorer/testnet/tx/83c67e63fbbdc1ef69bfc8cc94ec6cca9eed82cc58853fbfca174d571e7b858a) |
| Spend 1 USDC | Paid, with the fee charged to a separate `G…` account | 10,118 | [`8e751ed379…`](https://stellar.expert/explorer/testnet/tx/8e751ed379e9c3e2206662713dcbbad949bf192a00ce73dc6b6ea61b561dd9d4) |
| Cash out 2 USDC through SDF's test anchor | Anchor status `completed`, after a SEP-45 login | 10,284 | [`0549b347dc…`](https://stellar.expert/explorer/testnet/tx/0549b347dca32b780446a11ce263d578ebbc3931698e45824163cb11e688ea0f) |

No XLM is locked for the recipient, and nothing has to be signed before the first payment. The differences we measured are these.

- **Lifetime of the balance.** The balance entry was created with 518,397 ledgers to live, about 30 days. An entry whose lifetime is not extended is [archived](https://developers.stellar.org/docs/learn/fundamentals/contract-development/storage/state-archival). It is kept, and restoring it takes a paid transaction. An account and its trustline have no such lifetime. Farfield's own [claim record](SECURITY-MODEL.md#what-the-contract-enforces) has one of 45 days, renewed by every payment.
- **Fees.** A contract address [cannot be the source of a transaction](https://developers.stellar.org/docs/build/guides/contract-accounts/smart-wallets#accounts-and-relayers), so every spend needs an account or a relayer that pays.
- **Who controls the address.** In this setup the address came from the deployer and a salt, and the owner's key was only an argument at deployment. Tying the address to the recipient's key takes an extra factory contract, which we did not build.
- **Anchor login.** Before deployment the test anchor refused the address (HTTP 400 for SEP-10, HTTP 500 for the SEP-45 token). After deployment SEP-45 worked.

## Which route fits

| Situation | Route |
|---|---|
| Amounts and submission order are settled before the field visit | Classic transaction signed in advance |
| The organisation's own system already enforces who is paid, how much and how often | Trustline signed in advance |
| Recipients will come online with an account of their own | Claimable balance |
| Recipients will use a wallet whose provider deploys the contract and pays the fees, as in the [Stellar Disbursement Platform's embedded wallets](https://developers.stellar.org/docs/platforms/stellar-disbursement-platform/admin-guide/embedded-wallets) | Contract address |
| The first payment must open the account or change nothing, for many people at once, under rules that the ledger enforces | CAP-73, as in Farfield |
