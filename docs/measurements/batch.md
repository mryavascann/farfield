# Batch opening: how many accounts fit in one transaction

Measured on Stellar testnet on 2026-12-18 with `npm run measure:batch`. Each item opens a new account (1.6 XLM), adds its USDC trustline with the recipient's offline `trust` signature, and pays 0.01 USDC, all inside one `open_and_pay` call. Contract: `CDS4YOIGVM5UN7GETJS74MPDUH54BFOUJFYGGRK46NKTLLIKQBMUTSSU`.

**Largest n that fits: 29.** First limit reached: **contract events size (16,384 bytes)** (n = 30 needs 16,804 against 16,384).

Real transaction with n = 29: [99f81ee4426d8fb048072908427b0289e7e34f1b2233a10096a58acf864f1804](https://stellar.expert/explorer/testnet/tx/99f81ee4426d8fb048072908427b0289e7e34f1b2233a10096a58acf864f1804), 29 `account_created` effects on Horizon, fee 114,815,622 stroops.

Boundary check with n = 30: FAILED ([dc2af30cc7bc5a0031e4eddd28747deb7a0c174504b129350953b1476da9f315](https://stellar.expert/explorer/testnet/tx/dc2af30cc7bc5a0031e4eddd28747deb7a0c174504b129350953b1476da9f315); transaction FAILED op_resource_limit_exceeded).

## Per-n simulation

| n | Result | Instructions | Read entries | Write entries | Disk-read entries | Write bytes | Tx bytes | Event bytes | Resource fee (stroops) |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 5 | pass | 13,672,327 | 6 | 25 | 12 | 4,364 | 7,688 | 2,804 | 22,785,710 |
| 10 | pass | 26,210,518 | 6 | 45 | 22 | 7,544 | 14,008 | 5,604 | 45,538,603 |
| 20 | pass | 52,997,867 | 6 | 85 | 42 | 13,904 | 26,648 | 11,204 | 91,044,900 |
| 25 | pass | 67,195,575 | 6 | 105 | 52 | 17,084 | 32,968 | 14,004 | 113,799,302 |
| 27 | pass | 73,039,386 | 6 | 113 | 56 | 18,356 | 35,496 | 15,124 | 122,900,709 |
| 28 | pass | 75,988,747 | 6 | 117 | 58 | 18,992 | 36,760 | 15,684 | 127,451,419 |
| 29 | pass | 78,962,743 | 6 | 121 | 60 | 19,628 | 38,024 | 16,244 | 132,002,137 |
| 30 | over: contractEventsBytes | 81,957,461 | 6 | 125 | 62 | 20,264 | 39,288 | 16,804 | 136,552,354 |
| 40 | over: contractEventsBytes | 113,082,077 | 6 | 165 | 82 | 26,624 | 51,928 | 22,404 | 182,059,954 |
| 50 | over: writeEntries, contractEventsBytes | 146,360,104 | 6 | 205 | 102 | 32,984 | 64,568 | 28,004 | 227,568,200 |

## Projection per limit

Least-squares line over the simulated points: value = fixed + per-item × n.

| Limit | Per item | Fixed | Largest n under the limit |
|---|---:|---:|---:|
| contract events size (16,384 bytes) | 560 | 4 | 29 |
| write entries (200) | 4 | 5 | 48 |
| disk read entries (200) | 2 | 2 | 99 |
| transaction size (132,096 bytes) | 1,264 | 1,368 | 103 |
| CPU instructions (400,000,000) | 2,934,091 | -4,513,333 | 137 |
| write bytes (132,096) | 636 | 1,184 | 205 |

## Contract events per item

At n = 50:

| Event | Count | Bytes | Bytes per item |
|---|---:|---:|---:|
| `transfer` | 100 | 21,600 | 432.0 |
| `opened` | 50 | 6,400 | 128.0 |

**Without the contract's own `opened` event:** the event limit is reached first. The `opened` event costs 128 bytes per item; without it events would allow n = 37, and the batch would then stop at n = 37 (contract events size (16,384 bytes)). Computed from the projection above; the contract was not changed.

## Method

- Every recipient is a fresh key that signs only `USDC_SAC.trust(recipient)` with the network locked; the officer signs the contract's `attestation_payload`.
- Simulation is two-step (`record_allow_nonroot` for the admin entry, then `enforce` with the recipients' signed entries). The envelope is signed by a separate sender account and measured as XDR.
- Event bytes are the XDR size of every contract event plus the return value, which is what stellar-core counts against the 16,384-byte limit. Disk-read entries are the classic entries (accounts, trustlines) in the footprint.
- Limits are the testnet per-transaction settings read on 18 December 2026: 200 write entries, 200 disk-read entries, 132,096 write bytes, 132,096 transaction bytes, 400,000,000 instructions, 16,384 bytes of contract events.
