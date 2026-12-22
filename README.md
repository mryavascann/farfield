# Farfield

Aid registration where the signal doesn't reach.

[UNDP reported][haiti] in February 2026 that during a digital payments pilot in Cap-Haïtien, Haiti, the cellular network went down completely, and a Starlink Mini carried as a contingency became the only source of connectivity. In May 2026, Mercy Corps Ventures (now Prosper Global Ventures) [announced a pilot][fonkoze] in Northwest Haiti that planned to equip two municipalities with satellite connections, because mobile data there is unreliable and costly.
Today, a recipient following the [Stellar Disbursement Platform's SMS registration flow][sdp] needs a signal, a [wallet app][wallet] and an SMS code.

Put your phone in airplane mode and turn Wi-Fi back on. The field officer's device serves one page over local Wi-Fi.
Your phone creates a key and signs only “accept USDC” without going online.
When the organisation reconnects, **one transaction** opens your Stellar account, creates its USDC trustline and deposits the aid.
When you have internet, you can move the balance to another wallet or try cash-out through a test anchor.

![One phone in airplane mode, one transaction on the ledger](docs/img/cover.png)

**Testnet demo** · [Try Farfield](https://www.farfield.cash) · [Two-tab walkthrough](#1-hosted-site) · [`npm run demo`](#2-headless-demo) · [`npm run kiosk`](#3-your-phone-and-a-laptop) · [What is simulated](#mocked) · [Roadmap](#roadmap)

[Recorded run](docs/EVIDENCE.md) · [Offline token][tx-opening] · [One-transaction opening][tx-opening] · [Next tranche][tx-nextTranche] · [Batch][tx-batch8] · [Cash out][tx-cashOut] · [Move][tx-moveWithFeeShare] · [Rejections][tx-rejection.a]

## Who pays

The organisation paid network fees of **≈0.17 XLM per new recipient** in the [29-account batch][tx-batch29] and **≈0.002 XLM** for the [next tranche][tx-nextTranche], while the contract separately transferred **1.6 XLM** to each new account (1.5 XLM locked for the account and trustline, 0.1 XLM available for the recipient's own fees).

## How it works

A trustline is the account owner's permission to hold a particular asset. A claim is the programme's record of who should receive a series of payments, called tranches.

| Who signs | Device in the field demo | Internet | Decision |
|---|---|---|---|
| Recipient | Their own phone | Offline | Signs only `USDC_SAC.trust(recipient)` to accept USDC |
| Field officer | Their own device, in the officer panel | Offline | Confirms the link between the programme claim and the recipient's address |
| Programme manager | The organisation's laptop, in the manager panel | Online | Approves the amount and initiates the payment with **Send selected** |

The demo uses a separate sender account to sign the transaction envelope and pay the network fee. In one transaction, `open_and_pay` funds the account with XLM, creates the USDC trustline and credits the aid.
If any item fails, the whole transaction rolls back. For a later payment the manager calls `pay_tranche` with the next number. The recipient can stay offline.

## Try it yourself

### 1. With your phone and this site

1. **Phone.** Open the [recipient page](https://www.farfield.cash/recipient.html) while online and wait for **Ready offline on this phone**. The first visit needs internet. Turn on airplane mode, switch off Wi-Fi if it stays on, then close the tab and reopen the same address. Choose **Create my key**, save the private backup card, tick **I saved my backup** and choose **Continue**.
2. **Laptop.** With the phone still in airplane mode, leave the registration QR on screen. In the [HTTPS organisation panel](https://www.farfield.cash/org.html), choose **Start a demo organisation** and wait for **Organisation ready.** Use **Scan QR** in **Field officer** to scan the registration QR with the laptop camera. Keep the backup card private.

Follow [steps 6–7 of the field walkthrough](#2-field-setup-no-internet-at-all) to attest and pay. Once the phone is online, choose **Refresh** on the recipient page to see the balance.

<a name="3-your-phone-and-a-laptop"></a>

### 2. Field setup, no internet at all

The phone stays off the internet from its first visit. The field officer’s laptop serves the page over local Wi-Fi. This path was tried on a real Android phone in Chrome.

For local runs, use Node.js 22.12 or newer and run `npm install` once from the repository root. In Windows PowerShell, use `npm.cmd` if the script execution policy blocks `npm`. The compiled contract is included.

1. While online, run `npm run kiosk` on the laptop. Keep the process running. The first launch saves a ledger reference for later offline starts. The terminal prints the panel address and a QR for each local network address.
2. On the laptop open [Organisation panel](http://localhost:8080/org) and choose **Start a demo organisation**. Wait for **Organisation ready.** The panel creates its own test keys and contract.
3. Disconnect the internet but keep the laptop's local Wi-Fi running. Put the phone in airplane mode, enable Wi-Fi and join that network. Scan the terminal QR for the network or type the corresponding address. The phone should show **Offline page · no internet requests**.
4. Tap **Create my key**. Save the private backup card, check **I saved my backup** and tap **Continue**. Keep the card, its 12 words and its secret key private.

   <img src="docs/img/recipient-backup.png" alt="Backup card with a QR code, 12 recovery words, the address code and the secret key" width="300">

   *The backup card. Throwaway test key, used for this screenshot only.*
5. The phone sends the registration token to the laptop. If delivery fails, use **Scan QR** in **Field officer** to read the registration QR. Compare the four digits on both screens. Inspect **What the recipient signed**.

   <img src="docs/img/recipient-registration.png" alt="Phone registration screen with the registration QR and the four-digit code" width="300">

   *The phone's registration screen: QR, four-digit code and delivery to the kiosk.*

   ![Field officer view with an incoming registration and the signature inspector](docs/img/officer-inbox.png)

   *The officer's inbox: the same code, the address and what the recipient signed.*
6. Enter an unused **Programme number** such as `HH-0042` and choose **Attest**. The phone can now be switched off.
7. With the laptop online, open **Programme manager**, select the row, enter an amount such as 4.5 USDC and choose **Send selected**. Open the transaction under **Results**. Look for the account, trustline and credit together.

   ![Programme manager view with contract counters, the ready-to-pay table and the opening result](docs/img/manager-payout.png)

   *The manager's view after an opening: counters, the next registrations ready to pay and the result line.*
8. Under **Paid**, enter a second amount and choose **Pay next tranche**. The payment count increases without another scan.

To inspect the offline step, check the phone page's response headers and network requests in browser developer tools. The local network response sets `connect-src 'self'`. The registration POST goes back to the kiosk.

<a name="1-hosted-site"></a>

### 3. Hosted site, two tabs (quickest, no phone needed)

1. In the [organisation panel](https://www.farfield.cash/org.html), choose **Start a demo organisation**. Wait for **Organisation ready.** Keep the panel open.
2. In another tab of the same browser, open the [recipient page](https://www.farfield.cash/recipient.html) and choose **Create my key**. Save the private backup card, tick **I saved my backup** and choose **Continue**.
3. On the unopened account screen, choose **Send to the organisation panel in this browser**. In **Field officer**, match the four digits, enter an unused **Programme number** such as `HH-0042` and choose **Attest**.
4. In **Programme manager**, select the registration, enter `4.5` USDC and choose **Send selected**. Open the transaction under **Results**. In the recipient tab, choose **Refresh** to see the balance.

<a name="2-headless-demo"></a>

### 4. Headless demo

Run `npm run demo`. On first use the script funds test accounts, buys test USDC on the Stellar exchange, deploys the contract and registers an officer.
It prints transaction links, checks effects through Horizon and ends with a summary. Expect eight rows for the six numbered flows, including both exits and a separate comparison.
The failed transactions in flow 6 are expected. If the anchor is unreachable, the script marks cash-out `SKIPPED` and continues.

![Summary table printed at the end of npm run demo](docs/img/demo-terminal.png)

*The demo checks the offline signature locally and verifies payments and rejections on the ledger.*

### 5. One computer, two local tabs

Run `npm run kiosk`. Open the [panel](http://localhost:8080/org) and the [recipient page](http://localhost:8080/) in the same browser. If port 8080 is busy, start the kiosk with another port, for example `FARFIELD_KIOSK_PORT=8090 npm run kiosk` (PowerShell: `$env:FARFIELD_KIOSK_PORT=8090; npm.cmd run kiosk`), and use the port it prints.
Start the organisation, choose **Create my key** in the recipient tab and save the card. This page uses Horizon and shows that the account is still unopened.
Choose **Send to the organisation panel in this browser**. Check the matching code and follow [steps 6–7 of the field walkthrough](#2-field-setup-no-internet-at-all). Choose **Refresh** in the recipient tab to see the balance.

<details>
<summary>Six phone checks for the field demo</summary>

1. Open the hosted recipient page in Safari on an iPhone with a fresh browser profile. Create a test key and save its backup.
2. Reload before ticking **I saved my backup**. Confirm that the backup step resumes.
3. On a laptop, start the kiosk and organisation while online. Disconnect the internet but keep the local Wi-Fi running. Use the phone to register on the kiosk page and compare the code with the officer.
4. Attest while disconnected. Reconnect the laptop and send the first payment with the phone offline.
5. On a second device, open the HTTPS recipient page. Scan the kiosk backup card privately, compare the address and code, restore and check the balance.
6. Start restoring the other test card. Review the different address, cancel and check that the original account is still selected.

</details>

## Evidence

The [recorded testnet run](docs/EVIDENCE.md) lists timings, checks, fees and transaction outcomes. Flow 1 checks the signature locally. Its link opens the transaction that used the token in flow 2.

| Flow | What the demo checks | Code | Testnet evidence |
|---|---|---|---|
| 1 · Offline signature and QR | Zero network calls during signing and identical rebuilt XDR | [trust-auth.ts](src/core/trust-auth.ts) · [token.ts](src/core/token.ts) | [Token used][tx-opening] |
| 2 · Single opening | 1.6 XLM, USDC trustline and 4.5 USDC in the account's first transaction | [open_and_pay](contracts/disburser/src/lib.rs) | [Open and pay][tx-opening] |
| 3 · Next tranche | 1.75 USDC more, balance 6.25 USDC | [pay_tranche](contracts/disburser/src/lib.rs) | [Tranche 2][tx-nextTranche] |
| 4 · Batch opening | Eight accounts receive 0.5 USDC each | [batchOpening](scripts/demo.ts) | [Batch][tx-batch8] |
| + · Same address | Plain payment fails, opening credits 1 USDC | [todaysPath](scripts/demo.ts) | [Failed][tx-todayFailed] · [Paid][tx-todayOpened] |
| +2 · Signed in advance | A classic transaction works unchanged. A new amount or a used sequence number is refused at submission, off the ledger | [presigned.ts](scripts/lib/presigned.ts) | [Unchanged][tx-classicPresigned] · [Refusal codes](docs/EVIDENCE.md#flows) |
| 5a · Cash out | Recipient pays 5 USDC and checks the test anchor for `completed` | [anchor.ts](src/core/anchor.ts) | [Cash-out result][tx-cashOut] |
| 5b · Move | 0.5 USDC and 0.01 XLM together, then 0.5 USDC alone | [move.ts](src/recipient/move.ts) | [With XLM][tx-moveWithFeeShare] · [USDC only][tx-moveWithoutFeeShare] |
| 6 · Rejections | Repeated tranche and eleven other attempts fail on the ledger | [force.ts](scripts/lib/force.ts) | [Replay][tx-rejection.a] · [All twelve](docs/EVIDENCE.md#rejections-flow-6) |

`npm run demo -- --write-evidence` publishes the report and [transaction index](docs/evidence.json), including the separate [batch measurement](docs/measurements/batch.json), then updates both documentation link blocks. `npm run evidence:sync` refreshes just the links from the index. A `null` fee means the source did not report the exact transaction total.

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
Choose **Send a plain USDC payment**. The [classic payment][tx-todayFailed] failed with `op_no_destination` because the account did not exist.
Choose **Open and pay in one transaction**. For that same address, Horizon recorded `account_created`, `trustline_created` and `account_credited` [together][tx-todayOpened].

![Comparison: the plain payment failed with op_no_destination, the single transaction opened and paid the account](docs/img/compare.png)

*The comparison in the panel: the same new address, two outcomes.*

## What the recipient signs

The phone authorises `USDC_SAC.trust(recipient)` with no subcalls. The `FF1.` token carries a version, network tag, asset contract ID, recipient public key, nonce, expiration ledger and signature.
It contains no amount, sender, organisation contract or spending permission. The [token format](docs/TOKEN-FORMAT.md) includes a reproducible example.

## Security model

The officer signs the link between a claim and an address. The manager authorises payment. The contract allows one current address per claim, checks opening limits and enforces consecutive tranches. The panel refuses a second registration from the same address, while the contract binds per claim and does not compare addresses across claims.
The organisation checks eligibility and supplies the field device. The recipient can compare the address code and later check the account directly through Horizon.
See [the security model](docs/SECURITY-MODEL.md) for the exact checks, including how `unbind` affects earlier signatures.

## Batch and fees

[29 accounts opened together][tx-batch29] on testnet and [30 failed][tx-batch30]. The panel splits larger selections into groups of at most 29. The [batch measurements](docs/measurements/batch.md) show which network limit comes first.

See [fees in the recorded run](docs/EVIDENCE.md#fees-in-this-run) for the exact charges in stroops and XLM. Per-account fees round down to whole stroops. One XLM equals 10,000,000 stroops.
Separately, the contract transfers 1.6 XLM to each new account. The account and trustline reserve 1.5 XLM, leaving 0.1 XLM for the recipient's own fees.

## After the first payment

Open the online recipient page over HTTPS or on [localhost](http://localhost:8080/). On a different device or site, choose **I already have a backup card**.
Select the card image, scan its private QR or enter the 12 words. Check the full address and four-digit code before choosing **Confirm and restore aid key**, then **Open my account**. If a different key is already saved, review the replacement and keep its backup before you confirm.

<img src="docs/img/recipient-account.png" alt="Online recipient page with the USDC balance, Move and Cash out, and two received payments" width="300">

*The online face after two tranches: balance, actions and payment history.*

- **Refresh** reads the balance and recent payments from Horizon.
- **Move** sends USDC to an open Stellar account that can receive it. Choose **Review payment**, expand **Stellar address** and check the full destination, amount, memo and fee before choosing **Send**.
  If the destination has almost no spendable XLM, Move adds 0.01 XLM to the same transaction so the other wallet can pay its own fees. See the [exact thresholds](docs/SECURITY-MODEL.md#field-server-and-recipient-checks).
- The account is a standard Stellar account. Its secret key was imported into the Varial wallet (formerly Freighter) on testnet, and the imported account showed the same balance. The backup card shows that secret key next to the 12 words.
- **Cash out** signs in to the SDF test anchor with SEP-10 and starts a SEP-24 withdrawal. Complete the anchor's form with test data and confirm the payment. Flow 5a records the anchor status and elapsed time in the [run report](docs/EVIDENCE.md#flows).

The recipient page is available in English, Français, Kreyòl ayisyen, Español, Português, Українська, Русский, العربية, دری, پښتو, Türkçe, Kiswahili, Soomaali, አማርኛ, Hausa, বাংলা, မြန်မာ, and Filipino.

## Why Stellar

[Protocol 26][protocol] introduced [CAP-73][cap]. It lets a contract create the USDC trustline as part of the first payment, using the permission the recipient signed offline.

| Stellar feature | Step | Code |
|---|---|---|
| Soroban V2 authorisation | Sign the trust call offline and reconstruct it from the QR | [trust-auth.ts](src/core/trust-auth.ts) |
| CAP-73 and Stellar Asset Contract `trust` | Fund the account, create the trustline and transfer USDC atomically | [lib.rs](contracts/disburser/src/lib.rs) |
| Classic account and USDC trustline | Receive later payments at the same address, the account setup required by the [SDP existing-wallet route][existing] | [effects.ts](src/core/effects.ts) |
| SEP-10 and SEP-24 | Sign in to the test anchor and request a withdrawal | [anchor.ts](src/core/anchor.ts) |

### Why not without CAP-73?

Three other routes on Stellar can pay someone who was offline when they registered. We ran each of them on testnet. [Alternatives](docs/ALTERNATIVES.md) has the steps and transactions.

| Alternative | What the recipient signs or does | What breaks or costs |
|---|---|---|
| **One classic transaction** with `createAccount`, `changeTrust` and `payment` | Signs the whole transaction offline | [It works][tx-classicPresigned] if nothing changes. The signature fixes the amount, the source account and the sequence number. A changed amount was refused with `op_bad_auth`, and a second recipient's transaction with `tx_bad_seq` once the source account had moved on. Both were rejected at submission and are not recorded on the ledger. In practice each recipient needs a separate source account, or the submission order is fixed. In its favour, the organisation can [sponsor the reserves][sponsor], the fee was 300 stroops and the signature has no ledger expiry. |
| **Claimable balance** | Comes online later with an open account, a USDC trustline and a paid fee, then [claims][claimable] | The organisation can send without a signature. The aid stays outside the recipient's account until the claim. |
| **USDC to a contract (`C…`) address** before its contract exists | Nothing before the payment | [It works](docs/ALTERNATIVES.md#usdc-to-a-contract-address-before-its-contract-exists). The contract we later deployed there cashed out through the test anchor, and no XLM is locked for the recipient. The balance entry lives about 30 days unless extended, then it is [archived][archival] until a paid transaction restores it. A contract address cannot start a transaction, so another account pays for every spend. In our trial the deployer set the address. Tying it to the recipient's key takes an extra factory contract. |

With CAP-73 the recipient signs only the permission to hold USDC. The amount, sender and submission order stay open until the organisation reconnects, and the recipient gets a standard account that can pay its own fees.
When amounts and order are settled before the field visit, the classic transaction is the simpler choice. When recipients will use a wallet whose provider pays the fees, as in the [SDP's embedded wallets][embedded], a contract address fits better.

### Aid on Stellar today

| Programme | Reported results |
|---|---|
| [UNDP and SDF, Aleppo][cost] | Estimated distribution cost reduced from about 10% of funds to about 2%, for Cash for Work stipends paid digitally (press release, July 2026). |
| [GiveDirectly, Venezuela][speed] | $340 each to 3,765 people, in USDC on Stellar with a local bank transfer as the final step. Across 14 batches, payments arrived in a median of two minutes; the longest batch took 24 hours (October 2026). |
| [UNHCR, Ukraine][unhcr] | $4.6 million to 2,500 households through Stellar Aid Assist. |

Announced, with results not published yet: a [pilot in Northwest Haiti][fonkoze] by the Fonkoze Foundation, Paon Bleu, Mercy Corps Ventures and the Stellar Development Foundation, planned for April to June 2026, to send $80,000 in USDC to 200 rural women.

### Time between opening and payment

On 18 December 2026 we [measured three mainnet distributions](docs/measurements/mainnet-disbursements.md) identified through `sdp-` memos and shared submission accounts.
We sampled 100, 90 and 60 accounts. For the 96, 90 and 59 accounts with both events visible, one transaction opened the account and created the USDC trustline, and a second delivered the first payment from that source. When a small payment preceded a larger one, the sequence took three transactions.
In the first sample, **26 of 96 accounts (27%) waited more than a day** for the first payment from that source. The longest waits were about 18, 14 and 21 days respectively.

One funding address opened 1,039 accounts from December 2025 through June 2026. We checked five distribution accounts and a treasury that funded two of them. We found USDC payments to 538 accounts (536 from distribution B and 2 more from the treasury). For **501 accounts (48%)** we found no payment from those sources. Other senders could still have paid them.
The observed setups committed 1.5–2 XLM per account, including a 1.5 XLM sponsored reserve and, in one group, a 0.5 XLM starting balance. Farfield opens each new account with its first payment.

## Integrate

A wallet can generate an [FF1 registration token](docs/TOKEN-FORMAT.md) with its own recipient key and display it as a QR.
The officer can scan or paste it into the panel. The wallet needs the network passphrase, USDC asset contract and a recent ledger reference. The organisation supplies the claim and payment amount separately.

## Roadmap

- **Mainnet pilot.** With a programme partner and an independent security review, test registration and first payments in the field.
- **Local cash collection.** With an agreement and tested withdrawal flow through a local anchor or MoneyGram, recipients could collect cash near home.
- **Kreyòl.** Have local speakers review the registration and recovery screens so recipients can use them in their own language.
- **CSV and Kobo.** Map and validate programme numbers before import so officers can reuse existing lists without retyping them.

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

On every push and pull request, GitHub Actions checks TypeScript, runs Vitest and the Python measurement tests, builds the site, tests the Rust contract and verifies the bundled Wasm checksum.

Property tests cover these rules.

- FF1 tokens preserve the signed XDR byte for byte and reject a change to any one payload byte.
- Stroop amounts round-trip exactly, malformed amounts are rejected and distinct salt and reference pairs must produce distinct claim IDs.
- Move shares XLM only under the destination and reserve rules, and the panel keeps each item in order in batches of at most 29.
- Random contract calls check consecutive tranches, claim totals and the contract's USDC balance, plus daily officer quotas and the first-tranche cap.

| Working directory | Command | Coverage |
|---|---|---|
| Repository root after `npm ci` | `npm test -- --pool=threads` | TypeScript tests |
| Repository root | `npx tsc --noEmit` | Type checking |
| Repository root | `npm run build:site` | Static site build |
| Repository root | `python -m unittest discover -s scripts/measurements -p "test_*.py"` | Measurement tests |
| [contracts/disburser](contracts/disburser) | `cargo test` | Rust contract tests. Use `cargo test --offline` after dependencies are cached. |
| [contracts/disburser/artifacts](contracts/disburser/artifacts) | `sha256sum -c disburser.wasm.sha256` | Bundled Wasm checksum |
| [contracts/disburser](contracts/disburser) | `stellar contract build --optimize=false` | Optional local Wasm rebuild with the Stellar CLI |

Run the networked demo locally with `npm run demo`. The demo checks the bundled Wasm checksum before deploying a new contract.

## Mocked

| Part | What the demo uses |
|---|---|
| Ledger | Real Stellar testnet transactions. No mainnet deployment or real money. |
| Asset | Circle's TEST USDC from the testnet exchange. [Issuer and asset contract](src/core/network.ts). |
| Cash out | SDF's `testanchor.stellar.org`. No MoneyGram connection, bank transfer or cash delivery. |
| Interactive form | The browser opens the test form. The headless demo submits invented identity and bank details through the reference service. |
| Hosted two-tab demo | The two tabs pass the registration locally within one browser. Use the [hosted phone walkthrough](#1-with-your-phone-and-this-site) to reopen the recipient page in airplane mode, or the [field kiosk](#2-field-setup-no-internet-at-all) to keep the phone offline throughout registration. |
| Offline signing | The headless script blocks network calls during signing. The phone uses the officer's local Wi-Fi. |
| Organisation keys | The panel stores demo keys in the browser. The command-line demo keeps its own keys in local state excluded from Git. |
| People and setting | Names, programme numbers and the field scenario are fictional. This demo runs outside any live aid programme. No aid organisation operates it. Any field scene in a demo video is a re-enactment. |
| Site images | The photographs on the demo site's landing page are AI-generated illustrations, labelled on the page. They show no real person, place or organisation. |

## Built during the hackathon

The submission window opened on 14 December 2026 at 19:00 and closes on 29 December 2026 at 23:00 (both UTC+3).
We opened this repository and wrote our prototypes on 18 December 2026, within that window. No code predates the hackathon.
Logic from those prototypes went into [lib.rs](contracts/disburser/src/lib.rs), [trust-auth.ts](src/core/trust-auth.ts), [disburser.ts](src/core/disburser.ts), [anchor.ts](src/core/anchor.ts), [offline.ts](scripts/lib/offline.ts), [force.ts](scripts/lib/force.ts), [anchor-interactive.ts](scripts/lib/anchor-interactive.ts) and [demo.ts](scripts/demo.ts). [Prototypes](docs/PROTOTYPES.md) lists what moved where.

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
[unhcr]: https://stellar.org/aidassist
[sponsor]: https://developers.stellar.org/docs/build/guides/transactions/sponsored-reserves
[claimable]: https://developers.stellar.org/docs/build/guides/transactions/claimable-balances
[archival]: https://developers.stellar.org/docs/learn/fundamentals/contract-development/storage/state-archival
[embedded]: https://developers.stellar.org/docs/platforms/stellar-disbursement-platform/admin-guide/embedded-wallets

<!-- tx-links:start -->

[tx-opening]: https://stellar.expert/explorer/testnet/tx/95c41975ece6a5049d7aca47eed8b294d3a3669e61a7f5bf1644e1a4f1b9c190
[tx-nextTranche]: https://stellar.expert/explorer/testnet/tx/4af5771915771fa9b6618f91ed8408205d6ed3c2e5a67f0a38f50f4e3eef1b6e
[tx-batch8]: https://stellar.expert/explorer/testnet/tx/cbfa9de2de820a73f789c69bad243ab4e5e9f659e016f11a7595fb22079d8055
[tx-cashOut]: https://stellar.expert/explorer/testnet/tx/a95e8f22ff55a782ddaf581c02e2857540d6c25b5ba0cdf76796224274c090a0
[tx-moveWithFeeShare]: https://stellar.expert/explorer/testnet/tx/99ff0fbfb6c47dbe4ba024bb93812a8487c4b67ca3625f7a05b10838253ba59d
[tx-rejection.a]: https://stellar.expert/explorer/testnet/tx/e19793e1771d37c812673718d3033a87abb9446ea32f01e7c8152e641290fe98
[tx-batch29]: https://stellar.expert/explorer/testnet/tx/d7761f11b1c9a702d77f7211df6fbdbd55e0c7fa387f8c91970a076cd8789730
[tx-todayFailed]: https://stellar.expert/explorer/testnet/tx/27a6f45f83324cc98c56e007944510cfec8fa8e80cf9c2773a50d5bca3569b80
[tx-todayOpened]: https://stellar.expert/explorer/testnet/tx/f0eabc147c16bf58d1c0952f7c0e1399eb179d3c4f16a09bd66fc9b78b523dab
[tx-classicPresigned]: https://stellar.expert/explorer/testnet/tx/a2eb74d23e2e258c3a0ab18acd07e554d7a1a825b661ee20a257e297f21bed51
[tx-moveWithoutFeeShare]: https://stellar.expert/explorer/testnet/tx/1ab7b319177948390312ede31123609f3c4ec757d28b4d500c107ac61d653a79
[tx-batch30]: https://stellar.expert/explorer/testnet/tx/443d60440664e7bb0b8be798b341048df5f6b573298584adb95f18124a620be2

<!-- tx-links:end -->
