# Evidence

Regenerate with `npm run demo -- --write-evidence` (new run on testnet), or `npm run evidence` to rewrite this file from the last saved run (`.farfield/runs/latest.json`).

- Run: 2026-12-18T13:18:49.106Z to 2026-12-18T13:21:31.737Z (UTC), 163 s
- Network: Stellar testnet
- Contract: [`CCYCVPM6JI7JMHRJOUJ3XNJGFPMKBL2Y7FPUOR4FCZLKOBYCKO724STA`](https://stellar.expert/explorer/testnet/contract/CCYCVPM6JI7JMHRJOUJ3XNJGFPMKBL2Y7FPUOR4FCZLKOBYCKO724STA)
- Contract wasm sha256: `6ebece87626dc8eaa7b09942dcbc60fce36f639ada6fde85065c1b45fe748618` (`contracts/disburser/artifacts/disburser.wasm`)
- Admin `GDHASWL4YKX54HSVXLZLOOTSLI5UKITT5OSWVNZVKQIYOQCOMXVOF5ZN`, sender (fee payer) `GBT3KL6MMTSNGGXWEURLYHMATAXAA2RVLIQTPM5ZJP6HMMDZTMLX7VJW`, officer `GACJFBV54VCJ3S5QLFEAEXRX63D26WXBXVJRL2TFZSCCT3Y6TQOTRMLA`
- Result: **PASS**, 8 of 8 flows verified on Horizon

## Flows

| # | Flow | What it proves | Result | Transactions | Verified facts |
|---|---|---|---|---|---|
| 1 | Offline signature and QR token | The phone needs no network: it makes a key from 12 words and signs only `USDC_SAC.trust(recipient)`. The organization rebuilds the exact authorization from the 236-character token alone. | PASS | open_and_pay with the token: [`8ec5196906…`](https://stellar.expert/explorer/testnet/tx/8ec51969065aa19139f48d0bdbdf03c0d88be1d0aa65a1dd23673f7e9a9a4b21) | 12-word recovery phrase, SEP-5 key m/44'/148'/0'<br>key made, trust signed and token encoded with the network locked (0 network calls)<br>FF1 token, 236 characters<br>decoded scope: signs: trust (USDC SAC); amount: none; sender: none; organization contract: none<br>recipient recovered from the token; address code 5924<br>authorization rebuilt from the token is byte-identical to the signed one<br>an opening built from the token text alone succeeded on the ledger (flow 2)<br>_describeToken: signs: trust; contract: CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA; recipient: GD2GDLF25MSZIY3EFFA5LYRCEVUOMBOIF454PKNM4RBFQIREU6CNHTS5; amount: none; sender: none; address code 5924_ |
| 2 | Single-transaction opening | One transaction opens the account, creates its USDC trustline and pays. The amount is chosen after the signature; a separate account submits and pays the fee. | PASS | open_and_pay: [`8ec5196906…`](https://stellar.expert/explorer/testnet/tx/8ec51969065aa19139f48d0bdbdf03c0d88be1d0aa65a1dd23673f7e9a9a4b21) | officer attestation bytes built locally equal the contract's attestation_payload<br>authorized by the admin and the recipient's offline trust signature only<br>submitted and paid for by a separate sender account (GBT3KL…)<br>account_created with 1.6000000 XLM<br>trustline_created for USDC<br>account_credited 4.5000000 USDC<br>it is the only transaction of the new account<br>claim is bound to the recipient, tranche 1 recorded |
| 3 | Next tranche | Later payments need no new signature from the recipient. | PASS | pay_tranche: [`5242792464…`](https://stellar.expert/explorer/testnet/tx/5242792464e9705ca9c901a18759a97e77fce10ef251ac11eb3090fa9e403fa4) | no signature from the recipient: only the admin authorized it<br>account_credited 1.7500000 USDC<br>recipient balance is 6.2500000 USDC<br>claim shows 2 tranches paid |
| 4 | Batch opening (8 accounts) | Several accounts are opened in one transaction. | PASS | open_and_pay: [`7ff506e016…`](https://stellar.expert/explorer/testnet/tx/7ff506e0165debd24ea91b679f021b6bbadda2e56bb2d70805445ee5954331eb) | 8 recipients signed offline<br>8 account_created effects in one transaction<br>each account: account_created, USDC trustline_created, account_credited 0.5000000 USDC<br>contract stats: +8 accounts opened |
| + | Today's path vs Farfield | A plain classic payment to the same kind of new address fails on the ledger (`op_no_destination`); Farfield opens and pays it. | PASS | classic payment: [`0b7ef295e4…`](https://stellar.expert/explorer/testnet/tx/0b7ef295e40fb7057b74d4a4994a21bc89a93b1aa0ccae49573b0c8dae7ce5a5) (FAILED)<br>open_and_pay: [`e229fa6ce5…`](https://stellar.expert/explorer/testnet/tx/e229fa6ce5e920885e0369ee926d8717ef2c82a3041c3051e6df819f39007458) | the recipient address has never been opened<br>classic payment is recorded on the ledger as FAILED (ledger 6315260, fee 100 stroops)<br>result code op_no_destination<br>the address is still not an account<br>account_created with 1.6000000 XLM<br>trustline_created for USDC<br>account_credited 1.0000000 USDC |
| 5a | Cash out through a test anchor (testanchor.stellar.org, SEP-10 + SEP-24) | The recipient logs in to a test anchor with its own key (SEP-10), withdraws (SEP-24) and pays the anchor from its own account, fee included. | PASS | payment to the anchor: [`0a73d2e776…`](https://stellar.expert/explorer/testnet/tx/0a73d2e7768c615808748e1fad9d9b0af833fb6db658afc48edfdc8717a999ce) | the recipient holds at least 6 USDC from flows 2 and 3 (6.2500000)<br>SEP-10 login with the recipient's own key: the JWT's sub is the recipient's address<br>payment of 5 USDC to the anchor (memo id) sent by the recipient, fee 100 stroops paid from the recipient's own XLM<br>anchor status completed 11 s after the payment<br>amount_out 4.5 for amount_in 5.0000000<br>the anchor's record points at the recipient's payment<br>_simulated interactive step: fake test data (Test User, test-user@example.com, FAKE TEST BANK, 0000000000); anchor status incomplete -> pending_user_transfer_start_ |
| 5b | Move USDC to another wallet | The recipient moves USDC to any other Stellar wallet, paying its own fee. | PASS | payment to wallet: [`1c2039a641…`](https://stellar.expert/explorer/testnet/tx/1c2039a641bdac9889419279448757a44a5cf9f0eeb483ea99c0116f55573598) | sent by the recipient, fee 100 stroops paid by the recipient<br>wallet GA3SCL… holds 0.5000000 USDC |
| 6 | Rejections | What must be refused is refused by the network itself. | PASS | 6a tranche 2 paid again: [`d67d34d0de…`](https://stellar.expert/explorer/testnet/tx/d67d34d0de3f37fd6faf7c12b96167526450b5741d89c009a908fc122882c279) (FAILED)<br>6b open_and_pay on a claim that is already bound: [`b70395e9b3…`](https://stellar.expert/explorer/testnet/tx/b70395e9b3450bd4ba725350ac5039794edda87fe3c40e51f2f3e6df253288ef) (FAILED)<br>6d A's token used to open B's address: [`31e9dce4fb…`](https://stellar.expert/explorer/testnet/tx/31e9dce4fb9064dec16b34cf12e5ed25970b3d0da3709aeb3854638db7b66443) (FAILED)<br>6e tampered recipient signature: [`e4bc175d1b…`](https://stellar.expert/explorer/testnet/tx/e4bc175d1bc76615775e5f8e3b2c29d3ec2408ed0b833331b0959cfb067fb5a0) (FAILED)<br>6f signature expired at ledger 6315270: [`37e5c6c0a9…`](https://stellar.expert/explorer/testnet/tx/37e5c6c0a97c7d1a3516c04a18003d30a7982c03d47d8115749b3d0e1c06b670) (FAILED)<br>6g attestation by an unregistered officer: [`6ba9e6c608…`](https://stellar.expert/explorer/testnet/tx/6ba9e6c60881ce6a0487233d4340459b85f8aa4ee5a1675975c2f4561694d992) (FAILED)<br>6h attestation by a closed officer: [`6b0f4ed82a…`](https://stellar.expert/explorer/testnet/tx/6b0f4ed82a7d74b21bf6bdeb784d7d0eb2356748d6ab3b349c834fc0931e50da) (FAILED)<br>6i attestation signed by a key that is not the officer's: [`0dd966af68…`](https://stellar.expert/explorer/testnet/tx/0dd966af688d2dfdc66489633e491e957bd51d25ef52bf2c71afd22d01030df2) (FAILED)<br>6j third opening by an officer whose daily cap is 2: [`2239a64e52…`](https://stellar.expert/explorer/testnet/tx/2239a64e5278efaef84d4125fcbaf52fdf4379716acb9577315ba24ee1bd5ce2) (FAILED)<br>6k first tranche of 251.0000000 USDC (cap 250.0000000): [`5b156a7d8f…`](https://stellar.expert/explorer/testnet/tx/5b156a7d8fcd11cd6e91780ce9bc003e0b9106da300d597a71732b2d0c65a80c) (FAILED)<br>6l open_and_pay called by a key that is not the admin: [`0bcaf54258…`](https://stellar.expert/explorer/testnet/tx/0bcaf542587b61c6e5ae04a9459bbf8ac7329ff17532e027bdd15cda2049c25e) (FAILED)<br>6c the same token reused for a new claim: [`a0d389447c…`](https://stellar.expert/explorer/testnet/tx/a0d389447c5d40a58283b77f288d0e81164ece45043c06181f96398ec1257b9d) (FAILED) | see the table below |

### The token of flow 1

`FF1.AHHOAMBNKBC42XWAOKNH…EX7QXEQC` (236 characters, address code 5924). Decoded: signs `trust` on the USDC contract; amount: none; sender: none; organization contract: none. Its nonce was spent by flow 2, which is why 6c fails.

## Rejections (flow 6)

"On-chain FAILED" means the transaction was submitted without simulation and the network recorded it as failed; the simulation refused it as well.

| | Attempt | Where refused | Expected | Observed | Transaction | Fee (stroops) |
|---|---|---|---|---|---|---:|
| 6a | tranche 2 paid again | on-chain FAILED | WrongTranche | WrongTranche | [`d67d34d0de…`](https://stellar.expert/explorer/testnet/tx/d67d34d0de3f37fd6faf7c12b96167526450b5741d89c009a908fc122882c279) | 14,602 |
| 6b | open_and_pay on a claim that is already bound | on-chain FAILED | ClaimAlreadyBound | ClaimAlreadyBound | [`b70395e9b3…`](https://stellar.expert/explorer/testnet/tx/b70395e9b3450bd4ba725350ac5039794edda87fe3c40e51f2f3e6df253288ef) | 26,273 |
| 6c | the same token reused for a new claim | on-chain FAILED | "nonce already exists" | nonce already exists for address | [`a0d389447c…`](https://stellar.expert/explorer/testnet/tx/a0d389447c5d40a58283b77f288d0e81164ece45043c06181f96398ec1257b9d) | 24,835 |
| 6d | A's token used to open B's address | on-chain FAILED | "Unauthorized function call for address" | Unauthorized function call for address | [`31e9dce4fb…`](https://stellar.expert/explorer/testnet/tx/31e9dce4fb9064dec16b34cf12e5ed25970b3d0da3709aeb3854638db7b66443) | 24,779 |
| 6e | tampered recipient signature | on-chain FAILED | "failed ED25519 verification" | failed ED25519 verification | [`e4bc175d1b…`](https://stellar.expert/explorer/testnet/tx/e4bc175d1bc76615775e5f8e3b2c29d3ec2408ed0b833331b0959cfb067fb5a0) | 24,779 |
| 6f | signature expired at ledger 6315270 | on-chain FAILED | "signature has expired" | signature has expired | [`37e5c6c0a9…`](https://stellar.expert/explorer/testnet/tx/37e5c6c0a97c7d1a3516c04a18003d30a7982c03d47d8115749b3d0e1c06b670) | 24,779 |
| 6g | attestation by an unregistered officer | on-chain FAILED | UnknownOfficer | UnknownOfficer | [`6ba9e6c608…`](https://stellar.expert/explorer/testnet/tx/6ba9e6c60881ce6a0487233d4340459b85f8aa4ee5a1675975c2f4561694d992) | 26,273 |
| 6h | attestation by a closed officer | on-chain FAILED | OfficerInactive | OfficerInactive | [`6b0f4ed82a…`](https://stellar.expert/explorer/testnet/tx/6b0f4ed82a7d74b21bf6bdeb784d7d0eb2356748d6ab3b349c834fc0931e50da) | 26,273 |
| 6i | attestation signed by a key that is not the officer's | on-chain FAILED | "failed ED25519 verification" | failed ED25519 verification | [`0dd966af68…`](https://stellar.expert/explorer/testnet/tx/0dd966af688d2dfdc66489633e491e957bd51d25ef52bf2c71afd22d01030df2) | 24,779 |
| 6j | third opening by an officer whose daily cap is 2 | on-chain FAILED | OfficerDailyCapExceeded | OfficerDailyCapExceeded | [`2239a64e52…`](https://stellar.expert/explorer/testnet/tx/2239a64e5278efaef84d4125fcbaf52fdf4379716acb9577315ba24ee1bd5ce2) | 24,774 |
| 6k | first tranche of 251.0000000 USDC (cap 250.0000000) | on-chain FAILED | FirstTrancheCapExceeded | FirstTrancheCapExceeded | [`5b156a7d8f…`](https://stellar.expert/explorer/testnet/tx/5b156a7d8fcd11cd6e91780ce9bc003e0b9106da300d597a71732b2d0c65a80c) | 24,779 |
| 6l | open_and_pay called by a key that is not the admin | on-chain FAILED | "Unauthorized function call for address" | Unauthorized function call for address | [`0bcaf54258…`](https://stellar.expert/explorer/testnet/tx/0bcaf542587b61c6e5ae04a9459bbf8ac7329ff17532e027bdd15cda2049c25e) | 24,779 |

- 6a state unchanged: claim still at tranche 2, total 6.2500000 USDC, recipient balance 0.7500000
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
| Single opening (account + trustline + payment), flow 2 | 1,708,664 | 0.1709 |
| Next tranche, flow 3 | 19,323 | 0.0019 |
| Batch opening of 8, per account, flow 4 | 1,687,902 | 0.1688 |
| Batch opening of 29, per account (measurement) | 1,686,388 | 0.1686 |
| Recipient pays the anchor, paid by the recipient, flow 5a | 100 | 0.0000 |
| Recipient moves USDC, paid by the recipient, flow 5b | 100 | 0.0000 |

Opening an account also moves 1.6 XLM from the contract to the recipient: 1.5 XLM stays locked as reserves (account and trustline), 0.1 XLM pays the recipient's own fees.

## What is simulated

- Testnet only: Circle test USDC (`GBBD47…FLA5`), SDF test anchor.
- Offline signing is shown with an in-process network lock (`fetch`, `http`, `https` throw while the phone code runs).
- The anchor's interactive step is done headlessly with the calls its reference UI makes, and obviously fake data: "Test User", `test-user@example.com`, "FAKE TEST BANK", `0000000000`.
- Beneficiary references are invented per run.
