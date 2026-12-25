# Evidence

Check it without a network: `npm run evidence:verify` reads the ledger records of every linked transaction in [`docs/ledger`](ledger) and follows each one from the signed envelope to the hash of its ledger header. That hash is what to compare with any other copy of testnet's history. The reasons for refusals come from the RPC's diagnostic events, and the opened accounts and trustlines from Horizon's effects.

Regenerate with `npm run demo -- --write-evidence` (new run on testnet), or `npm run evidence` to rewrite this file from the last saved run (`.farfield/runs/latest.json`). Then run `npm run evidence:freeze` to keep the new records.

- Run: 2026-12-22T08:42:19.378Z to 2026-12-22T08:46:16.316Z (UTC), 237 s
- Network: Stellar testnet
- Contract: [`CBU2KJJMVTQAPEC3IRJG7FRIAQPJ7GKWBFBWIBEZMQALF5K6ZOWUQ37X`](https://stellar.expert/explorer/testnet/contract/CBU2KJJMVTQAPEC3IRJG7FRIAQPJ7GKWBFBWIBEZMQALF5K6ZOWUQ37X)
- Contract wasm sha256: `6ebece87626dc8eaa7b09942dcbc60fce36f639ada6fde85065c1b45fe748618` (`contracts/disburser/artifacts/disburser.wasm`)
- Admin `GBWDLGEFPNFLMLIQO2CKM7HM7WRJR4U2D4HM5D4ZVM2BX4EJRHOXRZX6`, sender (fee payer) `GATVS5UEXYRLM7FWZMU4VMSK3UQDQJWSW3QEPX5DGTZVH6MMC4EIJXF7`, officer `GB3KWYIGDR63BNR57GYTBXK7IOOOO3KZM2GDPGGK6OSK634WF5RL5FA3`
- Result: **PASS** - 1 flow verified locally, 7 flows passed ledger checks, 1 comparison checked at submission

## Flows

| # | Flow | What it checks | Result | Transactions | Verified facts |
|---|---|---|---|---|---|
| 1 | Offline signature and QR token | The phone needs no network: it makes a key from 12 words and signs only `USDC_SAC.trust(recipient)`. The organization rebuilds the exact authorization from the 236-character token alone. | PASS | - | 12-word recovery phrase, SEP-5 key m/44'/148'/0'<br>key made, trust signed and token encoded with the network locked (0 network calls)<br>FF1 token, 236 characters<br>decoded scope: signs: trust (USDC SAC); amount: none; sender: none; organization contract: none<br>recipient recovered from the token; address code 1134<br>authorization rebuilt from the token is byte-identical to the signed one<br>_describeToken: signs: trust; contract: CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA; recipient: GDOJDSIRMX4XKNQTX6Z2UGAQNTCPNQOH4IFR272CFW7LZXOHBAFVOROX; amount: none; sender: none; address code 1134_ |
| 2 | Single-transaction opening | One transaction opens the account, creates its USDC trustline and pays. The amount is chosen after the signature; a separate account submits and pays the fee. | PASS | open_and_pay: [`95c41975ec…`](https://stellar.expert/explorer/testnet/tx/95c41975ece6a5049d7aca47eed8b294d3a3669e61a7f5bf1644e1a4f1b9c190) | officer attestation bytes built locally equal the contract's attestation_payload<br>authorized by the admin and the recipient's offline trust signature only<br>submitted and paid for by a separate sender account (GATVS5…)<br>account_created with 1.6000000 XLM<br>trustline_created for USDC<br>account_credited 4.5000000 USDC<br>it is the only transaction of the new account<br>claim is bound to the recipient, tranche 1 recorded<br>an opening built from the token text alone succeeded on the ledger |
| 3 | Next tranche | Later payments need no new signature from the recipient. | PASS | pay_tranche: [`4af5771915…`](https://stellar.expert/explorer/testnet/tx/4af5771915771fa9b6618f91ed8408205d6ed3c2e5a67f0a38f50f4e3eef1b6e) | no signature from the recipient: only the admin authorized it<br>account_credited 1.7500000 USDC<br>recipient balance is 6.2500000 USDC<br>claim shows 2 tranches paid |
| 4 | Batch opening (8 accounts) | Several accounts are opened in one transaction. | PASS | open_and_pay: [`cbfa9de2de…`](https://stellar.expert/explorer/testnet/tx/cbfa9de2de820a73f789c69bad243ab4e5e9f659e016f11a7595fb22079d8055) | 8 recipients signed offline<br>8 account_created effects in one transaction<br>each account: account_created, USDC trustline_created, account_credited 0.5000000 USDC<br>contract stats: +8 accounts opened |
| + | Today's path vs Farfield | A plain classic payment to the same kind of new address fails on the ledger (`op_no_destination`), so today one transaction opens the account and another pays; Farfield does both in one. | PASS | classic payment: [`27a6f45f83…`](https://stellar.expert/explorer/testnet/tx/27a6f45f83324cc98c56e007944510cfec8fa8e80cf9c2773a50d5bca3569b80) (FAILED)<br>open_and_pay: [`f0eabc147c…`](https://stellar.expert/explorer/testnet/tx/f0eabc147c16bf58d1c0952f7c0e1399eb179d3c4f16a09bd66fc9b78b523dab) | the recipient address has never been opened<br>classic payment is recorded on the ledger as FAILED (ledger 6381068, fee 100 stroops)<br>result code op_no_destination<br>the address is still not an account<br>account_created with 1.6000000 XLM<br>trustline_created for USDC<br>account_credited 1.0000000 USDC |
| +2 | Classic transaction signed in advance | The closest route without CAP-73. The recipient signs a complete classic transaction offline. Submitted unchanged, it works. The signature is lost if the amount changes or if the source account sends another transaction first. Both refusals happen at submission: they are not recorded on the ledger, so they have no explorer link and are not counted as ledger evidence. | PASS | classic transaction, unchanged: [`a2eb74d23e…`](https://stellar.expert/explorer/testnet/tx/a2eb74d23e2e258c3a0ab18acd07e554d7a1a825b661ee20a257e297f21bed51) | two recipients each signed a complete transaction offline: open the account, add the USDC trustline, pay 5 USDC, same source account and sequence number<br>5 USDC changed to 6 USDC after the signature: tx_failed, op_bad_auth, rejected at submission, not recorded on the ledger<br>submitted unchanged, the first transaction opened the account and paid 5.0000000 USDC (fee 300 stroops)<br>the second recipient's transaction, after the source account moved on: tx_bad_seq, rejected at submission, not recorded on the ledger<br>two ledgers later the network has no record of either refused transaction, and the second address is still not an account |
| 5a | Cash out through a test anchor (testanchor.stellar.org, SEP-10 + SEP-24) | The recipient logs in to a test anchor with its own key (SEP-10), withdraws (SEP-24) and pays the anchor from its own account, fee included. | PASS | payment to the anchor: [`a95e8f22ff…`](https://stellar.expert/explorer/testnet/tx/a95e8f22ff55a782ddaf581c02e2857540d6c25b5ba0cdf76796224274c090a0) | the recipient holds at least 6 USDC from flows 2 and 3 (6.2500000)<br>SEP-10 login with the recipient's own key: the JWT's sub is the recipient's address<br>payment of 5 USDC to the anchor (memo id) sent by the recipient, fee 100 stroops paid from the recipient's own XLM<br>anchor status completed 9 s after the payment<br>amount_out 4.5 for amount_in 5.0000000<br>the anchor's record points at the recipient's payment<br>_simulated interactive step: fake test data (Test User, test-user@example.com, FAKE TEST BANK, 0000000000); anchor status incomplete -> pending_user_transfer_start_ |
| 5b | Move USDC to another wallet | The recipient moves USDC to another Stellar wallet and pays its own fee. If the wallet has less than 0.005 XLM spendable and the sender has enough XLM, the same transaction adds a 0.01 XLM fee share. | PASS | move to a wallet with no XLM: [`99ff0fbfb6…`](https://stellar.expert/explorer/testnet/tx/99ff0fbfb6c47dbe4ba024bb93812a8487c4b67ca3625f7a05b10838253ba59d)<br>second move, no fee share: [`1ab7b31917…`](https://stellar.expert/explorer/testnet/tx/1ab7b319177948390312ede31123609f3c4ec757d28b4d500c107ac61d653a79) | wallet GBE7MB… has a USDC trustline and 0 spendable XLM (1.5 XLM, all reserve)<br>validateMove: the destination has no spendable XLM, so the fee share is added<br>sent by the recipient, fee 200 stroops paid by the recipient<br>one transaction, two operations: 0.5000000 USDC and 0.0100000 XLM to the wallet<br>the wallet's spendable XLM went from 0 to 0.0100000<br>the recipient keeps 0.0899700 XLM above its reserve (at least 0.02) for later tranches<br>second move to the same wallet: one operation (0.5000000 USDC), no XLM sent, fee 100 stroops<br>wallet holds 1.0000000 USDC and still 0.0100000 spendable XLM |
| 6 | Rejections | What must be refused is refused by the network itself. | PASS | 6a tranche 2 paid again: [`e19793e177…`](https://stellar.expert/explorer/testnet/tx/e19793e1771d37c812673718d3033a87abb9446ea32f01e7c8152e641290fe98) (FAILED)<br>6b open_and_pay on a claim that is already bound: [`91aa1c46eb…`](https://stellar.expert/explorer/testnet/tx/91aa1c46eb69c7deea8e24091333bbae9851e8a32c2cf003a3605800eb848e66) (FAILED)<br>6d A's token used to open B's address: [`25c5aa3652…`](https://stellar.expert/explorer/testnet/tx/25c5aa365278053de141c7776b6be124cb1d7b6467c7d2c5bb03b0a2cfa1cfbb) (FAILED)<br>6e tampered recipient signature: [`72ed39af97…`](https://stellar.expert/explorer/testnet/tx/72ed39af9764909c49689c3be6b0ecd2401b40377df4018a8b04843b91247e13) (FAILED)<br>6f signature expired at ledger 6381084: [`0dcb2c367e…`](https://stellar.expert/explorer/testnet/tx/0dcb2c367e3dd9becb7984e9c33937f0850eec511f6f434e4fdbb515423ae3ba) (FAILED)<br>6g attestation by an unregistered officer: [`9fe53df5b6…`](https://stellar.expert/explorer/testnet/tx/9fe53df5b656af680fcecdb524a343742139d604e2ee95dc775a9ca171d18449) (FAILED)<br>6h attestation by a closed officer: [`f6b2b84cdd…`](https://stellar.expert/explorer/testnet/tx/f6b2b84cdd3733eaedda2bfa387015b6e68289ff5d868a06b5dcb9a5e1986172) (FAILED)<br>6i attestation signed by a key that is not the officer's: [`f7b29d8a4b…`](https://stellar.expert/explorer/testnet/tx/f7b29d8a4be803e03afe1c608215de97639686c5f5c220ce7933e20719c763da) (FAILED)<br>6j third opening by an officer whose daily cap is 2: [`d0663dddd3…`](https://stellar.expert/explorer/testnet/tx/d0663dddd3c366cb65bb7693b94b3d2e3e748e72f0c58f120a5d31aa1583082b) (FAILED)<br>6k first tranche of 251.0000000 USDC (cap 250.0000000): [`65e3959653…`](https://stellar.expert/explorer/testnet/tx/65e39596537977b479d386a64b27b8ea5ec00e42ab274182079cda42edba663c) (FAILED)<br>6l open_and_pay called by a key that is not the admin: [`dc92ecf93c…`](https://stellar.expert/explorer/testnet/tx/dc92ecf93c55f5c12c3a8da78924b936433d2a6a6f8fc78f314a56ad58586739) (FAILED)<br>6c the same token reused for a new claim: [`d95121c1fa…`](https://stellar.expert/explorer/testnet/tx/d95121c1fa7f33b398c48210c31bc1899f936f268dfb81589b78a78a2e49096c) (FAILED) | see the table below |

### The token of flow 1

`FF1.AHHOAMBNKBC42XWAOKNH…MZ6XZBAN` (236 characters, address code 1134). Decoded: signs `trust` on the USDC contract; amount: none; sender: none; organization contract: none. Its nonce was spent by flow 2, which is why 6c fails.

## Rejections (flow 6)

The transactions in FAILED rows were submitted with hand-built resources after the simulation refused them. The ledger recorded their failures. SIMULATION_ONLY indicates missing verified ledger evidence.

| | Attempt | Where refused | Expected | Observed | Transaction | Fee (stroops) |
|---|---|---|---|---|---|---:|
| 6a | tranche 2 paid again | FAILED | WrongTranche | WrongTranche | [`e19793e177…`](https://stellar.expert/explorer/testnet/tx/e19793e1771d37c812673718d3033a87abb9446ea32f01e7c8152e641290fe98) | 14,602 |
| 6b | open_and_pay on a claim that is already bound | FAILED | ClaimAlreadyBound | ClaimAlreadyBound | [`91aa1c46eb…`](https://stellar.expert/explorer/testnet/tx/91aa1c46eb69c7deea8e24091333bbae9851e8a32c2cf003a3605800eb848e66) | 26,273 |
| 6c | the same token reused for a new claim | FAILED | "nonce already exists" | nonce already exists for address | [`d95121c1fa…`](https://stellar.expert/explorer/testnet/tx/d95121c1fa7f33b398c48210c31bc1899f936f268dfb81589b78a78a2e49096c) | 24,835 |
| 6d | A's token used to open B's address | FAILED | "Unauthorized function call for address" | Unauthorized function call for address | [`25c5aa3652…`](https://stellar.expert/explorer/testnet/tx/25c5aa365278053de141c7776b6be124cb1d7b6467c7d2c5bb03b0a2cfa1cfbb) | 24,779 |
| 6e | tampered recipient signature | FAILED | "failed ED25519 verification" | failed ED25519 verification | [`72ed39af97…`](https://stellar.expert/explorer/testnet/tx/72ed39af9764909c49689c3be6b0ecd2401b40377df4018a8b04843b91247e13) | 24,779 |
| 6f | signature expired at ledger 6381084 | FAILED | "signature has expired" | signature has expired | [`0dcb2c367e…`](https://stellar.expert/explorer/testnet/tx/0dcb2c367e3dd9becb7984e9c33937f0850eec511f6f434e4fdbb515423ae3ba) | 24,779 |
| 6g | attestation by an unregistered officer | FAILED | UnknownOfficer | UnknownOfficer | [`9fe53df5b6…`](https://stellar.expert/explorer/testnet/tx/9fe53df5b656af680fcecdb524a343742139d604e2ee95dc775a9ca171d18449) | 26,273 |
| 6h | attestation by a closed officer | FAILED | OfficerInactive | OfficerInactive | [`f6b2b84cdd…`](https://stellar.expert/explorer/testnet/tx/f6b2b84cdd3733eaedda2bfa387015b6e68289ff5d868a06b5dcb9a5e1986172) | 26,273 |
| 6i | attestation signed by a key that is not the officer's | FAILED | "failed ED25519 verification" | failed ED25519 verification | [`f7b29d8a4b…`](https://stellar.expert/explorer/testnet/tx/f7b29d8a4be803e03afe1c608215de97639686c5f5c220ce7933e20719c763da) | 24,779 |
| 6j | third opening by an officer whose daily cap is 2 | FAILED | OfficerDailyCapExceeded | OfficerDailyCapExceeded | [`d0663dddd3…`](https://stellar.expert/explorer/testnet/tx/d0663dddd3c366cb65bb7693b94b3d2e3e748e72f0c58f120a5d31aa1583082b) | 24,774 |
| 6k | first tranche of 251.0000000 USDC (cap 250.0000000) | FAILED | FirstTrancheCapExceeded | FirstTrancheCapExceeded | [`65e3959653…`](https://stellar.expert/explorer/testnet/tx/65e39596537977b479d386a64b27b8ea5ec00e42ab274182079cda42edba663c) | 24,779 |
| 6l | open_and_pay called by a key that is not the admin | FAILED | "Unauthorized function call for address" | Unauthorized function call for address | [`dc92ecf93c…`](https://stellar.expert/explorer/testnet/tx/dc92ecf93c55f5c12c3a8da78924b936433d2a6a6f8fc78f314a56ad58586739) | 24,779 |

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
| Single opening (account + trustline + payment), flow 2 | 2,706,845 | 0.2706845 |
| Next tranche, flow 3 | 19,665 | 0.0019665 |
| Batch opening of 8, per account, flow 4 | 2,668,901 | 0.2668901 |
| Batch opening of 29, per account (measurement) | 1,686,388 | 0.1686388 |
| Classic transaction signed in advance (account + trustline + payment), flow +2 | 300 | 0.0000300 |
| Recipient pays the anchor, paid by the recipient, flow 5a | 100 | 0.0000100 |
| Recipient moves USDC with the XLM fee share (two operations), paid by the recipient, flow 5b | 200 | 0.0000200 |
| Recipient moves USDC again (one operation), paid by the recipient, flow 5b | 100 | 0.0000100 |

Opening an account also moves 1.6 XLM from the contract to the recipient: 1.5 XLM stays locked as reserves (account and trustline), 0.1 XLM pays the recipient's own fees.

## What is simulated

- Testnet only: Circle test USDC (`GBBD47…FLA5`), SDF test anchor.
- Offline signing is shown with an in-process network lock (`fetch`, `http`, `https` throw while the phone code runs).
- The anchor's interactive step is done headlessly with the calls its reference UI makes, and obviously fake data: "Test User", `test-user@example.com`, "FAKE TEST BANK", `0000000000`.
- Beneficiary references are invented per run.
