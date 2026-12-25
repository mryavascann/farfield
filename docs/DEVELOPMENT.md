# Code, build and tests

The [README](../README.md) says what Farfield does. This page is for whoever reads, builds or tests the code.

## Directories

| Directory | Responsibility |
|---|---|
| [contracts/disburser](../contracts/disburser) | Rust contract, tests and compiled Wasm |
| [src/core](../src/core) | Signing, token codec, transaction construction and anchor client |
| [src/recipient](../src/recipient) | Registration, backup, recovery and payments |
| [src/org](../src/org) | The app: register, approve, pay |
| [server](../server) | Local page server and registration inbox |
| [scripts](../scripts) | Setup, demo, measurements and page builds |
| [test](../test) | TypeScript tests and key derivation fixtures |
| [docs](.) | Evidence, measurements and specifications |

## Stellar features

| Stellar feature | Step | Code |
|---|---|---|
| Soroban V2 authorisation | Sign the trust call offline and reconstruct it from the QR | [trust-auth.ts](../src/core/trust-auth.ts) |
| CAP-73 and Stellar Asset Contract `trust` | Fund the account, create the trustline and transfer USDC atomically | [lib.rs](../contracts/disburser/src/lib.rs) |
| Classic account and USDC trustline | Receive later payments at the same address, the account setup required by the [SDP existing-wallet route][existing] | [effects.ts](../src/core/effects.ts) |
| SEP-10 and SEP-24 | Sign in to the test anchor and request a withdrawal | [anchor.ts](../src/core/anchor.ts) |

## Flows

Use Node.js 22.12 or newer and run `npm install` once from the repository root. In Windows PowerShell, use `npm.cmd` if the script execution policy blocks `npm`. The compiled contract is included.

