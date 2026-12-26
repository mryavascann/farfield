# Farfield

Cash support sign-up that works with no signal.

[![A hand holds a phone showing the code 7467 and a registration QR; the organisation's screen shows 37.42 USDC paid to the same code](docs/img/cover.jpg)](https://youtu.be/9mXa7Fi93rI)

**[Watch the film](https://youtu.be/9mXa7Fi93rI)** (1:26, with English subtitles)

Before an aid organisation can send someone digital cash, that person has to register. Farfield is for places with no signal, where a field officer meets people in person.

| | A new person in a place with no signal |
|---|---|
| **Today** | visit → office → SMS invitation → they travel to a signal → download a wallet → enter a code → **paid** |
| **Farfield** | visit → office → **paid** |

With Farfield the money can already be in their account when they next reach a signal. Today, signing up starts with that trip: these are the steps of the [Stellar Disbursement Platform's SMS route][sdp] for someone who lives without a signal.

**At the visit** the page is already saved on the recipient's phone, or comes from the officer's laptop over local Wi-Fi with no internet. They sign up on it and save a private backup card. The officer scans the QR code it shows. **Back online,** the organisation sends **one transaction** that opens the recipient's Stellar account and pays USDC into it. The recipient pays nothing. **The next time they have internet,** they see the money in their own account; after a sign-up on the officer's Wi-Fi, they first restore the account from the backup card.

**New in 2026:** the account, its permission to hold USDC (a trustline) and the first payment are one transaction, from a permission signed with no signal. [Protocol 26][protocol] ([CAP-73][cap]) lets a contract do that. A classic transaction signed in advance can do all three too, but the amount and the organisation's sequence number are fixed at the visit; signing only the trustline leaves them open, but takes separate transactions. Here the organisation sets the amount later and can open [29 people at once][tx-batch29]. [What CAP-73 adds](#what-cap-73-adds)

![Screen recording. Left: a phone in airplane mode makes a key and shows the code 3991 with a QR code. Right: the organisation's app scans it, shows 3991 too and pays 37.42 USDC. Only then does the phone leave airplane mode, and it shows 37.42 USDC](docs/img/phone-offline.gif)

**Paid while the phone was in airplane mode.** One take on an Android emulator, shown at five times the speed: [the full 66 seconds](docs/img/phone-offline.mp4), [the payment on the ledger][tx-phone]. The page was saved on the phone beforehand. The backup card is blurred because it is private.

**Try it** on Stellar testnet
- **2 minutes, one browser tab, nothing to install:** open [the app](https://www.farfield.cash/org.html), press **Start** and follow the pointer ([the steps](#1-one-tab-no-phone))
- **4 minutes, one command:** with Node.js 22.12 or newer, `npm install`, then `npm run demo` ([what it proves](docs/EVIDENCE.md))
- [With your own phone, or a field setup with no internet](docs/TRYING.md)

**The gap is on record.** The fragile places where stablecoins help most with transfers across borders "have the weakest digital infrastructure", down to patchy mobile coverage, says a June 2026 report on [humanitarian cash transfers][cgap] by CGAP, which is housed at the World Bank ([page 55][cgap55]). Two programmes brought a satellite link: HesabPay in Afghanistan ([page 40][cgap40]), and a pilot in Haiti that stayed connected when [the cellular network went down][haiti]. Signing up with Farfield needs no such link.

**Agencies already collect people's data offline,** with tools such as [KoboCollect][ifrc] and [SCOPE][scope], while the means to pay [can still come late][wfp]. Farfield brings back a signed permission too, and one transaction turns it into an open account with the first payment in it.

**Today the account and the money come separately.** In [three mainnet distributions we measured](docs/measurements/mainnet-disbursements.md), all 245 accounts whose first payment we could see were opened in one transaction and paid in another. 30 of them waited more than a day, the longest 21 days.

## Today vs Farfield

Two routes of the Stellar Disbursement Platform (SDP) for a person who has no wallet yet: the [SMS invitation][sdp] with a wallet app, and its [embedded wallet][embedded], which opens with a passkey and needs no app.

| Recipient step | Today: SMS and a wallet app | Today: SDP embedded wallet | Farfield |
|---|---|---|---|
| Join | Receive an invitation by SMS | Open an invitation link from an SMS or email | Open the officer's local page |
| Set up a wallet | Download the wallet and create an account | Create a passkey on the phone | Create a key and save the private backup |
| Verify | Enter an SMS code and verification details | Enter a one-time code and verification details, if the programme asks for them | Show the registration QR and compare the code with the officer |
| **Internet while registering** | **Needed** | **Needed:** the link, the passkey's registration and the check go through the platform's servers | **Not needed** |
| Receive the first payment | Wait for registration to finish and payment to arrive | Sent once the check has passed | The account opens with the first payment when the manager submits |
| Use the balance | Connect through the wallet | Sign in with the passkey, to a contract account | Open the online recipient page; after a field sign-up, restore the key there from the backup card |

A plain payment to someone with no account is refused. In the recorded run, a [classic payment][tx-recorded.plain] failed with `op_no_destination`. For that same address, **Open and pay 37.42 USDC in one transaction** recorded `account_created`, `trustline_created` and `account_credited` [together][tx-recorded.opening].

![Comparison: the plain payment is refused, the single transaction opens and pays the account](docs/img/compare.png)

## Check each claim yourself

| We say | You do | You see |
|---|---|---|
| Signing up needs no signal | Open the [recipient page](https://www.farfield.cash/recipient.html) and switch your internet off. Choose **Create my key**, tick the backup box, then **Continue** | Four digits and a registration QR, made offline |
| A new person's account has to exist before a plain payment; Farfield opens and pays it at once | In [the app](https://www.farfield.cash/org.html), approve someone, choose **See why a plain payment fails**, then press both buttons | **Refused**, then **Paid**: two live transactions to one address, each with its ledger link |
| One programme number is never paid the same instalment twice | Open [one person's second payment][tx-nextTranche], then [the attempt to pay it again][tx-rejection.a] (recorded; `npm run demo` makes a new attempt). The amounts differ, 1.75 and 1.00 USDC; both are instalment (`tranche`) 2 | The first succeeded. The repeat is **Failed** on the ledger, one of [twelve refusals](docs/EVIDENCE.md#rejections-flow-6) |
| Every payment can be traced | Open the [example report](https://www.farfield.cash/report.html) and any transaction in it | The same amount and time on the ledger. The explorer counts in units of 0.0000001 USDC, so `450000000` is 45 USDC |
| The linked transactions are real | After `npm install`, run `npm run evidence:verify`. It uses no network | **PASS**: every kept record matches the hash of its ledger header. Then open any of the links: the explorer shows the same transaction |
| The contract that runs is the code you read | Build it: [one command](docs/DEVELOPMENT.md#the-contract-from-source) | The SHA-256 of the file the app deploys, `6ebece87…8618` |

[What is simulated](#mocked)

## Who pays

The organisation that runs the programme pays. For each new person it spends two things, at $0.12 for one XLM ([CoinGecko][price], 25 December 2026):

- **≈0.03 XLM, less than half a US cent,** for the transaction that opens the account and pays. That is the fee of the opening in the [recorded run](https://www.farfield.cash/recorded.html) on testnet, and what the same opening comes to by mainnet's settings of 22 December. Almost all of it is rent for the records an opening stores ([why it moves, and today's price](docs/TRYING.md#when-testnet-is-expensive)).
- **1.6 XLM, about $0.19,** that goes into the recipient's account: 1.5 XLM is locked for the account and trustline, 0.1 XLM is for the recipient's own fees.

## How it works

1. **At the visit,** the recipient's phone needs no signal and no internet. The page is already saved on it, or comes from the officer's laptop over local Wi-Fi. The phone creates a Stellar key and a backup card, signs one permission, “accept USDC”, with no amount in it, and shows a registration QR. The officer scans it and checks that both screens show the same four digits. The secret key stays with the recipient.
2. **Back online,** the organisation sets the amount and sends the transaction. `open_and_pay` funds the account, creates its trustline (the account's permission to hold USDC) and makes the first payment. If any item fails, the whole transaction rolls back. The signed permission stays valid for about 90 days, so the officer has that long to get back online.
3. **When the recipient is online,** they open the recipient page and see the balance; after a sign-up on the officer's Wi-Fi, they first restore the key from the backup card.
4. **Later payments** need nothing from the recipient, who can stay offline. The manager calls `pay_tranche` with the next number.

[Who signs and decides what](docs/SECURITY-MODEL.md#who-decides-what)

## Try it yourself

### 1. One tab, no phone

The app has three steps: **Register**, **Approve** and **Pay**. A pointer shows where to press.

1. Open [the app](https://www.farfield.cash/org.html) and choose **Start**. It prepares a test organisation while you go on.
2. Choose **Use a practice phone**. The recipient page opens next to it. It uses your browser's language; choose English in the list at the top of the phone to match these names. Choose **Create my key**, tick **I saved my backup**, then choose **Continue** and **Send to the organisation panel in this browser**.
3. The app goes on by itself. Match the four digits and choose **Approve**.
4. Choose **Pay 37.42 USDC**. The balance appears on the practice phone by itself. **Pay again** sends the next payment.

### 2. One command: `npm run demo`

Run `npm install` first. In about four minutes it funds test accounts, buys test USDC, deploys the contract, runs nine flows and comparisons, and prints their transaction links. The failed transactions in flow 6 are expected. When testnet is down or too expensive, the site shows [a recorded run](https://www.farfield.cash/recorded.html). [More about the command](docs/DEVELOPMENT.md#flows), and [more ways to try it](docs/TRYING.md)

![Summary table printed at the end of npm run demo](docs/img/demo-terminal.png)

## Evidence

The [evidence run of 22 December](docs/EVIDENCE.md), on [this contract][contract], lists timings, checks, outcomes and fees, [higher that day](docs/TRYING.md#when-testnet-is-expensive): signing with no network, [the opening][tx-opening], [the next payment][tx-nextTranche], a [batch of eight][tx-batch8], [cash-out through a test anchor][tx-cashOut], a move to another wallet and twelve refusals. The [ledger records](docs/ledger) of every linked transaction are in this repository. [Each flow with its code](docs/DEVELOPMENT.md#flows)

## What is signed, and what the contract checks

The recipient's phone authorises `USDC_SAC.trust(recipient)` and nothing else: no amount, no sender, no right to spend ([token format](docs/TOKEN-FORMAT.md)). The officer signs the link between a programme number and an address, and the manager authorises the payment.
The contract allows one current address per programme number, checks the limits on openings and pays instalments in order. It does not compare addresses across programme numbers; the app keeps one registration per address. [The exact checks](docs/SECURITY-MODEL.md)

## After the first payment

On the online recipient page, **I already have a backup card** opens the account on any phone, from the card's image, its private QR or its 12 words. The page shows the balance and the payments. **Move** sends USDC to another Stellar account. **Cash out** withdraws through the SDF test anchor (SEP-10 and SEP-24). It is a standard Stellar account, so its secret key also works in other wallets. [The steps](docs/TRYING.md#after-the-first-payment)

<img src="docs/img/recipient-account.png" alt="Online recipient page with a balance of 37.42 USDC, Move and Cash out, and the received payment" width="300">

The recipient page speaks 18 languages, among them Kreyòl ayisyen, العربية, Українська and Kiswahili.

## Why Stellar

[CAP-73][cap] puts the USDC trustline inside the first payment. [Every Stellar feature Farfield uses, with its code](docs/DEVELOPMENT.md#stellar-features)

### What CAP-73 adds

| CAP-73 in Farfield | The routes without it |
|---|---|
| **All or nothing.** The account, the permission to hold USDC and the first payment succeed or fail together. | With a [trustline signed in advance](docs/ALTERNATIVES.md#a-trustline-signed-in-advance) they are separate transactions. If the sequence stops halfway, an account is open without its aid. |
| **Many people at once.** [29 accounts opened in one transaction][tx-batch29], by this same contract file. | Every trustline signed in advance is a transaction of its own. |
| **The amount can wait.** The recipient signs only the permission, with no amount and no sender. | A [complete classic transaction signed in advance](docs/ALTERNATIVES.md#one-classic-transaction-signed-in-advance) fixes the amount, the organisation's account and its sequence number. |
| **Rules on the ledger.** The contract requires an officer's attestation for every opening, one current recipient per programme number, tranches in order and a daily limit per officer. The app sets 200 openings a day. | Classic payments leave these rules to the organisation's own system. |
| **An account of their own from the first payment.** It is a standard account that can pay its own fees. | A [claimable balance](docs/ALTERNATIVES.md#claimable-balance) stays outside it until the recipient comes online and claims. A [contract address](docs/ALTERNATIVES.md#usdc-to-a-contract-address-before-its-contract-exists) needs another account to pay for every spend. |

We ran each route on testnet: [the comparison](docs/ALTERNATIVES.md) has the steps, transactions and where each fits.

### Cash support on Stellar today

| Programme | Reported results |
|---|---|
| [UNDP and SDF, Aleppo][cost] | Estimated distribution cost down from about 10% of funds to about 2% (press release, July 2026). |
| [GiveDirectly, Venezuela][speed] | $340 each to 3,765 people, funded in USDC on Stellar and received as bolívares in their bank accounts, in a median of two minutes per batch; the longest took 24 hours (October 2026). |
| [UNHCR, Ukraine][unhcr] | $4.6 million to 2,500 households through Stellar Aid Assist. |

Announced, results not published yet: a [pilot in Northwest Haiti][fonkoze] by the Fonkoze Foundation, Paon Bleu, Mercy Corps Ventures and the Stellar Development Foundation, planned for April to June 2026, to send $80,000 in USDC to 200 rural women.

## Integrate

A Stellar wallet can make an [FF1 registration token](docs/TOKEN-FORMAT.md#issue-a-token-from-another-wallet) with its own key and show it as a QR, and the officer scans it into the app.

An organisation that pays with the Stellar Disbursement Platform can add Farfield for the people who have no signal:

1. **In the field,** register them offline, each under the programme's own number.
2. **Back online,** open the accounts with their first payment, then choose **Export payments (CSV)**: one row per payment, with its time read from the ledger.
3. **From then on,** pay the same addresses from the platform, which accepts [existing wallet addresses][existing]. Its file also needs an amount and a phone number or email, which you add; the export has [the other columns](docs/TRYING.md#export-the-payments). The USDC trustline is already there.

## Roadmap

- **Mainnet pilot.** With a programme partner and an independent security review, test registration and first payments in the field.
- **Local cash collection.** With an agreement and tested withdrawal flow through a local anchor or MoneyGram, recipients could collect cash near home.
- **Kreyòl.** Have local speakers review the registration and recovery screens so recipients can use them in their own language.
- **CSV and Kobo.** Map and validate programme numbers before import so officers can reuse existing lists without retyping them.

## Code and tests

The contract is in [contracts/disburser](contracts/disburser), signing and transactions in [src/core](src/core), the recipient page in [src/recipient](src/recipient) and the organisation's app in [src/org](src/org). On every push, GitHub Actions checks types, runs the TypeScript, Python and Rust tests, opens the built pages in a real browser and verifies the checksum of the bundled Wasm. [Directories, commands and the contract's build](docs/DEVELOPMENT.md)

On 18 December 2026 sign-up over local Wi-Fi worked on a real Android phone in Chrome. On 25 December [the hosted page ran in Safari on Apple's iOS Simulator](https://github.com/mryavascann/ios-safari-check/actions/runs/51828218146), with the network cut: iPhone 17 (iOS 26.5) and iPhone 16e (iOS 26.2). Closed and reopened, the page made the key and the QR, and later showed the same code.

## Mocked

| Part | What the demo uses |
|---|---|
| Ledger | Real Stellar testnet transactions. No mainnet deployment or real money. |
| Money | Free test XLM, and Circle's TEST USDC from the testnet exchange. |
| Cash out | SDF's `testanchor.stellar.org` with invented details. No MoneyGram connection, bank transfer or cash delivery. |
| Practice phone | The real recipient page in a frame of the same browser. [With your own phone](docs/TRYING.md#with-your-phone-and-the-hosted-site) it works with no signal. |
| Organisation keys | Test keys, kept in the browser. |
| People and setting | Names, programme numbers and the field scenario are fictional. Any field scene in a demo video is a re-enactment. |
| Site images | The photographs on the site, in the film and in the cover above are AI-generated illustrations. |

[The whole list](docs/DEVELOPMENT.md#what-is-simulated)

## Built during the hackathon

The submission window opened on 14 December 2026 at 19:00 and closes on 29 December 2026 at 23:00 (both UTC+3).
The first commit and our prototypes are from 18 December 2026. No code predates the hackathon.
[Prototypes](docs/PROTOTYPES.md) lists what moved from them into the product.

## License

[MIT](LICENSE). The embedded fonts are under the [SIL Open Font License](docs/FONTS.md).

[haiti]: https://innovation.eurasia.undp.org/digital-payments-that-work-under-real-constraints/
[cgap]: https://www.cgap.org/research/stablecoins-in-humanitarian-cash-transfers
[cgap40]: https://www.calpnetwork.org/wp-content/uploads/2026/09/Stablecoins-in-humanitarian-cash-transfers-finalF.pdf#page=40
[cgap55]: https://www.calpnetwork.org/wp-content/uploads/2026/09/Stablecoins-in-humanitarian-cash-transfers-finalF.pdf#page=55
[ifrc]: https://www.ecoi.net/en/file/local/2082489/MDRAF007_HCOS_OU6.pdf#page=13
[scope]: https://www.calpnetwork.org/wp-content/uploads/2020/03/reportharmonising-registrations-and-identification-in-emergencies-in-somalia-1.pdf#page=15
[wfp]: https://www.ungm.org/Public/Notice/291471
[fonkoze]: https://www.prosperglobalventures.com/blog/digital-cash-in-fragile-contexts-cash-transfers-in-stablecoins-for-vulnerable-women-in-rural-haiti
[sdp]: https://developers.stellar.org/docs/platforms/stellar-disbursement-platform/admin-guide/overview
[embedded]: https://developers.stellar.org/docs/platforms/stellar-disbursement-platform/admin-guide/embedded-wallets
[price]: https://www.coingecko.com/en/coins/stellar
[existing]: https://github.com/stellar/stellar-disbursement-platform-backend/releases/tag/3.0.0
[contract]: https://stellar.expert/explorer/testnet/contract/CBU2KJJMVTQAPEC3IRJG7FRIAQPJ7GKWBFBWIBEZMQALF5K6ZOWUQ37X
[protocol]: https://stellar.org/protocol-upgrades
[cap]: https://github.com/stellar/stellar-protocol/blob/master/core/cap-0073.md
[cost]: https://stellar.org/press/undp-and-stellar-development-foundation-extend-partnership-to-scale-proven-digital-payment-solutions
[speed]: https://www.givedirectly.org/venezuela-earthquakes-blog
[unhcr]: https://stellar.org/aidassist

<!-- tx-links:start -->

[tx-batch29]: https://stellar.expert/explorer/testnet/tx/d7761f11b1c9a702d77f7211df6fbdbd55e0c7fa387f8c91970a076cd8789730
[tx-phone]: https://stellar.expert/explorer/testnet/tx/8122d149b308e268a7922a9b317d5bdefc90824552626f95d7252b1d8430122e
[tx-recorded.plain]: https://stellar.expert/explorer/testnet/tx/4a1583df850e773160564360bd53c00703fa74fc0ad31f71b498b661372f4ddb
[tx-recorded.opening]: https://stellar.expert/explorer/testnet/tx/67d82803d7b1f88dab9f1263575634efd84e153a683a8a1d1c612f7b1a648fcf
[tx-nextTranche]: https://stellar.expert/explorer/testnet/tx/4af5771915771fa9b6618f91ed8408205d6ed3c2e5a67f0a38f50f4e3eef1b6e
[tx-rejection.a]: https://stellar.expert/explorer/testnet/tx/e19793e1771d37c812673718d3033a87abb9446ea32f01e7c8152e641290fe98
[tx-opening]: https://stellar.expert/explorer/testnet/tx/95c41975ece6a5049d7aca47eed8b294d3a3669e61a7f5bf1644e1a4f1b9c190
[tx-batch8]: https://stellar.expert/explorer/testnet/tx/cbfa9de2de820a73f789c69bad243ab4e5e9f659e016f11a7595fb22079d8055
[tx-cashOut]: https://stellar.expert/explorer/testnet/tx/a95e8f22ff55a782ddaf581c02e2857540d6c25b5ba0cdf76796224274c090a0

<!-- tx-links:end -->
