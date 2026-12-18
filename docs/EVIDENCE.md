# Evidence

Regenerate with `npm run demo -- --write-evidence` (new run on testnet), or `npm run evidence` to rewrite this file from the last saved run (`.farfield/runs/latest.json`).

- Run: 2026-12-18T15:21:13.070Z to 2026-12-18T15:24:16.639Z (UTC), 184 s
- Network: Stellar testnet
- Contract: [`CB7PLQAOG4WG5RU4TYBMYTQ5TUCEBEYOYOO6RQV7ROS3FZLUKAG2J3RJ`](https://stellar.expert/explorer/testnet/contract/CB7PLQAOG4WG5RU4TYBMYTQ5TUCEBEYOYOO6RQV7ROS3FZLUKAG2J3RJ)
- Contract wasm sha256: `6ebece87626dc8eaa7b09942dcbc60fce36f639ada6fde85065c1b45fe748618` (`contracts/disburser/artifacts/disburser.wasm`)
- Admin `GAPLF4ISELCXNW5LFR4FA4PF3BYMCSB5XHYBCKGR5QT6BHJJZM5GL5LD`, sender (fee payer) `GBR3GAO2DV2VFM72S2S6TCGX5WQP7ZICDBOBGDCHHHXMLB6YKPWQJUVE`, officer `GA6DV2EOIITC6FPWJNNQTJ52OCXNIV5QK645AJDR43WLE2JBX7SSPMR5`
- Result: **PASS**, 8 of 8 flows verified on Horizon

## Flows

| # | Flow | What it proves | Result | Transactions | Verified facts |
|---|---|---|---|---|---|
| 1 | Offline signature and QR token | The phone needs no network: it makes a key from 12 words and signs only `USDC_SAC.trust(recipient)`. The organization rebuilds the exact authorization from the 236-character token alone. | PASS | open_and_pay with the token: [`f46edc2600…`](https://stellar.expert/explorer/testnet/tx/f46edc2600f40ceba34ee69850bdd8e60f95c911e63b76d71d9c3ae0f685a53e) | 12-word recovery phrase, SEP-5 key m/44'/148'/0'<br>key made, trust signed and token encoded with the network locked (0 network calls)<br>FF1 token, 236 characters<br>decoded scope: signs: trust (USDC SAC); amount: none; sender: none; organization contract: none<br>recipient recovered from the token; address code 7392<br>authorization rebuilt from the token is byte-identical to the signed one<br>an opening built from the token text alone succeeded on the ledger (flow 2)<br>_describeToken: signs: trust; contract: CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA; recipient: GCPP7KIIEHRKFLNZKE3S7OMTUWSYLHYUQSL73LEEPZH4TJLXPHJZ22UB; amount: none; sender: none; address code 7392_ |
| 2 | Single-transaction opening | One transaction opens the account, creates its USDC trustline and pays. The amount is chosen after the signature; a separate account submits and pays the fee. | PASS | open_and_pay: [`f46edc2600…`](https://stellar.expert/explorer/testnet/tx/f46edc2600f40ceba34ee69850bdd8e60f95c911e63b76d71d9c3ae0f685a53e) | officer attestation bytes built locally equal the contract's attestation_payload<br>authorized by the admin and the recipient's offline trust signature only<br>submitted and paid for by a separate sender account (GBR3GA…)<br>account_created with 1.6000000 XLM<br>trustline_created for USDC<br>account_credited 4.5000000 USDC<br>it is the only transaction of the new account<br>claim is bound to the recipient, tranche 1 recorded |
| 3 | Next tranche | Later payments need no new signature from the recipient. | PASS | pay_tranche: [`cca9fd157d…`](https://stellar.expert/explorer/testnet/tx/cca9fd157d22cd192a063d0d4096c4799451f4acad1809e2708e8f243b5c4317) | no signature from the recipient: only the admin authorized it<br>account_credited 1.7500000 USDC<br>recipient balance is 6.2500000 USDC<br>claim shows 2 tranches paid |
| 4 | Batch opening (8 accounts) | Several accounts are opened in one transaction. | PASS | open_and_pay: [`608a091bc3…`](https://stellar.expert/explorer/testnet/tx/608a091bc39abedaa70941b1552db2b0dde686d500587f17c8f7f750de32c903) | 8 recipients signed offline<br>8 account_created effects in one transaction<br>each account: account_created, USDC trustline_created, account_credited 0.5000000 USDC<br>contract stats: +8 accounts opened |
| + | Today's path vs Farfield | A plain classic payment to the same kind of new address fails on the ledger (`op_no_destination`); Farfield opens and pays it. | PASS | classic payment: [`ab435fd307…`](https://stellar.expert/explorer/testnet/tx/ab435fd3070999b9ca83bac96923f74e2b8da0cf4923d0ad7eca7e60a5d9912e) (FAILED)<br>open_and_pay: [`0a0720a463…`](https://stellar.expert/explorer/testnet/tx/0a0720a4634940462be7ab555119a636e065e57f48fef91f0a284f4fc72a1a82) | the recipient address has never been opened<br>classic payment is recorded on the ledger as FAILED (ledger 6316734, fee 100 stroops)<br>result code op_no_destination<br>the address is still not an account<br>account_created with 1.6000000 XLM<br>trustline_created for USDC<br>account_credited 1.0000000 USDC |
| 5a | Cash out through a test anchor (testanchor.stellar.org, SEP-10 + SEP-24) | The recipient logs in to a test anchor with its own key (SEP-10), withdraws (SEP-24) and pays the anchor from its own account, fee included. | PASS | payment to the anchor: [`1b5907b961…`](https://stellar.expert/explorer/testnet/tx/1b5907b9614af699a81eb56de38fdd30ccaa90247a0a79fafd91166dfac92690) | the recipient holds at least 6 USDC from flows 2 and 3 (6.2500000)<br>SEP-10 login with the recipient's own key: the JWT's sub is the recipient's address<br>payment of 5 USDC to the anchor (memo id) sent by the recipient, fee 100 stroops paid from the recipient's own XLM<br>anchor status completed 11 s after the payment<br>amount_out 4.5 for amount_in 5.0000000<br>the anchor's record points at the recipient's payment<br>_simulated interactive step: fake test data (Test User, test-user@example.com, FAKE TEST BANK, 0000000000); anchor status incomplete -> pending_user_transfer_start_ |
| 5b | Move USDC to another wallet | The recipient moves USDC to any other Stellar wallet, paying its own fee, with the recipient page's own builder. If the wallet has no spendable XLM, the same transaction adds a 0.01 XLM fee share; once the wallet holds XLM, it does not. | PASS | move to a wallet with no XLM: [`75f46b25f5…`](https://stellar.expert/explorer/testnet/tx/75f46b25f5493d74b25e1641a7b7d847d7a7c8d25ceedbeae15ec436234fd8f9)<br>second move, no fee share: [`04788117aa…`](https://stellar.expert/explorer/testnet/tx/04788117aadfe3160d7f031ca40bdfd7ff3a0c12cee031d5b3787e035da81062) | wallet GD76T6… has a USDC trustline and 0 spendable XLM (1.5 XLM, all reserve)<br>validateMove: the destination has no spendable XLM, so the fee share is added<br>sent by the recipient, fee 200 stroops paid by the recipient<br>one transaction, two operations: 0.5000000 USDC and 0.0100000 XLM to the wallet<br>the wallet's spendable XLM went from 0 to 0.0100000<br>the recipient keeps 0.0899700 XLM above its reserve (at least 0.02) for later tranches<br>second move to the same wallet: one operation (0.5000000 USDC), no XLM sent, fee 100 stroops<br>wallet holds 1.0000000 USDC and still 0.0100000 spendable XLM |
| 6 | Rejections | What must be refused is refused by the network itself. | PASS | 6a tranche 2 paid again: [`9d02eac339…`](https://stellar.expert/explorer/testnet/tx/9d02eac3391fc0ab43692455835a74f39ac96935afe2ff75bb808e6e827c2032) (FAILED)<br>6b open_and_pay on a claim that is already bound: [`0e80786477…`](https://stellar.expert/explorer/testnet/tx/0e807864777c0d7bcd71138a31b00b96a47169edd90585f5a6b426bd257c3d51) (FAILED)<br>6d A's token used to open B's address: [`e24c00d5a5…`](https://stellar.expert/explorer/testnet/tx/e24c00d5a52bbca9db71b58a6988efb83bc328a331ecc8c74c8df05ee0adb3d3) (FAILED)<br>6e tampered recipient signature: [`6bdc51f28e…`](https://stellar.expert/explorer/testnet/tx/6bdc51f28ee7f6f1eacb272731607d7a1f123e44086819cc7fea096a35517f2a) (FAILED)<br>6f signature expired at ledger 6316744: [`5ed544b4b6…`](https://stellar.expert/explorer/testnet/tx/5ed544b4b6f4ee8d8543c013b38f83e70b54b620b8703d0dabf44e3b175ba52a) (FAILED)<br>6g attestation by an unregistered officer: [`709bbe34fd…`](https://stellar.expert/explorer/testnet/tx/709bbe34fd7bd2e0a75a205f490dd9f97398d1bcf0cd6fbca41f04c96aa9bcb7) (FAILED)<br>6h attestation by a closed officer: [`53b5708515…`](https://stellar.expert/explorer/testnet/tx/53b570851571a371f9b73d936561bfe6b19db3d92d24ea153babe6eec26c1543) (FAILED)<br>6i attestation signed by a key that is not the officer's: [`bd9d262ecd…`](https://stellar.expert/explorer/testnet/tx/bd9d262ecdb490e079ee5cb916cd1f7ab89d01b9608c36712766dd7a28b44420) (FAILED)<br>6j third opening by an officer whose daily cap is 2: [`81aed07e88…`](https://stellar.expert/explorer/testnet/tx/81aed07e888434958b033219a46e1ce611d18dadda1ecbf6cc50cbf5350df50c) (FAILED)<br>6k first tranche of 251.0000000 USDC (cap 250.0000000): [`ab0d72a23d…`](https://stellar.expert/explorer/testnet/tx/ab0d72a23dca1ba0b37e750c6e4da8ecf6386db1b9d3e9a888a02a4e566ca6be) (FAILED)<br>6l open_and_pay called by a key that is not the admin: [`6e26cb8066…`](https://stellar.expert/explorer/testnet/tx/6e26cb806614c691386881ede7a8550103346ac99cb5d6157071a3534906cd00) (FAILED)<br>6c the same token reused for a new claim: [`d155204afc…`](https://stellar.expert/explorer/testnet/tx/d155204afc958af53cce8568ddd64c11e21b84d89aad6185b2dcb86677b5341e) (FAILED) | see the table below |

### The token of flow 1

`FF1.AHHOAMBNKBC42XWAOKNH…JLJ7JWIB` (236 characters, address code 7392). Decoded: signs `trust` on the USDC contract; amount: none; sender: none; organization contract: none. Its nonce was spent by flow 2, which is why 6c fails.

## Rejections (flow 6)

"On-chain FAILED" means the transaction was submitted without simulation and the network recorded it as failed; the simulation refused it as well.

| | Attempt | Where refused | Expected | Observed | Transaction | Fee (stroops) |
|---|---|---|---|---|---|---:|
| 6a | tranche 2 paid again | on-chain FAILED | WrongTranche | WrongTranche | [`9d02eac339…`](https://stellar.expert/explorer/testnet/tx/9d02eac3391fc0ab43692455835a74f39ac96935afe2ff75bb808e6e827c2032) | 14,602 |
| 6b | open_and_pay on a claim that is already bound | on-chain FAILED | ClaimAlreadyBound | ClaimAlreadyBound | [`0e80786477…`](https://stellar.expert/explorer/testnet/tx/0e807864777c0d7bcd71138a31b00b96a47169edd90585f5a6b426bd257c3d51) | 26,273 |
| 6c | the same token reused for a new claim | on-chain FAILED | "nonce already exists" | nonce already exists for address | [`d155204afc…`](https://stellar.expert/explorer/testnet/tx/d155204afc958af53cce8568ddd64c11e21b84d89aad6185b2dcb86677b5341e) | 24,835 |
| 6d | A's token used to open B's address | on-chain FAILED | "Unauthorized function call for address" | Unauthorized function call for address | [`e24c00d5a5…`](https://stellar.expert/explorer/testnet/tx/e24c00d5a52bbca9db71b58a6988efb83bc328a331ecc8c74c8df05ee0adb3d3) | 24,779 |
| 6e | tampered recipient signature | on-chain FAILED | "failed ED25519 verification" | failed ED25519 verification | [`6bdc51f28e…`](https://stellar.expert/explorer/testnet/tx/6bdc51f28ee7f6f1eacb272731607d7a1f123e44086819cc7fea096a35517f2a) | 24,779 |
| 6f | signature expired at ledger 6316744 | on-chain FAILED | "signature has expired" | signature has expired | [`5ed544b4b6…`](https://stellar.expert/explorer/testnet/tx/5ed544b4b6f4ee8d8543c013b38f83e70b54b620b8703d0dabf44e3b175ba52a) | 24,779 |
| 6g | attestation by an unregistered officer | on-chain FAILED | UnknownOfficer | UnknownOfficer | [`709bbe34fd…`](https://stellar.expert/explorer/testnet/tx/709bbe34fd7bd2e0a75a205f490dd9f97398d1bcf0cd6fbca41f04c96aa9bcb7) | 26,273 |
| 6h | attestation by a closed officer | on-chain FAILED | OfficerInactive | OfficerInactive | [`53b5708515…`](https://stellar.expert/explorer/testnet/tx/53b570851571a371f9b73d936561bfe6b19db3d92d24ea153babe6eec26c1543) | 26,273 |
| 6i | attestation signed by a key that is not the officer's | on-chain FAILED | "failed ED25519 verification" | failed ED25519 verification | [`bd9d262ecd…`](https://stellar.expert/explorer/testnet/tx/bd9d262ecdb490e079ee5cb916cd1f7ab89d01b9608c36712766dd7a28b44420) | 24,779 |
| 6j | third opening by an officer whose daily cap is 2 | on-chain FAILED | OfficerDailyCapExceeded | OfficerDailyCapExceeded | [`81aed07e88…`](https://stellar.expert/explorer/testnet/tx/81aed07e888434958b033219a46e1ce611d18dadda1ecbf6cc50cbf5350df50c) | 24,774 |
| 6k | first tranche of 251.0000000 USDC (cap 250.0000000) | on-chain FAILED | FirstTrancheCapExceeded | FirstTrancheCapExceeded | [`ab0d72a23d…`](https://stellar.expert/explorer/testnet/tx/ab0d72a23dca1ba0b37e750c6e4da8ecf6386db1b9d3e9a888a02a4e566ca6be) | 24,779 |
| 6l | open_and_pay called by a key that is not the admin | on-chain FAILED | "Unauthorized function call for address" | Unauthorized function call for address | [`6e26cb8066…`](https://stellar.expert/explorer/testnet/tx/6e26cb806614c691386881ede7a8550103346ac99cb5d6157071a3534906cd00) | 24,779 |

- 6a state unchanged: claim still at tranche 2, total 6.2500000 USDC, recipient balance 0.2500000
- 6b state unchanged: the claim still points at the first recipient; the second address was not opened
- 6d state unchanged: B's address was not opened
- 6e the organization side refuses the tampered token: BAD_SIGNATURE
- 6k state unchanged: the address was not opened
- 6c state unchanged: still no USDC trustline on that account

## Batch size

Measured separately with `npm run measure:batch`: **29 accounts** fit in one transaction; the first limit reached is the contract events size (16,384 bytes) (n = 30 needs 16,804 against 16,384). Real transaction with n = 29: [`d7761f11b1…`](https://stellar.expert/explorer/testnet/tx/d7761f11b1c9a702d77f7211df6fbdbd55e0c7fa387f8c91970a076cd8789730). Details: [measurements/batch.md](measurements/batch.md).

## Fees in this run

| Transaction | Fee charged (stroops) | XLM |
|---|---:|---:|
| Single opening (account + trustline + payment), flow 2 | 1,738,568 | 0.1739 |
| Next tranche, flow 3 | 19,331 | 0.0019 |
| Batch opening of 8, per account, flow 4 | 1,708,713 | 0.1709 |
| Batch opening of 29, per account (measurement) | 1,686,388 | 0.1686 |
| Recipient pays the anchor, paid by the recipient, flow 5a | 100 | 0.0000 |
| Recipient moves USDC with the XLM fee share (two operations), paid by the recipient, flow 5b | 200 | 0.0000 |
| Recipient moves USDC again (one operation), paid by the recipient, flow 5b | 100 | 0.0000 |

Opening an account also moves 1.6 XLM from the contract to the recipient: 1.5 XLM stays locked as reserves (account and trustline), 0.1 XLM pays the recipient's own fees.

## What is simulated

- Testnet only: Circle test USDC (`GBBD47…FLA5`), SDF test anchor.
- Offline signing is shown with an in-process network lock (`fetch`, `http`, `https` throw while the phone code runs).
- The anchor's interactive step is done headlessly with the calls its reference UI makes, and obviously fake data: "Test User", `test-user@example.com`, "FAKE TEST BANK", `0000000000`.
- Beneficiary references are invented per run.