Run `npm run demo`. It takes about four minutes. On first use the script funds test accounts, buys test USDC on the Stellar exchange, deploys the contract and registers an officer.
It prints transaction links, checks effects through Horizon and ends with a summary. Expect nine rows: the six numbered flows, including both exits, and two comparisons.
The failed transactions in flow 6 are expected. If the anchor is unreachable, the script marks cash-out `SKIPPED` and continues. When testnet is down or too expensive, `npm run evidence:verify` checks the published run without a network, and the site shows [a recorded run](https://www.farfield.cash/recorded.html).

Flow 1 checks the signature locally. Its link opens the transaction that used the token in flow 2. The [recorded run](EVIDENCE.md) has the timings, checks, fees and outcomes.

| Flow | What the demo checks | Code | Testnet evidence |
|---|---|---|---|
| 1 · Offline signature and QR | Zero network calls during signing and identical rebuilt XDR | [trust-auth.ts](../src/core/trust-auth.ts) · [token.ts](../src/core/token.ts) | [Token used][tx-opening] |
| 2 · Single opening | 1.6 XLM, USDC trustline and 4.5 USDC in the account's first transaction | [open_and_pay](../contracts/disburser/src/lib.rs) | [Open and pay][tx-opening] |
| 3 · Next tranche | 1.75 USDC more, balance 6.25 USDC | [pay_tranche](../contracts/disburser/src/lib.rs) | [Tranche 2][tx-nextTranche] |
| 4 · Batch opening | Eight accounts receive 0.5 USDC each | [batchOpening](../scripts/demo.ts) | [Batch][tx-batch8] |
| + · Same address | Plain payment fails, opening credits 1 USDC | [todaysPath](../scripts/demo.ts) | [Failed][tx-todayFailed] · [Paid][tx-todayOpened] |
| +2 · Signed in advance | A classic transaction works unchanged. A new amount or a used sequence number is refused at submission, off the ledger | [presigned.ts](../scripts/lib/presigned.ts) | [Unchanged][tx-classicPresigned] · [Refusal codes](EVIDENCE.md#flows) |
| 5a · Cash out | Recipient pays 5 USDC and checks the test anchor for `completed` | [anchor.ts](../src/core/anchor.ts) | [Cash-out result][tx-cashOut] |
| 5b · Move | 0.5 USDC and 0.01 XLM together, then 0.5 USDC alone | [move.ts](../src/recipient/move.ts) | [With XLM][tx-moveWithFeeShare] · [USDC only][tx-moveWithoutFeeShare] |
| 6 · Rejections | Repeated tranche and eleven other attempts fail on the ledger | [force.ts](../scripts/lib/force.ts) | [Replay][tx-rejection.a] · [All twelve](EVIDENCE.md#rejections-flow-6) |

`npm run demo -- --write-evidence` publishes the report and [transaction index](evidence.json), including the separate [batch measurement](measurements/batch.json), then updates the link blocks of the documents. `npm run evidence:sync` refreshes just the links from the index. A `null` fee means the source did not report the exact transaction total.

## The contract from source

The Wasm file that the app and the demo deploy is [in this repository](../contracts/disburser/artifacts). To build it yourself, use Stellar CLI 28.0.0, Rust 1.100.1 and the target `wasm32v1-none`:

```sh
cd contracts/disburser
stellar contract build --optimize=false
sha256sum target/wasm32v1-none/release/disburser.wasm
```

On 25 December 2026 this gave the bundled file byte for byte, on Windows 11:

`6ebece87626dc8eaa7b09942dcbc60fce36f639ada6fde85065c1b45fe748618`

## Batch and fees

[29 accounts opened together][tx-batch29] on testnet on 18 December 2026, and [30 failed][tx-batch30]. A later payment such as the [next tranche][tx-nextTranche] stores no new account and costs a fraction of an opening. The panel splits larger selections into groups of at most 29. The [batch measurements](measurements/batch.md) show which network limit comes first.

See [fees in the recorded run](EVIDENCE.md#fees-in-this-run) for the exact charges in stroops and XLM. Per-account fees round down to whole stroops. One XLM equals 10,000,000 stroops.

## What is simulated

| Part | What the demo uses |
|---|---|
| Ledger | Real Stellar testnet transactions. No mainnet deployment or real money. |
| XLM for fees | Free test XLM from friendbot, 10,000 per account. [When testnet is expensive](TRYING.md#when-testnet-is-expensive), setup merges up to five friendbot accounts into the account that pays. |
| Asset | Circle's TEST USDC from the testnet exchange. [Issuer and asset contract](../src/core/network.ts). |
| Cash out | SDF's `testanchor.stellar.org`. No MoneyGram connection, bank transfer or cash delivery. |
| Interactive form | The browser opens the test form. The headless demo submits invented identity and bank details through the reference service. |
| Practice phone, and two tabs | The practice phone is the real recipient page in a frame. It passes the registration to the app within one browser, as a second tab does. Use the [hosted phone walkthrough](TRYING.md#with-your-phone-and-the-hosted-site) to reopen the recipient page with no signal, or the [field kiosk](TRYING.md#field-setup-no-internet-at-all) to keep the phone offline throughout registration. |
| Offline signing | The headless script blocks network calls during signing. The phone uses the officer's local Wi-Fi. |
| Organisation keys | The panel stores demo keys in the browser. The command-line demo keeps its own keys in local state excluded from Git. |
| People and setting | Names, programme numbers and the field scenario are fictional. Any field scene in a demo video is a re-enactment. |
| Site images | The photographs on the demo site's landing page and in the README's cover are AI-generated illustrations. They show no real person, place or organisation. |

## Tests

On every push and pull request, GitHub Actions checks TypeScript, runs Vitest and the Python measurement tests, opens the built pages in a real browser, builds the site, tests the Rust contract and verifies the bundled Wasm checksum.

Property tests cover the token format, amounts, claim IDs, batches and, with random contract calls, tranche order, totals and quotas.

| Working directory | Command | Coverage |
|---|---|---|
| Repository root after `npm ci` | `npm test -- --pool=threads` | TypeScript tests |
| Repository root | `npm run test:browser` | The app from **Start** to a paid person against a canned ledger, in installed Chrome or Edge with the network limited to this computer |
| Repository root | `npm run evidence:verify` | Ledger records of the published evidence, without a network |
| [contracts/disburser](../contracts/disburser) | `cargo test` | Rust contract tests |

The demo checks the bundled Wasm checksum before deploying a new contract.

[existing]: https://developers.stellar.org/docs/platforms/stellar-disbursement-platform/admin-guide/troubleshooting

<!-- tx-links:start -->

[tx-opening]: https://stellar.expert/explorer/testnet/tx/95c41975ece6a5049d7aca47eed8b294d3a3669e61a7f5bf1644e1a4f1b9c190
[tx-nextTranche]: https://stellar.expert/explorer/testnet/tx/4af5771915771fa9b6618f91ed8408205d6ed3c2e5a67f0a38f50f4e3eef1b6e
[tx-batch8]: https://stellar.expert/explorer/testnet/tx/cbfa9de2de820a73f789c69bad243ab4e5e9f659e016f11a7595fb22079d8055
[tx-todayFailed]: https://stellar.expert/explorer/testnet/tx/27a6f45f83324cc98c56e007944510cfec8fa8e80cf9c2773a50d5bca3569b80
[tx-todayOpened]: https://stellar.expert/explorer/testnet/tx/f0eabc147c16bf58d1c0952f7c0e1399eb179d3c4f16a09bd66fc9b78b523dab
[tx-classicPresigned]: https://stellar.expert/explorer/testnet/tx/a2eb74d23e2e258c3a0ab18acd07e554d7a1a825b661ee20a257e297f21bed51
[tx-cashOut]: https://stellar.expert/explorer/testnet/tx/a95e8f22ff55a782ddaf581c02e2857540d6c25b5ba0cdf76796224274c090a0
[tx-moveWithFeeShare]: https://stellar.expert/explorer/testnet/tx/99ff0fbfb6c47dbe4ba024bb93812a8487c4b67ca3625f7a05b10838253ba59d
[tx-moveWithoutFeeShare]: https://stellar.expert/explorer/testnet/tx/1ab7b319177948390312ede31123609f3c4ec757d28b4d500c107ac61d653a79
[tx-rejection.a]: https://stellar.expert/explorer/testnet/tx/e19793e1771d37c812673718d3033a87abb9446ea32f01e7c8152e641290fe98
[tx-batch29]: https://stellar.expert/explorer/testnet/tx/d7761f11b1c9a702d77f7211df6fbdbd55e0c7fa387f8c91970a076cd8789730
[tx-batch30]: https://stellar.expert/explorer/testnet/tx/443d60440664e7bb0b8be798b341048df5f6b573298584adb95f18124a620be2

<!-- tx-links:end -->
