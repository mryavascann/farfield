# Evidence

Regenerate with `npm run demo -- --write-evidence` (new run on testnet), or `npm run evidence` to rewrite this file from the last saved run (`.farfield/runs/latest.json`).

- Run: 2026-12-18T13:07:54.559Z to 2026-12-18T13:10:51.886Z (UTC), 177 s
- Network: Stellar testnet
- Contract: [`CD5PJNXMQNIZN4LZ7RO4TOMXDKCUYXARRODGZMZKYHVEDSIEXMR2BAK3`](https://stellar.expert/explorer/testnet/contract/CD5PJNXMQNIZN4LZ7RO4TOMXDKCUYXARRODGZMZKYHVEDSIEXMR2BAK3)
- Contract wasm sha256: `b57635f443ccf21d9205acc27f6d0149133c8b8b7d420d9c7b6ab0fb9511aea5` (`contracts/disburser/artifacts/disburser.wasm`)
- Admin `GDHKEHKHGPJ4WREQESJ6HJL735EDEGZ6MVQGQREALLUERCHCF4LDN3YU`, sender (fee payer) `GB2HZ4CBNAUXJWD5SYV3ODPDWUG3IVP7DKWSJQNJOQNVNG5LJWEU2TZI`, officer `GAZKT6UXAN6OVAPPK53QGI6JYBPKROJIUDDLQ3IBZ7OGNH65H2RL6LSI`
- Result: **PASS**, 8 of 8 flows verified on Horizon

## Flows

| # | Flow | What it proves | Result | Transactions | Verified facts |
|---|---|---|---|---|---|
| 1 | Offline signature and QR token | The phone needs no network: it makes a key from 12 words and signs only `USDC_SAC.trust(recipient)`. The organization rebuilds the exact authorization from the 236-character token alone. | PASS | open_and_pay with the token: [`750da9b6c1…`](https://stellar.expert/explorer/testnet/tx/750da9b6c1e4961ea55c0382d4b960c1fbb23658b3ced9fcbdeec5a39099323d) | 12-word recovery phrase, SEP-5 key m/44'/148'/0'<br>key made, trust signed and token encoded with the network locked (0 network calls)<br>FF1 token, 236 characters<br>decoded scope: signs: trust (USDC SAC); amount: none; sender: none; organization contract: none<br>recipient recovered from the token; address code 1413<br>authorization rebuilt from the token is byte-identical to the signed one<br>an opening built from the token text alone succeeded on the ledger (flow 2)<br>_describeToken: signs: trust; contract: CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA; recipient: GDABK4WSCWSGSHAZPJGEQJFQNIUBCV5A2SMOFSUODZKSR6UGXUFL5HEU; amount: none; sender: none; address code 1413_ |
| 2 | Single-transaction opening | One transaction opens the account, creates its USDC trustline and pays. The amount is chosen after the signature; a separate account submits and pays the fee. | PASS | open_and_pay: [`750da9b6c1…`](https://stellar.expert/explorer/testnet/tx/750da9b6c1e4961ea55c0382d4b960c1fbb23658b3ced9fcbdeec5a39099323d) | officer attestation bytes built locally equal the contract's attestation_payload<br>authorized by the admin and the recipient's offline trust signature only<br>submitted and paid for by a separate sender account (GB2HZ4…)<br>account_created with 1.6000000 XLM<br>trustline_created for USDC<br>account_credited 4.5000000 USDC<br>it is the only transaction of the new account<br>claim is bound to the recipient, tranche 1 recorded |
| 3 | Next tranche | Later payments need no new signature from the recipient. | PASS | pay_tranche: [`dd1fad7a7c…`](https://stellar.expert/explorer/testnet/tx/dd1fad7a7c4d7f202f0c6fc99fbb53a61c76d84e674537002ff594fc37199212) | no signature from the recipient: only the admin authorized it<br>account_credited 1.7500000 USDC<br>recipient balance is 6.2500000 USDC<br>claim shows 2 tranches paid |
| 4 | Batch opening (8 accounts) | Several accounts are opened in one transaction. | PASS | open_and_pay: [`28a22291f8…`](https://stellar.expert/explorer/testnet/tx/28a22291f89b293b2c779180d1d58cf6a3779b85e62aa2804dda4bc4b8ad1fdc) | 8 recipients signed offline<br>8 account_created effects in one transaction<br>each account: account_created, USDC trustline_created, account_credited 0.5000000 USDC<br>contract stats: +8 accounts opened |
| + | Today's path vs Farfield | A plain classic payment to the same kind of new address fails on the ledger (`op_no_destination`); Farfield opens and pays it. | PASS | classic payment: [`534544aa2b…`](https://stellar.expert/explorer/testnet/tx/534544aa2b30b5b36e66949067e4a40fe1f48fec2a4781e9cf52094ddf012904) (FAILED)<br>open_and_pay: [`4407005151…`](https://stellar.expert/explorer/testnet/tx/44070051514155ca566a62b87ef1672c676996be4b2dfae14bc86750d32313b6) | the recipient address has never been opened<br>classic payment is recorded on the ledger as FAILED (ledger 6315135, fee 100 stroops)<br>result code op_no_destination<br>the address is still not an account<br>account_created with 1.6000000 XLM<br>trustline_created for USDC<br>account_credited 1.0000000 USDC |
| 5a | Cash out through a test anchor (testanchor.stellar.org, SEP-10 + SEP-24) | The recipient logs in to a test anchor with its own key (SEP-10), withdraws (SEP-24) and pays the anchor from its own account, fee included. | PASS | payment to the anchor: [`b9844d35c1…`](https://stellar.expert/explorer/testnet/tx/b9844d35c19a1fed8c8f89e2e5e0b628392577d32c3bb284a9a846ec7382f77b) | the recipient holds at least 6 USDC from flows 2 and 3 (6.2500000)<br>SEP-10 login with the recipient's own key: the JWT's sub is the recipient's address<br>payment of 5 USDC to the anchor (memo id) sent by the recipient, fee 100 stroops paid from the recipient's own XLM<br>anchor status completed 11 s after the payment<br>amount_out 4.5 for amount_in 5.0000000<br>the anchor's record points at the recipient's payment<br>_simulated interactive step: fake test data (Test User, test-user@example.com, FAKE TEST BANK, 0000000000); anchor status incomplete -> pending_user_transfer_start_ |
| 5b | Move USDC to another wallet | The recipient moves USDC to any other Stellar wallet, paying its own fee. | PASS | payment to wallet: [`e8e9ac44da…`](https://stellar.expert/explorer/testnet/tx/e8e9ac44da26ff62c0773976c2d2212f40d26dc65d2dbf42d8b1ab1312b479c1) | sent by the recipient, fee 100 stroops paid by the recipient<br>wallet GAPQA2… holds 0.5000000 USDC |
| 6 | Rejections | What must be refused is refused by the network itself. | PASS | 6a tranche 2 paid again: [`6a8cffa4af…`](https://stellar.expert/explorer/testnet/tx/6a8cffa4af7f8aad74c591a80477be00d8c593361b5d029d71c2652d9b6798e4) (FAILED)<br>6b open_and_pay on a claim that is already bound: [`e35f1d02dd…`](https://stellar.expert/explorer/testnet/tx/e35f1d02dd9fdb9d9e3579c9d4d9fa96e98513c58d4ddc8407afc9c8e32a8e06) (FAILED)<br>6d A's token used to open B's address: [`55c6054ec3…`](https://stellar.expert/explorer/testnet/tx/55c6054ec3b2f2dbb955120984795267d1d864093822244721f4e8ef540797c0) (FAILED)<br>6e tampered recipient signature: [`7b15798572…`](https://stellar.expert/explorer/testnet/tx/7b157985720a4081499e758540bdd3b8b6df8e321cd3e795c8b2030b83972332) (FAILED)<br>6f signature expired at ledger 6315144: [`da79bf45fb…`](https://stellar.expert/explorer/testnet/tx/da79bf45fbd253d2ace9a5f9623f88c8cf95a4ba2074c8ba5a3716efd55c333f) (FAILED)<br>6g attestation by an unregistered officer: [`0f29f34892…`](https://stellar.expert/explorer/testnet/tx/0f29f3489266aaa6c686cbf697c5db9aa544f5a06282e76dd327cc542ddcd6c8) (FAILED)<br>6h attestation by a closed officer: [`f9894e2059…`](https://stellar.expert/explorer/testnet/tx/f9894e20598caa6b8eac84a1606e4337d0414807bbc1599cfc4722445f679662) (FAILED)<br>6i attestation signed by a key that is not the officer's: [`77faefc9d5…`](https://stellar.expert/explorer/testnet/tx/77faefc9d5c4c7203b944b78b500299c145a0c1f36e0b2a24063885cfb03ad1b) (FAILED)<br>6j third opening by an officer whose daily cap is 2: [`2aa2445aa0…`](https://stellar.expert/explorer/testnet/tx/2aa2445aa0293819a2e418029df638b5f02cf089acbdb3f2211c1781e15a1ad6) (FAILED)<br>6k first tranche of 251.0000000 USDC (cap 250.0000000): [`3aed30b547…`](https://stellar.expert/explorer/testnet/tx/3aed30b54775c71ea5251016fbb6a7a4b98e9e25f4ea75037578d8c35971afde) (FAILED)<br>6l open_and_pay called by a key that is not the admin: [`ae69a622a5…`](https://stellar.expert/explorer/testnet/tx/ae69a622a501ff931717b8bd0f5a52e8aa13f8d353cd90b021cf9151f8361b33) (FAILED)<br>6c the same token reused for a new claim: [`d1359297d9…`](https://stellar.expert/explorer/testnet/tx/d1359297d9b369f8568764abb63604fd3f8fe3532f0e42228ec88c49a13d7c26) (FAILED) | see the table below |

### The token of flow 1

`FF1.AHHOAMBNKBC42XWAOKNH…EZFPMQQM` (236 characters, address code 1413). Decoded: signs `trust` on the USDC contract; amount: none; sender: none; organization contract: none. Its nonce was spent by flow 2, which is why 6c fails.

## Rejections (flow 6)

"On-chain FAILED" means the transaction was submitted without simulation and the network recorded it as failed; the simulation refused it as well.

| | Attempt | Where refused | Expected | Observed | Transaction | Fee (stroops) |
|---|---|---|---|---|---|---:|
| 6a | tranche 2 paid again | on-chain FAILED | WrongTranche | WrongTranche | [`6a8cffa4af…`](https://stellar.expert/explorer/testnet/tx/6a8cffa4af7f8aad74c591a80477be00d8c593361b5d029d71c2652d9b6798e4) | 14,602 |
| 6b | open_and_pay on a claim that is already bound | on-chain FAILED | ClaimAlreadyBound | ClaimAlreadyBound | [`e35f1d02dd…`](https://stellar.expert/explorer/testnet/tx/e35f1d02dd9fdb9d9e3579c9d4d9fa96e98513c58d4ddc8407afc9c8e32a8e06) | 26,274 |
| 6c | the same token reused for a new claim | on-chain FAILED | "nonce already exists" | nonce already exists for address | [`d1359297d9…`](https://stellar.expert/explorer/testnet/tx/d1359297d9b369f8568764abb63604fd3f8fe3532f0e42228ec88c49a13d7c26) | 24,836 |
| 6d | A's token used to open B's address | on-chain FAILED | "Unauthorized function call for address" | Unauthorized function call for address | [`55c6054ec3…`](https://stellar.expert/explorer/testnet/tx/55c6054ec3b2f2dbb955120984795267d1d864093822244721f4e8ef540797c0) | 24,779 |
| 6e | tampered recipient signature | on-chain FAILED | "failed ED25519 verification" | failed ED25519 verification | [`7b15798572…`](https://stellar.expert/explorer/testnet/tx/7b157985720a4081499e758540bdd3b8b6df8e321cd3e795c8b2030b83972332) | 24,779 |
| 6f | signature expired at ledger 6315144 | on-chain FAILED | "signature has expired" | signature has expired | [`da79bf45fb…`](https://stellar.expert/explorer/testnet/tx/da79bf45fbd253d2ace9a5f9623f88c8cf95a4ba2074c8ba5a3716efd55c333f) | 24,780 |
| 6g | attestation by an unregistered officer | on-chain FAILED | UnknownOfficer | UnknownOfficer | [`0f29f34892…`](https://stellar.expert/explorer/testnet/tx/0f29f3489266aaa6c686cbf697c5db9aa544f5a06282e76dd327cc542ddcd6c8) | 26,274 |
| 6h | attestation by a closed officer | on-chain FAILED | OfficerInactive | OfficerInactive | [`f9894e2059…`](https://stellar.expert/explorer/testnet/tx/f9894e20598caa6b8eac84a1606e4337d0414807bbc1599cfc4722445f679662) | 26,274 |
| 6i | attestation signed by a key that is not the officer's | on-chain FAILED | "failed ED25519 verification" | failed ED25519 verification | [`77faefc9d5…`](https://stellar.expert/explorer/testnet/tx/77faefc9d5c4c7203b944b78b500299c145a0c1f36e0b2a24063885cfb03ad1b) | 24,780 |
| 6j | third opening by an officer whose daily cap is 2 | on-chain FAILED | OfficerDailyCapExceeded | OfficerDailyCapExceeded | [`2aa2445aa0…`](https://stellar.expert/explorer/testnet/tx/2aa2445aa0293819a2e418029df638b5f02cf089acbdb3f2211c1781e15a1ad6) | 24,775 |
| 6k | first tranche of 251.0000000 USDC (cap 250.0000000) | on-chain FAILED | FirstTrancheCapExceeded | FirstTrancheCapExceeded | [`3aed30b547…`](https://stellar.expert/explorer/testnet/tx/3aed30b54775c71ea5251016fbb6a7a4b98e9e25f4ea75037578d8c35971afde) | 24,780 |
| 6l | open_and_pay called by a key that is not the admin | on-chain FAILED | "Unauthorized function call for address" | Unauthorized function call for address | [`ae69a622a5…`](https://stellar.expert/explorer/testnet/tx/ae69a622a501ff931717b8bd0f5a52e8aa13f8d353cd90b021cf9151f8361b33) | 24,779 |

- 6a state unchanged: claim still at tranche 2, total 6.2500000 USDC, recipient balance 0.7500000
- 6b state unchanged: the claim still points at the first recipient; the second address was not opened
- 6d state unchanged: B's address was not opened
- 6e the organization side refuses the tampered token: BAD_SIGNATURE
- 6k state unchanged: the address was not opened
- 6c state unchanged: still no USDC trustline on that account

## Batch size

Measured separately with `npm run measure:batch`: **29 accounts** fit in one transaction; the first limit reached is the contract events size (16,384 bytes) (n = 30 needs 16,804 against 16,384). Real transaction with n = 29: [`99f81ee442…`](https://stellar.expert/explorer/testnet/tx/99f81ee4426d8fb048072908427b0289e7e34f1b2233a10096a58acf864f1804). The measurement used an earlier contract build (wasm `60cac5e8f3a8…`); rerun `npm run measure:batch` to refresh it for this build. Details: [measurements/batch.md](measurements/batch.md).

## Fees in this run

| Transaction | Fee charged (stroops) | XLM |
|---|---:|---:|
| Single opening (account + trustline + payment), flow 2 | 1,715,366 | 0.1715 |
| Next tranche, flow 3 | 19,323 | 0.0019 |
| Batch opening of 8, per account, flow 4 | 1,685,707 | 0.1686 |
| Batch opening of 29, per account (measurement, contract build `60cac5e8f3a8…`, not this run's) | 3,959,159 | 0.3959 |
| Recipient pays the anchor, paid by the recipient, flow 5a | 100 | 0.0000 |
| Recipient moves USDC, paid by the recipient, flow 5b | 100 | 0.0000 |

Opening an account also moves 1.6 XLM from the contract to the recipient: 1.5 XLM stays locked as reserves (account and trustline), 0.1 XLM pays the recipient's own fees.

## What is simulated

- Testnet only: Circle test USDC (`GBBD47…FLA5`), SDF test anchor.
- Offline signing is shown with an in-process network lock (`fetch`, `http`, `https` throw while the phone code runs).
- The anchor's interactive step is done headlessly with the calls its reference UI makes, and obviously fake data: "Test User", `test-user@example.com`, "FAKE TEST BANK", `0000000000`.
- Beneficiary references are invented per run.
