# Evidence

Regenerate with `npm run demo -- --write-evidence` (new run on testnet), or `npm run evidence` to rewrite this file from the last saved run (`.farfield/runs/latest.json`).

- Run: 2026-12-18T17:06:27.156Z to 2026-12-18T17:09:17.036Z (UTC), 170 s
- Network: Stellar testnet
- Contract: [`CDJMIMK7L3YYP4DYTWGNKNBTFXZM7I4QOVAPC2S4TRCEMPMD4XKRX2FM`](https://stellar.expert/explorer/testnet/contract/CDJMIMK7L3YYP4DYTWGNKNBTFXZM7I4QOVAPC2S4TRCEMPMD4XKRX2FM)
- Contract wasm sha256: `6ebece87626dc8eaa7b09942dcbc60fce36f639ada6fde85065c1b45fe748618` (`contracts/disburser/artifacts/disburser.wasm`)
- Admin `GCCOXVFCOL45LUL6BGT3GUMPUE3PV35OMNY7YVXJ6ANNO7ZNHD64LVUK`, sender (fee payer) `GAWH6UZYJG6PTTU2YNUD7RKL2NE7PKQATYCATNH2EWZH2LZNPK4AKOPF`, officer `GCPJID5N3DJSK7IIH7KWCECGAPNEUWFOV4OME744CBATTYAZFNBCVL43`
- Result: **PASS** ? 1 flow verified locally, 7 flows passed ledger checks

## Flows

| # | Flow | What it checks | Result | Transactions | Verified facts |
|---|---|---|---|---|---|
| 1 | Offline signature and QR token | The phone needs no network: it makes a key from 12 words and signs only `USDC_SAC.trust(recipient)`. The organization rebuilds the exact authorization from the 236-character token alone. | PASS | - | 12-word recovery phrase, SEP-5 key m/44'/148'/0'<br>key made, trust signed and token encoded with the network locked (0 network calls)<br>FF1 token, 236 characters<br>decoded scope: signs: trust (USDC SAC); amount: none; sender: none; organization contract: none<br>recipient recovered from the token; address code 1725<br>authorization rebuilt from the token is byte-identical to the signed one<br>_describeToken: signs: trust; contract: CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA; recipient: GCVCLVD2O46KFGOSXKNTMNHCMXC5DPPS4DHHWZKPOSDZ5G4OGRIVCK7X; amount: none; sender: none; address code 1725_ |
| 2 | Single-transaction opening | One transaction opens the account, creates its USDC trustline and pays. The amount is chosen after the signature; a separate account submits and pays the fee. | PASS | open_and_pay: [`1aa99f0737…`](https://stellar.expert/explorer/testnet/tx/1aa99f07373d5c2ca753fc5cd680644ee6fb9ca1c91dde7d7c7e721e2749a775) | officer attestation bytes built locally equal the contract's attestation_payload<br>authorized by the admin and the recipient's offline trust signature only<br>submitted and paid for by a separate sender account (GAWH6U…)<br>account_created with 1.6000000 XLM<br>trustline_created for USDC<br>account_credited 4.5000000 USDC<br>it is the only transaction of the new account<br>claim is bound to the recipient, tranche 1 recorded<br>an opening built from the token text alone succeeded on the ledger |
| 3 | Next tranche | Later payments need no new signature from the recipient. | PASS | pay_tranche: [`629a49fc2e…`](https://stellar.expert/explorer/testnet/tx/629a49fc2e4167ab3604b6805c4e4e3fa7ae0d4606f5f58032f7bda899fbf9e2) | no signature from the recipient: only the admin authorized it<br>account_credited 1.7500000 USDC<br>recipient balance is 6.2500000 USDC<br>claim shows 2 tranches paid |
| 4 | Batch opening (8 accounts) | Several accounts are opened in one transaction. | PASS | open_and_pay: [`c13b6ac7c6…`](https://stellar.expert/explorer/testnet/tx/c13b6ac7c69b7fc785e66cf06b085cc098a5398f009ce37fc8178788c7892b1d) | 8 recipients signed offline<br>8 account_created effects in one transaction<br>each account: account_created, USDC trustline_created, account_credited 0.5000000 USDC<br>contract stats: +8 accounts opened |
| + | Today's path vs Farfield | A plain classic payment to the same kind of new address fails on the ledger (`op_no_destination`); Farfield opens and pays it. | PASS | classic payment: [`4bbbbc060e…`](https://stellar.expert/explorer/testnet/tx/4bbbbc060ea9148a2f8072eb437ab623d8256d3d25ded3de7616f3f2d919c8c6) (FAILED)<br>open_and_pay: [`d0cab49c64…`](https://stellar.expert/explorer/testnet/tx/d0cab49c64f428cfeec1fff98af35a823c7799502ba811c38aca8f3f48b1ac69) | the recipient address has never been opened<br>classic payment is recorded on the ledger as FAILED (ledger 6317991, fee 100 stroops)<br>result code op_no_destination<br>the address is still not an account<br>account_created with 1.6000000 XLM<br>trustline_created for USDC<br>account_credited 1.0000000 USDC |
| 5a | Cash out through a test anchor (testanchor.stellar.org, SEP-10 + SEP-24) | The recipient logs in to a test anchor with its own key (SEP-10), withdraws (SEP-24) and pays the anchor from its own account, fee included. | PASS | payment to the anchor: [`4f854b2a01…`](https://stellar.expert/explorer/testnet/tx/4f854b2a01db6e0d49c9d7788cf8b22bea6351f77adae52b60ede2fbd28c140d) | the recipient holds at least 6 USDC from flows 2 and 3 (6.2500000)<br>SEP-10 login with the recipient's own key: the JWT's sub is the recipient's address<br>payment of 5 USDC to the anchor (memo id) sent by the recipient, fee 100 stroops paid from the recipient's own XLM<br>anchor status completed 11 s after the payment<br>amount_out 4.5 for amount_in 5.0000000<br>the anchor's record points at the recipient's payment<br>_simulated interactive step: fake test data (Test User, test-user@example.com, FAKE TEST BANK, 0000000000); anchor status incomplete -> pending_user_transfer_start_ |
| 5b | Move USDC to another wallet | The recipient moves USDC to another Stellar wallet and pays its own fee. If the wallet has less than 0.005 XLM spendable and the sender has enough XLM, the same transaction adds a 0.01 XLM fee share. | PASS | move to a wallet with no XLM: [`80660c83b3…`](https://stellar.expert/explorer/testnet/tx/80660c83b38194eec2b883ea33a4b4ec173cc78b72ee075a462a4b61602efc74)<br>second move, no fee share: [`046e6e6cd8…`](https://stellar.expert/explorer/testnet/tx/046e6e6cd8e25da9077ad233f85e199985d419bab49148a36b5b7abb7a508e2b) | wallet GDDQOV… has a USDC trustline and 0 spendable XLM (1.5 XLM, all reserve)<br>validateMove: the destination has no spendable XLM, so the fee share is added<br>sent by the recipient, fee 200 stroops paid by the recipient<br>one transaction, two operations: 0.5000000 USDC and 0.0100000 XLM to the wallet<br>the wallet's spendable XLM went from 0 to 0.0100000<br>the recipient keeps 0.0899700 XLM above its reserve (at least 0.02) for later tranches<br>second move to the same wallet: one operation (0.5000000 USDC), no XLM sent, fee 100 stroops<br>wallet holds 1.0000000 USDC and still 0.0100000 spendable XLM |
| 6 | Rejections | What must be refused is refused by the network itself. | PASS | 6a tranche 2 paid again: [`6c076fd559…`](https://stellar.expert/explorer/testnet/tx/6c076fd5590d4025b6dea4c78761902a20fcc173a617e1e773408bee6f9c5653) (FAILED)<br>6b open_and_pay on a claim that is already bound: [`7c27998c17…`](https://stellar.expert/explorer/testnet/tx/7c27998c17abda9eb6dbf0c537227a4844c8f0a6204ea5261ad46b6ad82a1444) (FAILED)<br>6d A's token used to open B's address: [`6d63a49d3f…`](https://stellar.expert/explorer/testnet/tx/6d63a49d3f5d83fac5618f9c35fc16db4a01f4315f3e41937762d679132270cd) (FAILED)<br>6e tampered recipient signature: [`67d245e41d…`](https://stellar.expert/explorer/testnet/tx/67d245e41d568e7f008e191eafd549fa37cf7751122a468138c2b328ada2d80a) (FAILED)<br>6f signature expired at ledger 6318003: [`fb64601953…`](https://stellar.expert/explorer/testnet/tx/fb646019534727c76670b86b98505f64311193e4ab455b55aa39da1345fd956b) (FAILED)<br>6g attestation by an unregistered officer: [`bed3398595…`](https://stellar.expert/explorer/testnet/tx/bed339859516097a873441f824adb408ed609f508b82cb6fca50d417998cf8a1) (FAILED)<br>6h attestation by a closed officer: [`27b294771d…`](https://stellar.expert/explorer/testnet/tx/27b294771d105ca12a7b33212bbcb7f36eb9299e04537301e9302bacf72fc765) (FAILED)<br>6i attestation signed by a key that is not the officer's: [`484242b609…`](https://stellar.expert/explorer/testnet/tx/484242b609fb1e227d3e2844ef512af17a344523b1a0a1dfde1fa281dd926339) (FAILED)<br>6j third opening by an officer whose daily cap is 2: [`24dcf8f00c…`](https://stellar.expert/explorer/testnet/tx/24dcf8f00cb0bc63c88f5e13643e543e6040a950a780c212ebdbdf51c439f7cd) (FAILED)<br>6k first tranche of 251.0000000 USDC (cap 250.0000000): [`70dce19091…`](https://stellar.expert/explorer/testnet/tx/70dce190910cbed4500abcffeea486bbd92be68480755dae50ac3f98c3f2928f) (FAILED)<br>6l open_and_pay called by a key that is not the admin: [`729dd43a45…`](https://stellar.expert/explorer/testnet/tx/729dd43a4556fc916b4b74375f66885089ccab40c64094425990b399aa1a10b5) (FAILED)<br>6c the same token reused for a new claim: [`41891589cb…`](https://stellar.expert/explorer/testnet/tx/41891589cb2dabd6b364e1527a89e38268b52f9c1b5eb33e5e0ad5c3890cdc18) (FAILED) | see the table below |

### The token of flow 1

`FF1.AHHOAMBNKBC42XWAOKNH…EWLPKQYP` (236 characters, address code 1725). Decoded: signs `trust` on the USDC contract; amount: none; sender: none; organization contract: none. Its nonce was spent by flow 2, which is why 6c fails.

## Rejections (flow 6)

The transactions in FAILED rows were submitted with hand-built resources after the simulation refused them. The ledger recorded their failures. SIMULATION_ONLY indicates missing verified ledger evidence.

| | Attempt | Where refused | Expected | Observed | Transaction | Fee (stroops) |
|---|---|---|---|---|---|---:|
| 6a | tranche 2 paid again | FAILED | WrongTranche | WrongTranche | [`6c076fd559…`](https://stellar.expert/explorer/testnet/tx/6c076fd5590d4025b6dea4c78761902a20fcc173a617e1e773408bee6f9c5653) | 14,602 |
| 6b | open_and_pay on a claim that is already bound | FAILED | ClaimAlreadyBound | ClaimAlreadyBound | [`7c27998c17…`](https://stellar.expert/explorer/testnet/tx/7c27998c17abda9eb6dbf0c537227a4844c8f0a6204ea5261ad46b6ad82a1444) | 26,273 |
| 6c | the same token reused for a new claim | FAILED | "nonce already exists" | nonce already exists for address | [`41891589cb…`](https://stellar.expert/explorer/testnet/tx/41891589cb2dabd6b364e1527a89e38268b52f9c1b5eb33e5e0ad5c3890cdc18) | 24,835 |
| 6d | A's token used to open B's address | FAILED | "Unauthorized function call for address" | Unauthorized function call for address | [`6d63a49d3f…`](https://stellar.expert/explorer/testnet/tx/6d63a49d3f5d83fac5618f9c35fc16db4a01f4315f3e41937762d679132270cd) | 24,779 |
| 6e | tampered recipient signature | FAILED | "failed ED25519 verification" | failed ED25519 verification | [`67d245e41d…`](https://stellar.expert/explorer/testnet/tx/67d245e41d568e7f008e191eafd549fa37cf7751122a468138c2b328ada2d80a) | 24,779 |
| 6f | signature expired at ledger 6318003 | FAILED | "signature has expired" | signature has expired | [`fb64601953…`](https://stellar.expert/explorer/testnet/tx/fb646019534727c76670b86b98505f64311193e4ab455b55aa39da1345fd956b) | 24,779 |
| 6g | attestation by an unregistered officer | FAILED | UnknownOfficer | UnknownOfficer | [`bed3398595…`](https://stellar.expert/explorer/testnet/tx/bed339859516097a873441f824adb408ed609f508b82cb6fca50d417998cf8a1) | 26,273 |
| 6h | attestation by a closed officer | FAILED | OfficerInactive | OfficerInactive | [`27b294771d…`](https://stellar.expert/explorer/testnet/tx/27b294771d105ca12a7b33212bbcb7f36eb9299e04537301e9302bacf72fc765) | 26,273 |
| 6i | attestation signed by a key that is not the officer's | FAILED | "failed ED25519 verification" | failed ED25519 verification | [`484242b609…`](https://stellar.expert/explorer/testnet/tx/484242b609fb1e227d3e2844ef512af17a344523b1a0a1dfde1fa281dd926339) | 24,779 |
| 6j | third opening by an officer whose daily cap is 2 | FAILED | OfficerDailyCapExceeded | OfficerDailyCapExceeded | [`24dcf8f00c…`](https://stellar.expert/explorer/testnet/tx/24dcf8f00cb0bc63c88f5e13643e543e6040a950a780c212ebdbdf51c439f7cd) | 24,774 |
| 6k | first tranche of 251.0000000 USDC (cap 250.0000000) | FAILED | FirstTrancheCapExceeded | FirstTrancheCapExceeded | [`70dce19091…`](https://stellar.expert/explorer/testnet/tx/70dce190910cbed4500abcffeea486bbd92be68480755dae50ac3f98c3f2928f) | 24,779 |
| 6l | open_and_pay called by a key that is not the admin | FAILED | "Unauthorized function call for address" | Unauthorized function call for address | [`729dd43a45…`](https://stellar.expert/explorer/testnet/tx/729dd43a4556fc916b4b74375f66885089ccab40c64094425990b399aa1a10b5) | 24,779 |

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
| Single opening (account + trustline + payment), flow 2 | 1,752,021 | 0.1752021 |
| Next tranche, flow 3 | 19,336 | 0.0019336 |
| Batch opening of 8, per account, flow 4 | 1,726,102 | 0.1726102 |
| Batch opening of 29, per account (measurement) | 1,686,388 | 0.1686388 |
| Recipient pays the anchor, paid by the recipient, flow 5a | 100 | 0.0000100 |
| Recipient moves USDC with the XLM fee share (two operations), paid by the recipient, flow 5b | 200 | 0.0000200 |
| Recipient moves USDC again (one operation), paid by the recipient, flow 5b | 100 | 0.0000100 |

Opening an account also moves 1.6 XLM from the contract to the recipient: 1.5 XLM stays locked as reserves (account and trustline), 0.1 XLM pays the recipient's own fees.

## What is simulated

- Testnet only: Circle test USDC (`GBBD47…FLA5`), SDF test anchor.
- Offline signing is shown with an in-process network lock (`fetch`, `http`, `https` throw while the phone code runs).
- The anchor's interactive step is done headlessly with the calls its reference UI makes, and obviously fake data: "Test User", `test-user@example.com`, "FAKE TEST BANK", `0000000000`.
- Beneficiary references are invented per run.
