# Farfield security model

For a new classic account, three people make distinct decisions. The recipient accepts USDC, a field officer links the address to a claim, and the programme manager approves payment. The organisation decides who qualifies and supplies the device that serves the registration page.

The [disburser](../contracts/disburser/src/lib.rs) enforces the programme rules. Stellar and its asset contracts enforce account authorisation and transfers. The [recorded testnet run](EVIDENCE.md) lists the successful transactions and the reasons for each rejection.

## Who decides what

| Who signs | Device in the field demo | Internet | Decision |
|---|---|---|---|
| Recipient | Their own phone | Offline | Signs only `USDC_SAC.trust(recipient)` to accept USDC |
| Field officer | The field laptop, at the **Approve** step | Offline | Confirms the link between the programme claim and the recipient's address |
| Programme manager | The same laptop in this demo, at the **Pay** step | Online | Sets the amount and initiates the payment with **Pay** |

The demo uses a separate sender account to sign the transaction envelope and pay the network fee.

## Three signatures for a new account

1. **Recipient.** The phone signs a V2 Soroban authorisation for `USDC_SAC.trust(recipient)`, with no subcalls. The disburser first sends XLM to create the account. When the USDC Stellar Asset Contract (SAC) creates the trustline it requires the recipient's authorisation. The disburser then transfers USDC. The recipient's signature covers no amount, sender, claim or disburser. It cannot authorise spending. See the scope test [`opening_funds_a_classic_account_and_requests_only_trust_from_recipient`](../contracts/disburser/src/test.rs), the [opening transaction][tx-opening] and the [FF1 format](TOKEN-FORMAT.md).
2. **Officer.** Each opening carries an officer's 32-byte public key and 64-byte Ed25519 signature. The disburser looks up that key, checks that it is active and verifies the signature over the claim and recipient in the network and contract context below. Testnet rejected an [unknown officer][tx-rejection.g], a [disabled officer][tx-rejection.h] and a [different signing key][tx-rejection.i].
3. **Programme manager.** The configured administrator authorises `open_and_pay` including its amounts and recipients. The contract calls `require_auth` on the admin address. One authorisation can cover the whole batch. See the batch test [`three_openings_share_one_admin_authorization`](../contracts/disburser/src/test.rs) and the [failed non-admin call][tx-rejection.l].

The [client](../src/core/disburser.ts) can use a separate sender to sign the transaction envelope and pay the network fee. In flow 2 that sender submitted two Soroban authorisations, one from the admin and one from the recipient. The officer's signature travelled inside the opening data.

