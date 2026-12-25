# Farfield

Cash support sign-up that works with no signal.

Before an aid organisation can send someone digital cash, that person has to register. Today that can take a signal, a [wallet app][wallet] and an SMS code ([the Stellar Disbursement Platform's SMS route][sdp]). Farfield is for places with no signal, where a field officer meets people in person.

The recipient signs up offline, on their own phone, and the officer scans the QR code it shows. Back online, the organisation sends **one transaction** that opens the recipient's Stellar account and pays USDC into it; a plain payment to a new person would fail. The recipient pays nothing, and once their phone is online it shows the money in their own account.

**New in 2026:** the account, its permission to hold USDC and the first payment are one transaction, from a permission signed with no signal. [Protocol 26][protocol] ([CAP-73][cap]) made that possible for a contract. [What it adds](#what-cap-73-adds)

**Try it** on Stellar testnet
- **2 minutes, one browser tab, nothing to install:** open [the app](https://www.farfield.cash/org.html), press **Start** and follow the pointer ([the steps](#1-one-tab-no-phone))
- **4 minutes, one command:** `npm install`, then `npm run demo` ([what it proves](docs/EVIDENCE.md))
- [With your own phone, or a field setup with no internet](docs/TRYING.md)

[![Cash support sign-up that works with no signal. A hand holds a phone that shows the code 7467 and a registration QR; the organisation's screen shows 37.42 USDC paid to the same code](docs/img/cover.jpg)](https://youtu.be/9mXa7Fi93rI)

**[Watch the film](https://youtu.be/9mXa7Fi93rI)** (1:26, with English subtitles)

**In Cap-Haïtien, Haiti, the network went down during a payments pilot.** The cellular network [went down completely][haiti], UNDP reported in February 2026, and a Starlink Mini carried as a contingency kept the pilot connected. Farfield is for the visit without that backup.

**Aid agencies already register people offline:** the IFRC's 2022 report on Afghanistan describes recipients' data [collected offline][ifrc] with KoboCollect, and a 2019 study in Somalia says WFP's SCOPE [syncs offline and online data automatically][scope]. What can run late is a way to pay: in a 2026 request for information on prepaid cards, WFP wrote that cash delivery "can be [delayed and hampered][wfp] by the lack of timely availability of payment instruments". Farfield prepares the payment account at the same visit.

**The difference:** those tools bring back data about people. Farfield brings back a signed permission as well, and one transaction then turns it into an open account with the first payment in it.

**Today the account and the money come separately.** In [three mainnet distributions we measured](docs/measurements/mainnet-disbursements.md), all 245 accounts whose first payment we could see were opened in one transaction and paid in another. 30 of them waited more than a day, the longest 21 days. Farfield opens each new account with its first payment.

**At the visit,** the recipient's phone needs no signal and no internet. The field officer's laptop hands it one page over local Wi-Fi: a network between the two devices that does not reach the internet. The phone creates a Stellar key, signs one permission, “accept USDC”, with no amount in it, and shows a registration QR. The officer scans it and checks that both screens show the same four-digit code. The secret key stays on the recipient's phone.

**Back online,** the organisation sets the amount and sends the transaction: it opens the recipient's Stellar account, creates its trustline (the account's permission to hold USDC) and makes the first payment. The organisation pays the network fee, and later payments need nothing from the recipient.

**Check each claim yourself**

| We say | You do | You see |
|---|---|---|
| Signing up needs no signal | Open the [recipient page](https://www.farfield.cash/recipient.html) and switch your internet off. Choose **Create my key**, tick the backup box, then **Continue** | Four digits and a registration QR, made offline |
| A plain payment cannot reach a new person; Farfield can | In [the app](https://www.farfield.cash/org.html), approve someone, choose **See why a plain payment fails**, then press both buttons | **Refused**, then **Paid**: two live transactions to one address, each with its ledger link |
| No instalment can be paid twice | Open [one person's second payment][tx-nextTranche], then [the attempt to pay it again][tx-rejection.a] (recorded; `npm run demo` makes a new attempt). The amounts differ, 1.75 and 1.00 USDC; both are instalment (`tranche`) 2 | The first succeeded. The repeat is **Failed** on the ledger, one of [twelve refusals](docs/EVIDENCE.md#rejections-flow-6) |
| Every payment can be traced | Open the [example report](https://www.farfield.cash/report.html) and any transaction in it | The same amount and time on the ledger. The explorer counts in units of 0.0000001 USDC, so `450000000` is 45 USDC |
| The linked transactions are real | After `npm install`, run `npm run evidence:verify`. It uses no network | **PASS**: every kept record matches the hash of its ledger header. Then open any of the links: the explorer shows the same transaction on the network |
| The contract that runs is the code you read | Build it: [one command](#the-contract-from-source) | The SHA-256 of the file the app deploys, `6ebece87…8618` |

Also on the ledger: [29 accounts opened in one transaction][tx-batch29]. [What is simulated](#mocked).

## Who pays

For each new person the organisation spends two things, at $0.12 for one XLM ([CoinGecko][price], 25 December 2026):

- **≈0.03 XLM, less than half a US cent,** for the transaction that opens the account and pays. That is the fee of the opening in the [recorded run](https://www.farfield.cash/recorded.html) on testnet, and what the same opening comes to by mainnet's settings of 22 December. Almost all of it is rent for the records an opening stores ([why it moves, and today's price](docs/TRYING.md#when-testnet-is-expensive)).
- **1.6 XLM, about $0.19,** that goes into the recipient's account: 1.5 XLM is locked for the account and trustline, 0.1 XLM is for the recipient's own fees.

## How it works

A trustline is the account owner's permission to hold a particular asset. A claim is the programme's record of who should receive a series of payments, called tranches.

| Who signs | Device in the field demo | Internet | Decision |
|---|---|---|---|
| Recipient | Their own phone | Offline | Signs only `USDC_SAC.trust(recipient)` to accept USDC |
| Field officer | The field laptop, at the **Approve** step | Offline | Confirms the link between the programme claim and the recipient's address |
| Programme manager | The same laptop in this demo, at the **Pay** step | Online | Sets the amount and initiates the payment with **Pay** |

The demo uses a separate sender account to sign the transaction envelope and pay the network fee. In one transaction, `open_and_pay` funds the account with XLM, creates the USDC trustline and credits the first payment.
If any item fails, the whole transaction rolls back. For a later payment the manager calls `pay_tranche` with the next number. The recipient can stay offline.

## Try it yourself

### 1. One tab, no phone

About two minutes on the hosted site. The app has three steps: **Register**, **Approve** and **Pay**. A pointer shows where to press. With a phone at hand, scan the QR code on the **Register** step instead of using the practice phone; it opens the [recipient page](https://www.farfield.cash/recipient.html).

1. Open [the app](https://www.farfield.cash/org.html) and choose **Start**. It prepares a test organisation while you go on.
2. Choose **Use a practice phone**. The recipient page opens next to it. It uses your browser's language; choose English in the list at the top of the phone to match these names. Choose **Create my key**, tick **I saved my backup**, then choose **Continue** and **Send to the organisation panel in this browser**.
3. The app goes on by itself. Match the four digits and choose **Approve**. An example programme number is filled in.
4. Choose **Pay 37.42 USDC**. The balance appears on the practice phone by itself. **Pay again** sends the next payment.

Once somebody is paid, **Export payments (CSV)** gives the organisation [one row per payment](docs/TRYING.md#export-the-payments), with its time read from the ledger. See [an example report](https://www.farfield.cash/report.html): fictional people, real testnet transactions.

Before you pay, **See why a plain payment fails** shows the difference on the ledger: **Send a plain USDC payment** is refused, and **Open and pay 37.42 USDC in one transaction** then opens the same address and pays it.

### 2. One command: `npm run demo`

Use Node.js 22.12 or newer and run `npm install` once from the repository root. In Windows PowerShell, use `npm.cmd` if the script execution policy blocks `npm`. The compiled contract is included.

Run `npm run demo`. It takes about four minutes. On first use the script funds test accounts, buys test USDC on the Stellar exchange, deploys the contract and registers an officer.
It prints transaction links, checks effects through Horizon and ends with a summary. Expect nine rows: the six numbered flows, including both exits, and two comparisons.
The failed transactions in flow 6 are expected. If the anchor is unreachable, the script marks cash-out `SKIPPED` and continues. When testnet is down or too expensive, `npm run evidence:verify` checks the published run without a network, and the site shows [a recorded run](https://www.farfield.cash/recorded.html).

![Summary table printed at the end of npm run demo](docs/img/demo-terminal.png)

*The demo checks the offline signature locally and verifies payments and rejections on the ledger.*

[More ways to try it](docs/TRYING.md): your own phone with no signal, the field setup with no internet (`npm run kiosk`), two tabs instead of the practice phone, and two tabs on your own computer.

## Evidence

The [recorded testnet run](docs/EVIDENCE.md) lists timings, checks, fees and transaction outcomes. The ledger records of every linked transaction are [in this repository](docs/ledger): `npm run evidence:verify` checks them without a network, from the signed envelope to the hash of the ledger header. Flow 1 checks the signature locally. Its link opens the transaction that used the token in flow 2.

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

### The contract from source

The Wasm file that the app and the demo deploy is [in this repository](contracts/disburser/artifacts). To build it yourself, use Stellar CLI 28.0.0, Rust 1.100.1 and the target `wasm32v1-none`:

```sh
cd contracts/disburser
stellar contract build --optimize=false
sha256sum target/wasm32v1-none/release/disburser.wasm
```

On 25 December 2026 this gave the bundled file byte for byte, on Windows 11:

`6ebece87626dc8eaa7b09942dcbc60fce36f639ada6fde85065c1b45fe748618`

## Today vs Farfield

Two routes of the Stellar Disbursement Platform (SDP) for a person who has no wallet yet: the [SMS invitation][sdp] with a wallet app, and its [embedded wallet][embedded], which opens with a passkey and needs no app. The platform also supports [existing wallet addresses][existing] with the required account and trustline.

| Recipient step | Today: SMS and a wallet app | Today: SDP embedded wallet | Farfield |
|---|---|---|---|
| Join | Receive an invitation by SMS | Open an invitation link from an SMS or email | Open the officer's local page |
| Set up a wallet | Download the wallet and create an account | Create a passkey on the phone | Create a key and save the private backup |
| Verify | Enter an SMS code and verification details | Enter a one-time code and verification details, if the programme asks for them | Show the registration QR and compare the code with the officer |
| **Internet while registering** | **Needed** | **Needed:** the link, the passkey's registration and the check go through the platform's servers | **Not needed** |
| Receive the first payment | Wait for registration to finish and payment to arrive | Sent once the check has passed | The account opens with the first payment when the manager submits |
| Receive the next payment | No further registration | No further registration | No further registration |
| Use the balance | Connect through the wallet | Sign in with the passkey, to a contract account | Connect to the online recipient page |

To repeat the ledger comparison, approve someone and choose **See why a plain payment fails** before you pay them.
Choose **Send a plain USDC payment**. In the recorded run, the [classic payment][tx-recorded.plain] failed with `op_no_destination` because the account did not exist.
Choose **Open and pay 37.42 USDC in one transaction**. For that same address, Horizon recorded `account_created`, `trustline_created` and `account_credited` [together][tx-recorded.opening].

![Comparison: the plain payment failed with op_no_destination, the single transaction opened and paid the account](docs/img/compare.png)

*The comparison in the app: the same new address, two outcomes, from the [recorded run](https://www.farfield.cash/recorded.html).*

## What the recipient signs

The phone authorises `USDC_SAC.trust(recipient)` with no subcalls. The `FF1.` token carries a version, network tag, asset contract ID, recipient public key, nonce, expiration ledger and signature.
It contains no amount, sender, organisation contract or spending permission. The [token format](docs/TOKEN-FORMAT.md) includes a reproducible example.

## Security model

The officer signs the link between a claim and an address. The manager authorises payment. The contract allows one current address per claim, checks opening limits and enforces consecutive tranches. The panel refuses a second registration from the same address, while the contract binds per claim and does not compare addresses across claims.
The organisation checks eligibility and supplies the field device. The recipient can compare the address code and later check the account directly through Horizon.
See [the security model](docs/SECURITY-MODEL.md) for the exact checks, including how `unbind` affects earlier signatures.

## Batch and fees

[29 accounts opened together][tx-batch29] on testnet on 18 December 2026, and [30 failed][tx-batch30]. A later payment such as the [next tranche][tx-nextTranche] stores no new account and costs a fraction of an opening. The panel splits larger selections into groups of at most 29. The [batch measurements](docs/measurements/batch.md) show which network limit comes first.

See [fees in the recorded run](docs/EVIDENCE.md#fees-in-this-run) for the exact charges in stroops and XLM. Per-account fees round down to whole stroops. One XLM equals 10,000,000 stroops.

## After the first payment

Open the online recipient page over HTTPS or on [localhost](http://localhost:8080/). On a different device or site, choose **I already have a backup card**.
Select the card image, scan its private QR or enter the 12 words. Check the full address and four-digit code before choosing **Confirm and restore key**, then **Open my account**. If a different key is already saved, review the replacement and keep its backup before you confirm.

<img src="docs/img/recipient-account.png" alt="Online recipient page with a balance of 37.42 USDC, Move and Cash out, and the received payment" width="300">

*The recipient page after the first payment: balance, actions and payment history.*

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

### What CAP-73 adds

| CAP-73 in Farfield | The routes without it |
|---|---|
| **All or nothing.** The account, the permission to hold USDC and the first payment succeed or fail together. | With a [trustline signed in advance](docs/ALTERNATIVES.md#a-trustline-signed-in-advance) they are separate transactions. If the sequence stops halfway, an account is open without its aid. |
| **Many people at once.** [29 people were opened and paid in one transaction][tx-batch29]. | Every trustline signed in advance is a transaction of its own. |
| **The amount can wait.** The recipient signs only the permission, with no amount and no sender. | A [complete classic transaction signed in advance](docs/ALTERNATIVES.md#one-classic-transaction-signed-in-advance) fixes the amount, the organisation's account and its sequence number. Signing the trustline alone leaves them open, as separate transactions again. |
| **Rules on the ledger.** The contract requires an officer's attestation for every opening, one current recipient per programme number, tranches in order and a daily limit per officer. The app sets 200 openings a day. | Classic payments leave these rules to the organisation's own system. |
| **An account of their own from the first payment.** It is a standard account that can pay its own fees. | A [claimable balance](docs/ALTERNATIVES.md#claimable-balance) stays outside it until the recipient comes online and claims. A [contract address](docs/ALTERNATIVES.md#usdc-to-a-contract-address-before-its-contract-exists) needs another account to pay for every spend. |

All four of these routes can pay someone who was offline when they registered. We ran each of them on testnet: [the full comparison](docs/ALTERNATIVES.md) has the steps, the transactions, what each route does well and where it fits.

### Cash support on Stellar today

| Programme | Reported results |
|---|---|
| [UNDP and SDF, Aleppo][cost] | Estimated distribution cost reduced from about 10% of funds to about 2%, for Cash for Work stipends paid digitally (press release, July 2026). |
| [GiveDirectly, Venezuela][speed] | $340 each to 3,765 people. USDC on Stellar funded the payments, and recipients received bolívares in their existing bank accounts. Across 14 batches, payments arrived in a median of two minutes; the longest batch took 24 hours. From verified enrolment to payment, the median was four days (October 2026). |
| [UNHCR, Ukraine][unhcr] | $4.6 million to 2,500 households through Stellar Aid Assist. |

Announced, with results not published yet: a [pilot in Northwest Haiti][fonkoze] by the Fonkoze Foundation, Paon Bleu, Mercy Corps Ventures and the Stellar Development Foundation, planned for April to June 2026, to send $80,000 in USDC to 200 rural women.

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
| [src/org](src/org) | The app: register, approve, pay |
| [server](server) | Local page server and registration inbox |
| [scripts](scripts) | Setup, demo, measurements and page builds |
| [test](test) | TypeScript tests and key derivation fixtures |
| [docs](docs) | Evidence, measurements and specifications |

## Tests

On every push and pull request, GitHub Actions checks TypeScript, runs Vitest and the Python measurement tests, opens the built pages in a real browser, builds the site, tests the Rust contract and verifies the bundled Wasm checksum.

Property tests cover the token format, amounts, claim IDs, batches and, with random contract calls, tranche order, totals and quotas.

| Working directory | Command | Coverage |
|---|---|---|
| Repository root after `npm ci` | `npm test -- --pool=threads` | TypeScript tests |
| Repository root | `npm run test:browser` | The app from **Start** to a paid person against a canned ledger, in installed Chrome or Edge with the network limited to this computer |
| Repository root | `npm run evidence:verify` | Ledger records of the published evidence, without a network |
| [contracts/disburser](contracts/disburser) | `cargo test` | Rust contract tests |

On 22 December 2026 we also walked the hosted recipient page (first visit, offline reopening, key, backup, registration QR, restore, Arabic and Pashto) at two iPhone sizes and the full two-tab route in Playwright's WebKit: WebKit engine, not a physical iPhone.

Run the networked demo locally with `npm run demo`. The demo checks the bundled Wasm checksum before deploying a new contract.

## Mocked

| Part | What the demo uses |
|---|---|
| Ledger | Real Stellar testnet transactions. No mainnet deployment or real money. |
| XLM for fees | Free test XLM from friendbot, 10,000 per account. [When testnet is expensive](docs/TRYING.md#when-testnet-is-expensive), setup merges up to five friendbot accounts into the account that pays. |
| Asset | Circle's TEST USDC from the testnet exchange. [Issuer and asset contract](src/core/network.ts). |
| Cash out | SDF's `testanchor.stellar.org`. No MoneyGram connection, bank transfer or cash delivery. |
| Interactive form | The browser opens the test form. The headless demo submits invented identity and bank details through the reference service. |
| Practice phone, and two tabs | The practice phone is the real recipient page in a frame. It passes the registration to the app within one browser, as a second tab does. Use the [hosted phone walkthrough](docs/TRYING.md#with-your-phone-and-the-hosted-site) to reopen the recipient page with no signal, or the [field kiosk](docs/TRYING.md#field-setup-no-internet-at-all) to keep the phone offline throughout registration. |
| Offline signing | The headless script blocks network calls during signing. The phone uses the officer's local Wi-Fi. |
| Organisation keys | The panel stores demo keys in the browser. The command-line demo keeps its own keys in local state excluded from Git. |
| People and setting | Names, programme numbers and the field scenario are fictional. This demo runs outside any live aid programme. No aid organisation operates it. Any field scene in a demo video is a re-enactment. |
| Site images | The photographs on the demo site's landing page and in the cover above are AI-generated illustrations, labelled where they appear. They show no real person, place or organisation. |

## Built during the hackathon

The submission window opened on 14 December 2026 at 19:00 and closes on 29 December 2026 at 23:00 (both UTC+3).
We opened this repository and wrote our prototypes on 18 December 2026, within that window. No code predates the hackathon.
[Prototypes](docs/PROTOTYPES.md) lists what moved from them into the product.

## License

[MIT](LICENSE). The embedded fonts keep their own licence, the SIL Open Font License: [docs/FONTS.md](docs/FONTS.md).

[haiti]: https://innovation.eurasia.undp.org/digital-payments-that-work-under-real-constraints/
[ifrc]: https://www.ecoi.net/en/file/local/2082489/MDRAF007_HCOS_OU6.pdf#page=13
[scope]: https://www.calpnetwork.org/wp-content/uploads/2020/03/reportharmonising-registrations-and-identification-in-emergencies-in-somalia-1.pdf#page=15
[wfp]: https://www.ungm.org/Public/Notice/291471
[fonkoze]: https://www.prosperglobalventures.com/blog/digital-cash-in-fragile-contexts-cash-transfers-in-stablecoins-for-vulnerable-women-in-rural-haiti
[sdp]: https://developers.stellar.org/docs/platforms/stellar-disbursement-platform/admin-guide/overview
[wallet]: https://developers.stellar.org/docs/platforms/stellar-disbursement-platform/admin-guide/making-your-wallet-sdp-ready
[embedded]: https://developers.stellar.org/docs/platforms/stellar-disbursement-platform/admin-guide/embedded-wallets
[price]: https://www.coingecko.com/en/coins/stellar
[existing]: https://developers.stellar.org/docs/platforms/stellar-disbursement-platform/admin-guide/troubleshooting
[protocol]: https://stellar.org/protocol-upgrades
[cap]: https://github.com/stellar/stellar-protocol/blob/master/core/cap-0073.md
[cost]: https://stellar.org/press/undp-and-stellar-development-foundation-extend-partnership-to-scale-proven-digital-payment-solutions
[speed]: https://www.givedirectly.org/venezuela-earthquakes-blog
[unhcr]: https://stellar.org/aidassist

<!-- tx-links:start -->

[tx-nextTranche]: https://stellar.expert/explorer/testnet/tx/4af5771915771fa9b6618f91ed8408205d6ed3c2e5a67f0a38f50f4e3eef1b6e
[tx-rejection.a]: https://stellar.expert/explorer/testnet/tx/e19793e1771d37c812673718d3033a87abb9446ea32f01e7c8152e641290fe98
[tx-batch29]: https://stellar.expert/explorer/testnet/tx/d7761f11b1c9a702d77f7211df6fbdbd55e0c7fa387f8c91970a076cd8789730
[tx-opening]: https://stellar.expert/explorer/testnet/tx/95c41975ece6a5049d7aca47eed8b294d3a3669e61a7f5bf1644e1a4f1b9c190
[tx-batch8]: https://stellar.expert/explorer/testnet/tx/cbfa9de2de820a73f789c69bad243ab4e5e9f659e016f11a7595fb22079d8055
[tx-todayFailed]: https://stellar.expert/explorer/testnet/tx/27a6f45f83324cc98c56e007944510cfec8fa8e80cf9c2773a50d5bca3569b80
[tx-todayOpened]: https://stellar.expert/explorer/testnet/tx/f0eabc147c16bf58d1c0952f7c0e1399eb179d3c4f16a09bd66fc9b78b523dab
[tx-classicPresigned]: https://stellar.expert/explorer/testnet/tx/a2eb74d23e2e258c3a0ab18acd07e554d7a1a825b661ee20a257e297f21bed51
[tx-cashOut]: https://stellar.expert/explorer/testnet/tx/a95e8f22ff55a782ddaf581c02e2857540d6c25b5ba0cdf76796224274c090a0
[tx-moveWithFeeShare]: https://stellar.expert/explorer/testnet/tx/99ff0fbfb6c47dbe4ba024bb93812a8487c4b67ca3625f7a05b10838253ba59d
[tx-moveWithoutFeeShare]: https://stellar.expert/explorer/testnet/tx/1ab7b319177948390312ede31123609f3c4ec757d28b4d500c107ac61d653a79
[tx-recorded.plain]: https://stellar.expert/explorer/testnet/tx/4a1583df850e773160564360bd53c00703fa74fc0ad31f71b498b661372f4ddb
[tx-recorded.opening]: https://stellar.expert/explorer/testnet/tx/67d82803d7b1f88dab9f1263575634efd84e153a683a8a1d1c612f7b1a648fcf
[tx-batch30]: https://stellar.expert/explorer/testnet/tx/443d60440664e7bb0b8be798b341048df5f6b573298584adb95f18124a620be2

<!-- tx-links:end -->
