# Farfield

Aid registration where the signal doesn't reach.

Two Stellar aid pilots in Haiti had to bring satellite internet into the field ([UNDP, 19 February 2026][haiti], [Mercy Corps Ventures and Fonkoze, 19 May 2026][fonkoze]).
Today, a recipient following the [Stellar Disbursement Platform's SMS registration flow][sdp] needs a signal, a [wallet app][wallet] and an SMS code.

Put your phone in airplane mode and turn Wi-Fi back on. The field officer's device serves one page over local Wi-Fi.
Your phone creates a key and signs only “accept USDC” without going online.
When the organisation reconnects, **one transaction** opens your Stellar account, creates its USDC trustline and deposits the aid.
When you have internet, you can move the balance to another wallet or try cash-out through a test anchor.

![One phone in airplane mode, one transaction on the ledger](docs/img/cover.png)

**Try it**
- Headless demo · `npm install && npm run demo`
- With your phone · `npm run kiosk`
- Hosted site · `<hosted URL — to be added>`

[Recorded testnet run](docs/EVIDENCE.md) · [1 Offline token][open] · [2 One-transaction opening](https://stellar.expert/explorer/testnet/tx/8ec51969065aa19139f48d0bdbdf03c0d88be1d0aa65a1dd23673f7e9a9a4b21) · [3 Next tranche][next] · [4 Batch][eight] · [5 Cash out][cash] or [Move][move] · [6 Rejections][replay]

**New in 2026** · [Protocol 26][protocol] introduced [CAP-73][cap]. A contract can fund a new account, request its trustline and pay it in the same transaction.

**Testnet only** · Circle TEST USDC and the SDF test anchor. No mainnet deployment, real funds, live aid programme or MoneyGram integration. [What is simulated](#mocked)

## How it works

A trustline is the account owner's permission to hold a particular asset. A claim is the programme's record of who should receive a series of payments, called tranches.

```text
Offline   Recipient signs permission to accept USDC  → registration QR or local Wi-Fi
          Officer signs the claim and address        → attested registration
Online    Manager authorises the amount              → open_and_pay
                                                       ├─ fund the account with XLM
                                                       ├─ create the USDC trustline
                                                       └─ credit USDC
```

Those three signatures cover different decisions. The demo uses a separate sender to sign the transaction envelope and pay the network fee.
If any item fails, the whole transaction rolls back. For a later payment the manager calls `pay_tranche` with the next number. The recipient can stay offline.

## Try it yourself

For local runs, use Node.js 24 (22.12 or newer) and npm from the repository root. In Windows PowerShell, if `npm` is blocked by the script execution policy, type `npm.cmd` instead (`npm.cmd install`, `npm.cmd run demo`). Run `npm install` once. The demo includes the compiled contract and creates its own test keys.
Setup and submission need internet access. The phone can register on a local network with no internet route.

### 1. Headless demo

Run `npm run demo`. On first use the script funds test accounts, buys test USDC on the Stellar exchange, deploys the contract and registers an officer.
It prints transaction links, checks effects through Horizon and ends with a summary. Expect eight rows for the six numbered flows, including both exits and a separate comparison.
The failed transactions in flow 6 are expected. If the anchor is unreachable, the script marks cash-out `SKIPPED` and continues.

### 2. Your phone and a laptop

1. While online, run `npm run kiosk` on the laptop. Keep the process running. The first launch saves a ledger reference for later offline starts. The terminal prints the panel address and a QR for each local network address.
2. On the laptop open [Organisation panel](http://localhost:8080/org) and choose **Start a demo organisation**. Wait for **Organisation ready.** The panel creates its own test keys and contract.
3. Put the phone in airplane mode, enable Wi-Fi and join the laptop's local network. Scan the terminal QR for that network or type the corresponding address. The phone should show **Offline page · no internet requests**.
4. Tap **Create my aid key**. Save the private backup card, check **I saved my backup** and tap **Continue**. Keep the card and its 12 words private.
5. The phone sends the registration token to the laptop. If delivery fails, use **Scan QR** in **Field officer** to read the registration QR. Compare the four digits on both screens. Inspect **What the recipient signed**.
6. Enter an unused **Beneficiary number** such as `HH-0042` and choose **Attest**. The phone can now be switched off.
7. With the laptop online, open **Programme manager**, select the row, enter an amount such as 4.5 USDC and choose **Send selected**. Open the transaction under **Results**. Look for the account, trustline and credit together.
8. Under **Paid**, enter a second amount and choose **Pay next tranche**. The payment count increases without another scan.

To inspect the offline step, check the phone page's response headers and network requests in browser developer tools. The local network response sets `connect-src 'self'`. The registration POST goes back to the kiosk.

### 3. One computer, two tabs

Run `npm run kiosk`. Open the [panel](http://localhost:8080/org) and the [recipient page](http://localhost:8080/) in the same browser. Use the printed port if you changed the default.
Start the organisation, create a fresh aid key in the recipient tab and save the card. This page uses Horizon and shows that the account is still unopened.
Choose **Send to the organisation panel in this browser**. Check the matching code and follow steps 6–7 above. Choose **Refresh** in the recipient tab to see the balance.

### 4. Hosted site

When the hosted link above is available, open **Organisation panel** and **Recipient page** in two tabs on that site.
Choose **Start a demo organisation** and follow the two-tab steps. You will see the setup transactions, the incoming registration and the payment in your browser.
The static site uses the browser for registration handoff. It also accepts a pasted token or scanned registration QR in the panel.

## Evidence

The [18 December 2026 run](docs/EVIDENCE.md) recorded eight passing results in 163 seconds. Flow 1 checks the signature locally. Its link points to the transaction that used that token in flow 2.

| Flow | What the run checked | Testnet transaction |
|---|---|---|
| 1 · Offline signature and QR token | Zero network calls during signing, identical rebuilt XDR | [Token used][open] |
| 2 · Single-transaction opening | 1.6 XLM, USDC trustline and 4.5 USDC in the account's first transaction | [Open and pay][open] |
| 3 · Next tranche | 1.75 USDC more, balance 6.25 USDC | [Tranche 2][next] |
| 4 · Batch opening | Eight accounts received 0.5 USDC each | [Batch][eight] |
| + · Same address | Plain payment failed, opening credited 1 USDC | [Failed][plain] · [Paid][compare] |
| 5a · Cash out | Recipient paid 5 USDC, test anchor reported `completed` | [Anchor payment][cash] |
| 5b · Move | Recipient sent 0.5 USDC to another wallet | [Wallet payment][move] |
| 6 · Rejections | Repeated tranche and eleven other attempts failed on the ledger | [Replay][replay] · [All twelve](docs/EVIDENCE.md#rejections-flow-6) |

## Today vs Farfield

The comparison uses the [SMS invitation route][sdp] for a new wallet. The platform also supports [existing wallet addresses][existing] with the required account and trustline.

| Recipient step | Today | Farfield |
|---|---|---|
| Join | Receive an invitation by SMS | Open the officer's local page |
| Set up a wallet | Download the wallet and create an account | Create a key and save the private backup |
| Verify | Enter an SMS code and verification details | Show the registration QR and compare the code with the officer |
| Receive aid | Wait for registration to finish and payment to arrive | The account opens with aid when the manager submits |
| Receive the next payment | No further registration | No further registration |
| Use the balance | Connect through the wallet | Connect to the online recipient page |

To repeat the ledger comparison, pick an **unpaid** attested registration under **Compare with today’s path** before sending it.
Choose **Send a plain USDC payment**. The [classic payment][plain] failed with `op_no_destination` because the account did not exist.
Choose **Open and pay in one transaction**. For that same address, Horizon recorded `account_created`, `trustline_created` and `account_credited` [together][compare].

## What the recipient signs

The phone authorises `USDC_SAC.trust(recipient)` with no subcalls. The `FF1.` token carries a version, network tag, asset contract ID, recipient public key, nonce, expiration ledger and signature.
It contains no amount, sender, organisation contract or spending permission. The [token format](docs/TOKEN-FORMAT.md) includes a reproducible example.

## Security model

The officer signs the link between a claim and an address. The manager authorises payment. The contract allows one current address per claim, checks opening limits and enforces consecutive tranches.
The organisation checks eligibility and supplies the field device. The recipient can compare the address code and later check the account directly through Horizon.
See [the security model](docs/SECURITY-MODEL.md) for the exact checks, including how `unbind` affects earlier signatures.

## Batch and fees

[29 accounts opened together][large] on testnet. The first limit was the 16,384-byte budget for contract events and the return value.
Each opening added 560 bytes. With a 4-byte return value, 29 needed 16,244 bytes and [30 failed][over] at 16,804.
The panel splits larger selections into groups of at most 29. See the [batch measurements](docs/measurements/batch.md).

| Action | Fee charged in stroops |
|---|---:|
| Single opening | 1,708,664 |
| Next tranche | 19,323 |
| Eight openings, per account | 1,687,902 |
| 29 openings, per account | 1,686,388 |
| 29 openings, total | 48,905,274 |
| Move or anchor payment, each | 100 |

These are [observed fees](docs/EVIDENCE.md#fees-in-this-run). The report rounds per-account fees down to whole stroops. One XLM equals 10,000,000 stroops.
Separately, the contract transfers 1.6 XLM to each new account. The account and trustline reserve 1.5 XLM, leaving 0.1 XLM for the recipient's own fees.

## After the first payment

Open the online recipient page over HTTPS or on [localhost](http://localhost:8080/). On a different device or site, choose **I already have a backup card**.
Select the card image, scan its private QR or enter the 12 words. Check the address code and choose **Open my account**.

- **Refresh** reads the balance and recent payments from Horizon.
- **Move** sends USDC to an open Stellar account that can receive it. Review the destination, amount and optional memo before signing.
- **Cash out** signs in to the SDF test anchor with SEP-10 and starts a SEP-24 withdrawal. Complete the anchor's form with test data and confirm the payment. In flow 5a the anchor reported `completed` 11 seconds after payment.

## Why Stellar

Aid already moves over Stellar. [UNDP and SDF, 6 July 2026][cost] estimated distribution costs in Aleppo at about 10% through traditional channels and 2% with Stellar and Digibank.
[GiveDirectly, 14 October 2026][speed] reported a median delivery time of two minutes for payment batches in Venezuela, with a local bank transfer as the final step.
These figures describe those programmes. Farfield's own fees are measured above.

On 18 December 2026 we reviewed three mainnet distributions identified through `sdp-` memos and shared submission accounts.
In samples of 100, 90 and 60 recipient accounts, the path took **2–3 transactions** per recipient. One opened the account and set up the trustline, another paid the aid, and some included a small test payment in between.
For one distribution, the same funding address opened 1,039 accounts from December 2025 through June 2026. Of those, 538 received a payment from an identified distribution account. **48%** received none from those sources.

## Integrate

A wallet can generate an [FF1 registration token](docs/TOKEN-FORMAT.md) with its own recipient key and display it as a QR.
The officer can scan or paste it into the panel. The wallet needs the network passphrase, USDC asset contract and a recent ledger reference. The organisation supplies the claim and payment amount separately.

## Architecture

| Directory | Responsibility |
|---|---|
| [contracts/disburser](contracts/disburser) | Rust contract, tests and compiled Wasm |
| [src/core](src/core) | Signing, token codec, transaction construction and anchor client |
| [src/recipient](src/recipient) | Registration, backup, recovery and payments |
| [src/org](src/org) | Field officer and programme manager views |
| [server](server) | Local page server and registration inbox |
| [scripts](scripts) | Setup, demo, measurements and page builds |
| [test](test) | TypeScript tests and key derivation fixtures |
| [docs](docs) | Evidence, measurements and specifications |

## Tests

| Working directory | Command | Coverage |
|---|---|---|
| Repository root after installation | `npm test` | 242 Vitest cases across 25 files |
| [contracts/disburser](contracts/disburser) | `cargo test` | 30 Rust contract tests |
| [contracts/disburser](contracts/disburser) | `stellar contract build --optimize=false` | Rebuild the contract with the Stellar CLI |

Compare the rebuilt Wasm's SHA-256 with the [checksum file](contracts/disburser/artifacts/disburser.wasm.sha256) for the [bundled contract](contracts/disburser/artifacts/disburser.wasm).
The demo checks the bundled file against that checksum before deploying a new contract.

## Mocked

| Part | What the demo uses |
|---|---|
| Ledger | Real Stellar testnet transactions. No mainnet deployment or real money. |
| Asset | Circle's TEST USDC from the testnet exchange. [Issuer and asset contract](src/core/network.ts). |
| Cash out | SDF's `testanchor.stellar.org`. No MoneyGram connection, bank transfer or cash delivery. |
| Interactive form | The browser opens the test form. The headless demo submits invented identity and bank details through the reference service. |
| Offline signing | The headless script blocks network calls during signing. The phone uses the officer's local Wi-Fi. |
| Organisation keys | The panel stores demo keys in the browser. The command-line demo keeps its own keys in local state excluded from Git. |
| People and setting | Names, beneficiary numbers and the field scenario are fictional. No aid organisation operates this demo. Any field scene in a demo video is a re-enactment. |

## Built during the hackathon

The repository opened on 18 December 2026. The submission deadline is 29 December 2026. No code predates the hackathon.
The following parts were moved from prototype code written during the hackathon period. The prototype filenames identify the original experiments outside this repository.

| Prototype source | Repository file | Logic carried over |
|---|---|---|
| Rust contract `lib.rs` in the prototype's `sozlesme` crate | [lib.rs](contracts/disburser/src/lib.rs) | Fund with XLM, call `trust`, transfer USDC |
| `cevrimdisi_imza.mjs` | [trust-auth.ts](src/core/trust-auth.ts) | Offline V2 authorisation |
| `cevrimdisi_imza.mjs` | [offline.ts](scripts/lib/offline.ts) | Block network calls while signing |
| `cevrimici_odeme.mjs` | [disburser.ts](src/core/disburser.ts) | Simulate with `record_allow_nonroot`, then `enforce` |
| `cevrimici_odeme.mjs` | [force.ts](scripts/lib/force.ts) | Submit rejection cases to testnet |
| `sep_cekim.mjs` | [anchor.ts](src/core/anchor.ts) | SEP-10 login and SEP-24 withdrawal request |
| `etkilesimli.mjs` | [anchor-interactive.ts](scripts/lib/anchor-interactive.ts) | Simulate the test anchor form |
| `cekim_ode.mjs` | [anchor.ts](src/core/anchor.ts) and [demo.ts](scripts/demo.ts) | Pay with the required memo and poll the anchor |

## License

[MIT](LICENSE)

[haiti]: https://innovation.eurasia.undp.org/digital-payments-that-work-under-real-constraints/
[fonkoze]: https://www.prosperglobalventures.com/blog/digital-cash-in-fragile-contexts-cash-transfers-in-stablecoins-for-vulnerable-women-in-rural-haiti
[sdp]: https://developers.stellar.org/docs/platforms/stellar-disbursement-platform/admin-guide/overview
[wallet]: https://developers.stellar.org/docs/platforms/stellar-disbursement-platform/admin-guide/making-your-wallet-sdp-ready
[existing]: https://developers.stellar.org/docs/platforms/stellar-disbursement-platform/admin-guide/troubleshooting
[protocol]: https://stellar.org/protocol-upgrades
[cap]: https://github.com/stellar/stellar-protocol/blob/master/core/cap-0073.md
[cost]: https://stellar.org/press/undp-and-stellar-development-foundation-extend-partnership-to-scale-proven-digital-payment-solutions
[speed]: https://www.givedirectly.org/venezuela-earthquakes-blog
[open]: https://stellar.expert/explorer/testnet/tx/8ec51969065aa19139f48d0bdbdf03c0d88be1d0aa65a1dd23673f7e9a9a4b21
[next]: https://stellar.expert/explorer/testnet/tx/5242792464e9705ca9c901a18759a97e77fce10ef251ac11eb3090fa9e403fa4
[eight]: https://stellar.expert/explorer/testnet/tx/7ff506e0165debd24ea91b679f021b6bbadda2e56bb2d70805445ee5954331eb
[plain]: https://stellar.expert/explorer/testnet/tx/0b7ef295e40fb7057b74d4a4994a21bc89a93b1aa0ccae49573b0c8dae7ce5a5
[compare]: https://stellar.expert/explorer/testnet/tx/e229fa6ce5e920885e0369ee926d8717ef2c82a3041c3051e6df819f39007458
[cash]: https://stellar.expert/explorer/testnet/tx/0a73d2e7768c615808748e1fad9d9b0af833fb6db658afc48edfdc8717a999ce
[move]: https://stellar.expert/explorer/testnet/tx/1c2039a641bdac9889419279448757a44a5cf9f0eeb483ea99c0116f55573598
[replay]: https://stellar.expert/explorer/testnet/tx/d67d34d0de3f37fd6faf7c12b96167526450b5741d89c009a908fc122882c279
[large]: https://stellar.expert/explorer/testnet/tx/d7761f11b1c9a702d77f7211df6fbdbd55e0c7fa387f8c91970a076cd8789730
[over]: https://stellar.expert/explorer/testnet/tx/443d60440664e7bb0b8be798b341048df5f6b573298584adb95f18124a620be2