**Recipient replay protection.** Stellar checks the signed invocation, address, nonce and expiration when the SAC requests authorisation. The network refused [another recipient's token][tx-rejection.d], a [changed signature][tx-rejection.e] and an [expired signature][tx-rejection.f].
In [flow 6c][tx-rejection.c], the recipient had returned the balance and removed the trustline. Recreating it with the old token failed because Stellar had already consumed that nonce.

## Officer attestation bytes

`attestation_payload(claim_id, recipient)` concatenates the following fields with no additional framing. For a classic recipient the result is **166 bytes**. Ranges start at zero and include both ends.

| Bytes | Length | Content |
|---|---:|---|
| 0–17 | 18 | UTF-8 literal `Farfield/attest/v1` |
| 18–49 | 32 | Network ID, SHA-256 of the UTF-8 network passphrase |
| 50–89 | 40 | Disburser address as XDR `ScVal`, contract variant |
| 90–121 | 32 | Raw `claim_id` digest |
| 122–165 | 44 | Recipient address as XDR `ScVal`, Ed25519 account variant |

The contract address field starts with hex `0000001200000001` followed by the 32-byte contract ID. The recipient field starts with `000000120000000000000000` followed by the 32-byte public key.
The [officer signs](../src/core/attestation.ts) the raw concatenation directly with Ed25519. An extra hash changes the message. The amount, date, nonce and tranche number are absent.

The [shared vector](../contracts/disburser/test-vectors/attestation.json) gives the exact expected `payload_hex`. The Rust test [`attestation_matches_the_shared_classic_account_vector`](../contracts/disburser/src/test.rs) and the [TypeScript tests](../test/attestation.test.ts) check the bytes. The latter also change the recipient, claim, contract and network independently and verify that each change invalidates the signature.

## What the contract enforces

- **One current recipient per claim.** A successful opening records the recipient, officer, tranche count, total paid and `bound = true`. A second opening for a bound `claim_id` fails with [`ClaimAlreadyBound`][tx-rejection.b]. Uniqueness applies to the claim ID. The contract does not compare addresses across claims, so one address can be bound to several, and it does not enforce a one-to-one mapping from addresses to people. The [panel](../src/org/model.ts) keeps one registration per address: until the first payment a newer code takes the place of the earlier one and has to be approved again, and after it a different code is refused.
- **Consecutive payments.** The first opening records tranche 1. For a bound claim, `pay_tranche` pays the stored recipient and requires `tranche == tranches_paid + 1`. Only admin authorisation is needed. See [tranche 2][tx-nextTranche], [rejected repeat][tx-rejection.a] and the gap test [`second_tranche_needs_only_admin_and_rejects_replay_and_gaps`](../contracts/disburser/src/test.rs).
- **Daily officer cap.** The counter key combines the officer public key with `floor(ledger timestamp / 86400)`. A day is 86,400 seconds, starting at midnight UTC. Each opening or rebinding uses one slot. [The app sets 200](../src/core/org-setup.ts). The third opening [failed at a cap of two][tx-rejection.j]. The next UTC day has a new counter ([`officer_quota_resets_at_the_next_utc_day`](../contracts/disburser/src/test.rs)). Updating or reactivating an officer preserves that day's usage ([`quotas_are_independent_and_officer_updates_do_not_clear_usage`](../contracts/disburser/src/test.rs)).
- **First tranche cap.** Every `open_and_pay` amount must be positive and at most `first_tranche_cap`, including on rebinding. [The demo sets 250 USDC](../src/core/org-setup.ts). [251 USDC failed][tx-rejection.k]. The boundary test [`empty_batches_and_invalid_amounts_are_rejected`](../contracts/disburser/src/test.rs) accepts the exact cap. Later `pay_tranche` amounts must be positive and are outside this opening cap.
- **Atomic batches.** Both payment methods reject empty batches. If an item fails, earlier items in that transaction roll back, including transfers, claim updates and quota use. See the tests for a duplicate opening ([`duplicate_claim_rolls_back_the_whole_batch_including_daily_quota`](../contracts/disburser/src/test.rs)), a bad second payment ([`a_bad_second_tranche_rolls_back_the_first_payment`](../contracts/disburser/src/test.rs)) and an overflow ([`aggregate_overflow_rolls_back_the_transfer_and_claim_update`](../contracts/disburser/src/test.rs)).
- **Record lifetime.** A claim's record lives 45 days past its last opening, payment or unbinding, and an officer's record 45 days past the last `set_officer`, set by `RECORD_TTL` in [lib.rs](../contracts/disburser/src/lib.rs). A record that is not renewed is [archived](https://developers.stellar.org/docs/learn/fundamentals/contract-development/storage/state-archival): it is kept, and restoring it takes a paid transaction. A monthly programme renews a claim with every payment. The recipient's account, trustline and money do not depend on these records.
- **Admin powers.** The deployer sets the admin, asset contracts, opening XLM and cap. The admin controls `set_officer`, `open_and_pay`, `pay_tranche`, `unbind` and `withdraw`. Withdrawal moves a positive amount of either configured asset from the contract's own balance to an address chosen by the admin. See the tests for authorisation ([`opening_requires_admin_before_processing_items`](../contracts/disburser/src/test.rs) and those after it), withdrawal ([`withdrawals_only_accept_the_configured_assets_and_positive_amounts`](../contracts/disburser/src/test.rs)) and configuration ([`configuration_is_public_and_matches_constructor_arguments`](../contracts/disburser/src/test.rs)).

## Unbinding and rebinding

`unbind` requires admin approval. It sets `bound` to false and keeps the previous address, officer, payment count and total. It moves no funds. While the claim is unbound, another `unbind` or a `pay_tranche` call fails.
A new `open_and_pay` can bind it again. That call sends the configured XLM and a new USDC payment, updates the recipient and officer, and increments the existing count and total.
The contract increments `accounts_opened` for each successful opening item, including a rebind to an existing account. The [panel](../src/org/view.ts) labels the counter **Openings (including rebinds)**. To count newly created accounts, check Horizon's `account_created` effects.
In the rebinding test [`rebinding_keeps_history_and_routes_future_payments_to_the_new_recipient`](../contracts/disburser/src/test.rs), the first address keeps payments 1 and 2. The new address gets payments 3 and 4.

**An earlier officer attestation remains valid after `unbind` for the same claim and recipient** on the same network and disburser. Its signed bytes contain no binding counter or expiration. A different recipient needs a matching attestation. The officer must still be active and both opening limits still apply. The admin must authorise the new call.

If the USDC trustline already exists, the SAC skips recipient authorisation. The Rust test [`admin_alone_cannot_create_a_trustline_but_can_rebind_an_existing_one`](../contracts/disburser/src/test.rs) reuses the original signed officer data with admin authorisation alone after unbinding.
This case does not consume a second recipient signature. If a trustline must be created again, the spent nonce in flow 6c cannot be used for that purpose.

## What the organisation is trusted for

- **Eligibility and identity.** The organisation maintains its programme roster and checks who presents each address. The officer attests to that pairing. The manager chooses the amount, controls the programme funds and decides when to release a binding. A signature establishes which key approved a pairing. Matching the person to the programme record remains a field check.
- **Reference data.** The [panel](../src/org/model.ts) trims the programme number and collapses whitespace. It takes spellings that differ only in case, letter width, invisible marks or the separator (a space, a low line or any dash) for one number; `1-23` and `12-3` stay two numbers. A number that was paid before keeps its first spelling, because the contract sees only the hash. It keeps the reference and programme salt in browser storage. The [claim function](../src/core/claim.ts) computes `claim_id = SHA-256(UTF-8(programSalt + "\x1f" + beneficiaryRef))`. The separator is one byte, `0x1f`. [Tests](../test/claim.test.ts) check the digest and field separation. The claim id is `sha256(salt ‖ U+001F ‖ reference)`; salts and references containing control characters are rejected so two different pairs cannot produce the same id ([property test](../test/properties.test.ts)).
- **Public data.** The panel sends the 32-byte digest to the contract and keeps names, phone numbers and the original reference out of the transaction. The contract accepts a 32-byte identifier and cannot verify how it was derived. Addresses, officer keys, payment amounts and the claim's payment history remain public. See [claim and event fields](../contracts/disburser/src/types.rs) and the recorded claim in [`opening_funds_a_classic_account_and_requests_only_trust_from_recipient`](../contracts/disburser/src/test.rs).
- **Demo keys.** The panel keeps the admin, officer and sender keys together in browser `localStorage` under `farfield-org/v1`. The two roles share a browser in this demo. The organisation controls that browser and the device serving the page. See [panel storage](../src/org/storage.ts) and [state tests](../test/org-panel.test.ts).

## Field server and recipient checks

1. **Page delivery.** The organisation's kiosk serves the recipient page over local HTTP. The recipient relies on the organisation to supply the intended page and settings. The [recipient page](../src/recipient/config.ts) and [panel](../src/org/config.ts) check the Stellar testnet passphrase and USDC contract. For network clients the response uses `connect-src 'self'`. Loopback pages can also call the configured testnet services. See the [server](../server/kiosk-server.ts) and the policy test [`opens the CSP to the test network for loopback only`](../test/kiosk.test.ts).
2. **Registration inbox.** The offline page posts only the FF1 token to `/api/registrations`. The server verifies its signature and SAC, then stores the token, address, code, expiration and receipt time. Only loopback clients can read the inbox, organisation panel or Wasm. The server checks the socket's remote address and requires a local `Host` (`localhost`, `127.0.0.1`, or `[::1]`) on the listening port for all three management reads. Every response sets CSP `frame-ancestors 'none'` and `X-Frame-Options: DENY`, with one exception: the recipient page that a loopback client reads may be framed by its own origin, for the practice phone in the panel. The inbox stores up to 2,000 registrations for seven days and accepts up to 30 submission attempts per source address per minute. The GET endpoint accepts an exclusive UTC `since` timestamp from a previous `receivedAt` value. The [`kiosk server`](../test/kiosk.test.ts) tests cover replacement, invalid input and a forged forwarding header.
3. **Address check.** The phone and panel independently derive a [four-digit code](../test/address-code.test.ts) from the public key. The [phone](../src/recipient/main.ts) also checks the code returned by the kiosk. Compare the two screens before attesting. The short code catches a mix-up between people, not an attacker: different keys can share a code, and one that matches can be found in seconds. Scanning the QR from the recipient's screen takes the token from the phone itself instead of from the network. The page arrives over plain local HTTP, so the Wi-Fi should be one that the organisation runs and protects with a password.
   The same laptop serves the page that creates the key. An officer who serves a changed page could copy that key, and neither the phone nor the contract would notice. The organisation has to control the laptop's software. A recipient who is later online can [move](../src/recipient/move.ts) the money to a wallet of their own.
4. **Account check.** The [online page](../src/recipient/online.ts) queries Horizon for the recipient's own address. A missing account shows an unopened-account message and the code to quote to the officer. A successful lookup shows the balance and recent payments. A network error has its own message. While this page is visible, on the hosted site or opened from `localhost`, it repeats this lookup, every 5 seconds at first and every 30 seconds once nothing has changed for five minutes, so Horizon sees that address and the reader's network address. See the [`Horizon`](../test/recipient-online.test.ts) tests.
   The recipient's key is in this browser's `localStorage` under `farfield/v1`; the demo's second person has a separate record under `farfield/v1/second-person`, and the practice phone beside the panel has one under `farfield/v1/practice`, on the same origin as the panel. The practice record stays until the panel starts the next practice person or a new organisation. A tab that finds another tab's newer record there reloads instead of writing over it. See [recipient storage](../src/recipient/storage.ts) and its [tests](../test/recipient.test.ts).
5. **Key and recovery.** The recipient's browser generates the key locally. It saves the recovery words in [local storage](../src/recipient/storage.ts) under `farfield/v1` when available, with an in-memory fallback. On load, the page derives the address from the recovery words and checks it against the saved address, then verifies any saved registration token against that address and the USDC contract. Both recipient pages require backup confirmation. The private `FFB1:` card or its 12 words can restore spending authority on a new device or origin. The online page shows the derived address and code for confirmation before saving a restored key. The card also prints the account's Stellar secret key, derived from the same words, for import into a standard Stellar wallet; its QR still carries only the words. The online page shows the key and words again only after **Show secret key** and a confirmation, and hides them after 60 seconds. Keep all of them separate from the officer's registration QR. See [backup and storage tests](../test/recipient.test.ts) and the [`backup recovery`](../test/recipient-online.test.ts) tests.
6. **Move and XLM.** [Move](../src/recipient/move.ts) always sends the USDC amount the recipient enters and never an XLM amount of the recipient's choosing. It adds a fixed 0.01 XLM payment in the same transaction only when the destination has less than 0.005 spendable XLM and at least 0.02 XLM stays spendable on the recipient's account after that share and the 200-stroop fee for the two operations. That keeps enough for the recipient to move later tranches, and 0.01 XLM covers about 1,000 payments from the other wallet at the 100-stroop base fee. The 0.02 XLM threshold applies only to the fee share. A USDC-only payment can use the last 100 spendable stroops for its fee. The [balance calculation](../src/recipient/horizon.ts) subtracts reserves and selling liabilities using a base reserve of 0.5 XLM. Flow 5b of the [recorded run](EVIDENCE.md) checks transfers with and without the share on testnet. The [`Move`](../test/recipient-online.test.ts) tests cover the thresholds.

<!-- tx-links:start -->

[tx-opening]: https://stellar.expert/explorer/testnet/tx/95c41975ece6a5049d7aca47eed8b294d3a3669e61a7f5bf1644e1a4f1b9c190
[tx-rejection.g]: https://stellar.expert/explorer/testnet/tx/9fe53df5b656af680fcecdb524a343742139d604e2ee95dc775a9ca171d18449
[tx-rejection.h]: https://stellar.expert/explorer/testnet/tx/f6b2b84cdd3733eaedda2bfa387015b6e68289ff5d868a06b5dcb9a5e1986172
[tx-rejection.i]: https://stellar.expert/explorer/testnet/tx/f7b29d8a4be803e03afe1c608215de97639686c5f5c220ce7933e20719c763da
[tx-rejection.l]: https://stellar.expert/explorer/testnet/tx/dc92ecf93c55f5c12c3a8da78924b936433d2a6a6f8fc78f314a56ad58586739
[tx-rejection.d]: https://stellar.expert/explorer/testnet/tx/25c5aa365278053de141c7776b6be124cb1d7b6467c7d2c5bb03b0a2cfa1cfbb
[tx-rejection.e]: https://stellar.expert/explorer/testnet/tx/72ed39af9764909c49689c3be6b0ecd2401b40377df4018a8b04843b91247e13
[tx-rejection.f]: https://stellar.expert/explorer/testnet/tx/0dcb2c367e3dd9becb7984e9c33937f0850eec511f6f434e4fdbb515423ae3ba
[tx-rejection.c]: https://stellar.expert/explorer/testnet/tx/d95121c1fa7f33b398c48210c31bc1899f936f268dfb81589b78a78a2e49096c
[tx-rejection.b]: https://stellar.expert/explorer/testnet/tx/91aa1c46eb69c7deea8e24091333bbae9851e8a32c2cf003a3605800eb848e66
[tx-nextTranche]: https://stellar.expert/explorer/testnet/tx/4af5771915771fa9b6618f91ed8408205d6ed3c2e5a67f0a38f50f4e3eef1b6e
[tx-rejection.a]: https://stellar.expert/explorer/testnet/tx/e19793e1771d37c812673718d3033a87abb9446ea32f01e7c8152e641290fe98
[tx-rejection.j]: https://stellar.expert/explorer/testnet/tx/d0663dddd3c366cb65bb7693b94b3d2e3e748e72f0c58f120a5d31aa1583082b
[tx-rejection.k]: https://stellar.expert/explorer/testnet/tx/65e39596537977b479d386a64b27b8ea5ec00e42ab274182079cda42edba663c

<!-- tx-links:end -->
