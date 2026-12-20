# Evidence

Regenerate with `npm run demo -- --write-evidence` (new run on testnet), or `npm run evidence` to rewrite this file from the last saved run (`.farfield/runs/latest.json`).

- Run: 2026-12-20T15:27:49.678Z to 2026-12-20T15:30:58.060Z (UTC), 188 s
- Network: Stellar testnet
- Contract: [`CBHD6FQTWF5MUIFQJC5JVICENUE227ZR4AI7AGJE3BBKYII36Z5QZ2AL`](https://stellar.expert/explorer/testnet/contract/CBHD6FQTWF5MUIFQJC5JVICENUE227ZR4AI7AGJE3BBKYII36Z5QZ2AL)
- Contract wasm sha256: `6ebece87626dc8eaa7b09942dcbc60fce36f639ada6fde85065c1b45fe748618` (`contracts/disburser/artifacts/disburser.wasm`)
- Admin `GD3TKIRBSX6K7K35UZK7R7DQR6M5X7LD3LERSSSDLMIM2K63OPFXPVBX`, sender (fee payer) `GDKMVJV37ANUC775GSBHI3EQMFMN4R4IJ2QOFF2R3HRES5I4YBVALH3M`, officer `GASEH6XITFTFRQ2Z6Z2TPVOKGNZXGOPZCV7VDBP3HVQZT3Z6D7IX4ZMX`
- Result: **PASS** - 1 flow verified locally, 7 flows passed ledger checks

## Flows

| # | Flow | What it checks | Result | Transactions | Verified facts |
|---|---|---|---|---|---|
| 1 | Offline signature and QR token | The phone needs no network: it makes a key from 12 words and signs only `USDC_SAC.trust(recipient)`. The organization rebuilds the exact authorization from the 236-character token alone. | PASS | - | 12-word recovery phrase, SEP-5 key m/44'/148'/0'<br>key made, trust signed and token encoded with the network locked (0 network calls)<br>FF1 token, 236 characters<br>decoded scope: signs: trust (USDC SAC); amount: none; sender: none; organization contract: none<br>recipient recovered from the token; address code 8762<br>authorization rebuilt from the token is byte-identical to the signed one<br>_describeToken: signs: trust; contract: CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA; recipient: GBRVY63EOE2WQSIL4O7O3NM3CO4YZSBTDZV7D6MUBZONNOQW3EKFGK6H; amount: none; sender: none; address code 8762_ |
| 2 | Single-transaction opening | One transaction opens the account, creates its USDC trustline and pays. The amount is chosen after the signature; a separate account submits and pays the fee. | PASS | open_and_pay: [`1cdbfadda1…`](https://stellar.expert/explorer/testnet/tx/1cdbfadda1d007cf09447e291873c5e45521795b0554cfc50c4cbfd3f7f37b3a) | officer attestation bytes built locally equal the contract's attestation_payload<br>authorized by the admin and the recipient's offline trust signature only<br>submitted and paid for by a separate sender account (GDKMVJ…)<br>account_created with 1.6000000 XLM<br>trustline_created for USDC<br>account_credited 4.5000000 USDC<br>it is the only transaction of the new account<br>claim is bound to the recipient, tranche 1 recorded<br>an opening built from the token text alone succeeded on the ledger |
| 3 | Next tranche | Later payments need no new signature from the recipient. | PASS | pay_tranche: [`1d45a7f3bd…`](https://stellar.expert/explorer/testnet/tx/1d45a7f3bdd7c260319d41f6d49166e84b8108dd86c0e4071211577d0301da12) | no signature from the recipient: only the admin authorized it<br>account_credited 1.7500000 USDC<br>recipient balance is 6.2500000 USDC<br>claim shows 2 tranches paid |
| 4 | Batch opening (8 accounts) | Several accounts are opened in one transaction. | PASS | open_and_pay: [`230d346a2f…`](https://stellar.expert/explorer/testnet/tx/230d346a2ff50faa7bf324c8a1930ffe06d7721145a946395552b8c829f9f654) | 8 recipients signed offline<br>8 account_created effects in one transaction<br>each account: account_created, USDC trustline_created, account_credited 0.5000000 USDC<br>contract stats: +8 accounts opened |
| + | Today's path vs Farfield | A plain classic payment to the same kind of new address fails on the ledger (`op_no_destination`); Farfield opens and pays it. | PASS | classic payment: [`a3d566f516…`](https://stellar.expert/explorer/testnet/tx/a3d566f516161cf09033b6bfe517b870e132868db07b06f21811789d0026d21c) (FAILED)<br>open_and_pay: [`fbc5264423…`](https://stellar.expert/explorer/testnet/tx/fbc52644236c8ba86881e0b5342b4c15f04619e9dc4b1a2f4824bd1f1ce4dfa4) | the recipient address has never been opened<br>classic payment is recorded on the ledger as FAILED (ledger 6351373, fee 100 stroops)<br>result code op_no_destination<br>the address is still not an account<br>account_created with 1.6000000 XLM<br>trustline_created for USDC<br>account_credited 1.0000000 USDC |
| 5a | Cash out through a test anchor (testanchor.stellar.org, SEP-10 + SEP-24) | The recipient logs in to a test anchor with its own key (SEP-10), withdraws (SEP-24) and pays the anchor from its own account, fee included. | PASS | payment to the anchor: [`700b6ab7df…`](https://stellar.expert/explorer/testnet/tx/700b6ab7df21cc7812d1230591decfe44e4bd2c03179cabcf80f2a26bfb63f55) | the recipient holds at least 6 USDC from flows 2 and 3 (6.2500000)<br>SEP-10 login with the recipient's own key: the JWT's sub is the recipient's address<br>payment of 5 USDC to the anchor (memo id) sent by the recipient, fee 100 stroops paid from the recipient's own XLM<br>anchor status completed 11 s after the payment<br>amount_out 4.5 for amount_in 5.0000000<br>the anchor's record points at the recipient's payment<br>_simulated interactive step: fake test data (Test User, test-user@example.com, FAKE TEST BANK, 0000000000); anchor status incomplete -> pending_user_transfer_start_ |
| 5b | Move USDC to another wallet | The recipient moves USDC to another Stellar wallet and pays its own fee. If the wallet has less than 0.005 XLM spendable and the sender has enough XLM, the same transaction adds a 0.01 XLM fee share. | PASS | move to a wallet with no XLM: [`5ff0508784…`](https://stellar.expert/explorer/testnet/tx/5ff0508784a6a84cf2e72a9e42f2282c5d0cf623697698c1df9f8ef3a4f3bd8c)<br>second move, no fee share: [`199c1ffa1f…`](https://stellar.expert/explorer/testnet/tx/199c1ffa1fb2fbbee3ff6d4e6f5aae248f1bab172e0c95ef659a07e920cf33b6) | wallet GCKQW4… has a USDC trustline and 0 spendable XLM (1.5 XLM, all reserve)<br>validateMove: the destination has no spendable XLM, so the fee share is added<br>sent by the recipient, fee 200 stroops paid by the recipient<br>one transaction, two operations: 0.5000000 USDC and 0.0100000 XLM to the wallet<br>the wallet's spendable XLM went from 0 to 0.0100000<br>the recipient keeps 0.0899700 XLM above its reserve (at least 0.02) for later tranches<br>second move to the same wallet: one operation (0.5000000 USDC), no XLM sent, fee 100 stroops<br>wallet holds 1.0000000 USDC and still 0.0100000 spendable XLM |
| 6 | Rejections | What must be refused is refused by the network itself. | PASS | 6a tranche 2 paid again: [`19470442a1…`](https://stellar.expert/explorer/testnet/tx/19470442a1e86b2cc1c4f5b963a00d65ffd004c15898974d9afb1254ca2a42a9) (FAILED)<br>6b open_and_pay on a claim that is already bound: [`c14b657c4f…`](https://stellar.expert/explorer/testnet/tx/c14b657c4f162f5d8c39a5133232a90f18083f89446d1577bd936e56de2195c2) (FAILED)<br>6d A's token used to open B's address: [`d3350a95c3…`](https://stellar.expert/explorer/testnet/tx/d3350a95c3e0e0bc9ed1e162b2b6f7f2ebae41053c7a17019d2b3d6e0084241c) (FAILED)<br>6e tampered recipient signature: [`2e3c3e627f…`](https://stellar.expert/explorer/testnet/tx/2e3c3e627fef56b1ffdf5735934c49c4511fc8884a271e8b68f38a7febe45742) (FAILED)<br>6f signature expired at ledger 6351384: [`893405f314…`](https://stellar.expert/explorer/testnet/tx/893405f314d9eb1ab950a5015fd9ee2a5aee521f3c8e838510fb3a6ef0424572) (FAILED)<br>6g attestation by an unregistered officer: [`61ab3c495e…`](https://stellar.expert/explorer/testnet/tx/61ab3c495e1d8a311e386c0441d5ff7844caff23d626b6596b20b909d6ff3479) (FAILED)<br>6h attestation by a closed officer: [`c0dbd1a273…`](https://stellar.expert/explorer/testnet/tx/c0dbd1a273550f935b0bd9bc4c21ea7c3bf54a8260c7b998e2f930ae8f758323) (FAILED)<br>6i attestation signed by a key that is not the officer's: [`fc92c1f08b…`](https://stellar.expert/explorer/testnet/tx/fc92c1f08be129d26e8cbae844d3ea6051315ce76ff79c8f0509988406193def) (FAILED)<br>6j third opening by an officer whose daily cap is 2: [`64c3316bd8…`](https://stellar.expert/explorer/testnet/tx/64c3316bd8d291a4e1ae3645539bf8bb0f5d7b444c87dbbb6e468954a2bc1dd0) (FAILED)<br>6k first tranche of 251.0000000 USDC (cap 250.0000000): [`0fe5d520d7…`](https://stellar.expert/explorer/testnet/tx/0fe5d520d7dad56e3487d304fc66d05ce0e41f676a97f4b207b61912c65f55d5) (FAILED)<br>6l open_and_pay called by a key that is not the admin: [`aafa1ea00e…`](https://stellar.expert/explorer/testnet/tx/aafa1ea00e4d8b2e4a8bac6f25357abca27e65b747e3a282af851f444be3b9a7) (FAILED)<br>6c the same token reused for a new claim: [`8e26ef3b82…`](https://stellar.expert/explorer/testnet/tx/8e26ef3b822609da17cd7c1cf7c9283e1170d67a634155f44b4b23c767118cd1) (FAILED) | see the table below |

### The token of flow 1

`FF1.AHHOAMBNKBC42XWAOKNH…4I2DYSYF` (236 characters, address code 8762). Decoded: signs `trust` on the USDC contract; amount: none; sender: none; organization contract: none. Its nonce was spent by flow 2, which is why 6c fails.

## Rejections (flow 6)

The transactions in FAILED rows were submitted with hand-built resources after the simulation refused them. The ledger recorded their failures. SIMULATION_ONLY indicates missing verified ledger evidence.

| | Attempt | Where refused | Expected | Observed | Transaction | Fee (stroops) |
|---|---|---|---|---|---|---:|
| 6a | tranche 2 paid again | FAILED | WrongTranche | WrongTranche | [`19470442a1…`](https://stellar.expert/explorer/testnet/tx/19470442a1e86b2cc1c4f5b963a00d65ffd004c15898974d9afb1254ca2a42a9) | 14,601 |
| 6b | open_and_pay on a claim that is already bound | FAILED | ClaimAlreadyBound | ClaimAlreadyBound | [`c14b657c4f…`](https://stellar.expert/explorer/testnet/tx/c14b657c4f162f5d8c39a5133232a90f18083f89446d1577bd936e56de2195c2) | 26,275 |
| 6c | the same token reused for a new claim | FAILED | "nonce already exists" | nonce already exists for address | [`8e26ef3b82…`](https://stellar.expert/explorer/testnet/tx/8e26ef3b822609da17cd7c1cf7c9283e1170d67a634155f44b4b23c767118cd1) | 24,837 |
| 6d | A's token used to open B's address | FAILED | "Unauthorized function call for address" | Unauthorized function call for address | [`d3350a95c3…`](https://stellar.expert/explorer/testnet/tx/d3350a95c3e0e0bc9ed1e162b2b6f7f2ebae41053c7a17019d2b3d6e0084241c) | 24,781 |
| 6e | tampered recipient signature | FAILED | "failed ED25519 verification" | failed ED25519 verification | [`2e3c3e627f…`](https://stellar.expert/explorer/testnet/tx/2e3c3e627fef56b1ffdf5735934c49c4511fc8884a271e8b68f38a7febe45742) | 24,781 |
| 6f | signature expired at ledger 6351384 | FAILED | "signature has expired" | signature has expired | [`893405f314…`](https://stellar.expert/explorer/testnet/tx/893405f314d9eb1ab950a5015fd9ee2a5aee521f3c8e838510fb3a6ef0424572) | 24,781 |
| 6g | attestation by an unregistered officer | FAILED | UnknownOfficer | UnknownOfficer | [`61ab3c495e…`](https://stellar.expert/explorer/testnet/tx/61ab3c495e1d8a311e386c0441d5ff7844caff23d626b6596b20b909d6ff3479) | 26,275 |
| 6h | attestation by a closed officer | FAILED | OfficerInactive | OfficerInactive | [`c0dbd1a273…`](https://stellar.expert/explorer/testnet/tx/c0dbd1a273550f935b0bd9bc4c21ea7c3bf54a8260c7b998e2f930ae8f758323) | 26,275 |
| 6i | attestation signed by a key that is not the officer's | FAILED | "failed ED25519 verification" | failed ED25519 verification | [`fc92c1f08b…`](https://stellar.expert/explorer/testnet/tx/fc92c1f08be129d26e8cbae844d3ea6051315ce76ff79c8f0509988406193def) | 24,781 |
| 6j | third opening by an officer whose daily cap is 2 | FAILED | OfficerDailyCapExceeded | OfficerDailyCapExceeded | [`64c3316bd8…`](https://stellar.expert/explorer/testnet/tx/64c3316bd8d291a4e1ae3645539bf8bb0f5d7b444c87dbbb6e468954a2bc1dd0) | 24,776 |
| 6k | first tranche of 251.0000000 USDC (cap 250.0000000) | FAILED | FirstTrancheCapExceeded | FirstTrancheCapExceeded | [`0fe5d520d7…`](https://stellar.expert/explorer/testnet/tx/0fe5d520d7dad56e3487d304fc66d05ce0e41f676a97f4b207b61912c65f55d5) | 24,781 |
| 6l | open_and_pay called by a key that is not the admin | FAILED | "Unauthorized function call for address" | Unauthorized function call for address | [`aafa1ea00e…`](https://stellar.expert/explorer/testnet/tx/aafa1ea00e4d8b2e4a8bac6f25357abca27e65b747e3a282af851f444be3b9a7) | 24,781 |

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
| Single opening (account + trustline + payment), flow 2 | 2,104,134 | 0.2104134 |
| Next tranche, flow 3 | 19,457 | 0.0019457 |
| Batch opening of 8, per account, flow 4 | 2,071,193 | 0.2071193 |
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
