# Farfield security model

For a new classic account, three people make distinct decisions. The recipient accepts USDC, a field officer links the address to a claim, and the programme manager approves payment. The organisation decides who qualifies and supplies the device that serves the registration page.

The [disburser](../contracts/disburser/src/lib.rs) enforces the programme rules. Stellar and its asset contracts enforce account authorisation and transfers. The [recorded testnet run](EVIDENCE.md) lists the successful transactions and the reasons for each rejection.

## Three signatures for a new account

1. **Recipient.** The phone signs a V2 Soroban authorisation for `USDC_SAC.trust(recipient)`, with no subcalls. The disburser first sends XLM to create the account. When the USDC Stellar Asset Contract (SAC) creates the trustline it requires the recipient's authorisation. The disburser then transfers USDC. The recipient's signature covers no amount, sender, claim or disburser. It cannot authorise spending. See the [scope test](../contracts/disburser/src/test.rs#L169), [opening transaction](https://stellar.expert/explorer/testnet/tx/f46edc2600f40ceba34ee69850bdd8e60f95c911e63b76d71d9c3ae0f685a53e) and [FF1 format](TOKEN-FORMAT.md).
2. **Officer.** Each opening carries an officer's 32-byte public key and 64-byte Ed25519 signature. The disburser looks up that key, checks that it is active and verifies the signature over the claim and recipient in the network and contract context below. Testnet rejected an [unknown officer](https://stellar.expert/explorer/testnet/tx/709bbe34fd7bd2e0a75a205f490dd9f97398d1bcf0cd6fbca41f04c96aa9bcb7), a [disabled officer](https://stellar.expert/explorer/testnet/tx/53b570851571a371f9b73d936561bfe6b19db3d92d24ea153babe6eec26c1543) and a [different signing key](https://stellar.expert/explorer/testnet/tx/bd9d262ecdb490e079ee5cb916cd1f7ab89d01b9608c36712766dd7a28b44420).
3. **Programme manager.** The configured administrator authorises `open_and_pay` including its amounts and recipients. The contract calls `require_auth` on the admin address. One authorisation can cover the whole batch. See the [batch test](../contracts/disburser/src/test.rs#L208) and [failed non-admin call](https://stellar.expert/explorer/testnet/tx/6e26cb806614c691386881ede7a8550103346ac99cb5d6157071a3534906cd00).

The [client](../src/core/disburser.ts) can use a separate sender to sign the transaction envelope and pay the network fee. In flow 2 that sender submitted two Soroban authorisations, one from the admin and one from the recipient. The officer's signature travelled inside the opening data.

**Recipient replay protection.** Stellar checks the signed invocation, address, nonce and expiration when the SAC requests authorisation. The network refused [another recipient's token](https://stellar.expert/explorer/testnet/tx/e24c00d5a52bbca9db71b58a6988efb83bc328a331ecc8c74c8df05ee0adb3d3), a [changed signature](https://stellar.expert/explorer/testnet/tx/6bdc51f28ee7f6f1eacb272731607d7a1f123e44086819cc7fea096a35517f2a) and an [expired signature](https://stellar.expert/explorer/testnet/tx/5ed544b4b6f4ee8d8543c013b38f83e70b54b620b8703d0dabf44e3b175ba52a).
In [flow 6c](https://stellar.expert/explorer/testnet/tx/d155204afc958af53cce8568ddd64c11e21b84d89aad6185b2dcb86677b5341e), the recipient had returned the balance and removed the trustline. Recreating it with the old token failed because Stellar had already consumed that nonce.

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

The [shared vector](../contracts/disburser/test-vectors/attestation.json) gives the exact expected `payload_hex`. The [Rust test](../contracts/disburser/src/test.rs#L633) and [TypeScript tests](../test/attestation.test.ts) check the bytes. The latter also change the recipient, claim, contract and network independently and verify that each change invalidates the signature.

## What the contract enforces

- **One current recipient per claim.** A successful opening records the recipient, officer, tranche count, total paid and `bound = true`. A second opening for a bound `claim_id` fails with [`ClaimAlreadyBound`](https://stellar.expert/explorer/testnet/tx/0e807864777c0d7bcd71138a31b00b96a47169edd90585f5a6b426bd257c3d51). Uniqueness applies to the claim ID. The contract does not enforce a one-to-one mapping from addresses to people.
- **Consecutive payments.** The first opening records tranche 1. For a bound claim, `pay_tranche` pays the stored recipient and requires `tranche == tranches_paid + 1`. Only admin authorisation is needed. See [tranche 2](https://stellar.expert/explorer/testnet/tx/cca9fd157d22cd192a063d0d4096c4799451f4acad1809e2708e8f243b5c4317), [rejected repeat](https://stellar.expert/explorer/testnet/tx/9d02eac3391fc0ab43692455835a74f39ac96935afe2ff75bb808e6e827c2032) and the [gap test](../contracts/disburser/src/test.rs#L273).
- **Daily officer cap.** The counter key combines the officer public key with `floor(ledger timestamp / 86400)`. A day is 86,400 seconds, starting at midnight UTC. Each opening or rebinding uses one slot. The third opening [failed at a cap of two](https://stellar.expert/explorer/testnet/tx/81aed07e888434958b033219a46e1ce611d18dadda1ecbf6cc50cbf5350df50c). [The next UTC day](../contracts/disburser/src/test.rs#L387) has a new counter. [Updating or reactivating an officer](../contracts/disburser/src/test.rs#L735) preserves that day's usage.
- **First tranche cap.** Every `open_and_pay` amount must be positive and at most `first_tranche_cap`, including on rebinding. [The demo sets 250 USDC](../src/core/org-setup.ts). [251 USDC failed](https://stellar.expert/explorer/testnet/tx/ab0d72a23dca1ba0b37e750c6e4da8ecf6386db1b9d3e9a888a02a4e566ca6be). The [boundary test](../contracts/disburser/src/test.rs#L400) accepts the exact cap. Later `pay_tranche` amounts must be positive and are outside this opening cap.
- **Atomic batches.** Both payment methods reject empty batches. If an item fails, earlier items in that transaction roll back, including transfers, claim updates and quota use. See the [duplicate opening](../contracts/disburser/src/test.rs#L241), [bad second payment](../contracts/disburser/src/test.rs#L304) and [overflow](../contracts/disburser/src/test.rs#L716) tests.
- **Admin powers.** The deployer sets the admin, asset contracts, opening XLM and cap. The admin controls `set_officer`, `open_and_pay`, `pay_tranche`, `unbind` and `withdraw`. Withdrawal moves a positive amount of either configured asset from the contract's own balance to an address chosen by the admin. See the [authorisation tests](../contracts/disburser/src/test.rs#L544), [withdrawal test](../contracts/disburser/src/test.rs#L471) and [configuration test](../contracts/disburser/src/test.rs#L602).

## Unbinding and rebinding

`unbind` requires admin approval. It sets `bound` to false and keeps the previous address, officer, payment count and total. It moves no funds. While the claim is unbound, another `unbind` or a `pay_tranche` call fails.
A new `open_and_pay` can bind it again. That call sends the configured XLM and a new USDC payment, updates the recipient and officer, and increments the existing count and total.
In the [rebinding test](../contracts/disburser/src/test.rs#L428), the first address keeps payments 1 and 2. The new address gets payments 3 and 4.

**An earlier officer attestation remains valid after `unbind` for the same claim and recipient** on the same network and disburser. Its signed bytes contain no binding counter or expiration. A different recipient needs a matching attestation. The officer must still be active and both opening limits still apply. The admin must authorise the new call.

If the USDC trustline already exists, the SAC skips recipient authorisation. The Rust test [`admin_alone_cannot_create_a_trustline_but_can_rebind_an_existing_one`](../contracts/disburser/src/test.rs#L683) reuses the original signed officer data with admin authorisation alone after unbinding.
This case does not consume a second recipient signature. If a trustline must be created again, the spent nonce in flow 6c cannot be used for that purpose.

## What the organisation is trusted for

- **Eligibility and identity.** The organisation maintains its beneficiary list and checks who presents each address. The officer attests to that pairing. The manager chooses the amount, controls the programme funds and decides when to release a binding. A signature establishes which key approved a pairing. Matching the person to the programme record remains a field check.
- **Reference data.** The [panel](../src/org/model.ts) trims the beneficiary reference and collapses whitespace. It keeps the reference and programme salt in browser storage. The [claim function](../src/core/claim.ts) computes `claim_id = SHA-256(UTF-8(programSalt + "\x1f" + beneficiaryRef))`. The separator is one byte, `0x1f`. [Tests](../test/claim.test.ts) check the digest and field separation.
- **Public data.** The panel sends the 32-byte digest to the contract and keeps names, phone numbers and the original reference out of the transaction. The contract accepts a 32-byte identifier and cannot verify how it was derived. Addresses, officer keys, payment amounts and the claim's payment history remain public. See [claim and event fields](../contracts/disburser/src/types.rs) and the [recorded claim test](../contracts/disburser/src/test.rs#L169).
- **Demo keys.** The panel keeps the admin, officer and sender keys together in browser `localStorage` under `farfield-org/v1`. The two roles share a browser in this demo. The organisation controls that browser and the device serving the page. See [panel storage](../src/org/main.ts) and [state tests](../test/org-panel.test.ts).

## Field server and recipient checks

1. **Page delivery.** The organisation's kiosk serves the recipient page over local HTTP. The recipient relies on the organisation to supply the intended page and settings. For network clients the response uses `connect-src 'self'`. Loopback pages can also call the configured testnet services. See the [server](../server/kiosk-server.ts) and [policy tests](../test/kiosk.test.ts#L174).
2. **Registration inbox.** The offline page posts only the FF1 token to `/api/registrations`. The server verifies its signature and SAC, then stores the token, address, code, expiration and receipt time. Only loopback clients can read the inbox, organisation panel or Wasm. The check uses the socket's remote address. [Kiosk tests](../test/kiosk.test.ts#L89) cover replacement, invalid input and a forged forwarding header.
3. **Address check.** The phone and panel independently derive a [four-digit code](../test/address-code.test.ts) from the public key. The [phone](../src/recipient/main.ts) also checks the code returned by the kiosk. Compare the two screens before attesting. The short code helps catch a mix-up. Different keys can share a code.
4. **Account check.** The [online page](../src/recipient/online.ts) queries Horizon for the recipient's own address. A missing account shows an unopened-account message and the code to quote to the officer. A successful lookup shows the balance and recent payments. A network error has its own message. See the [Horizon tests](../test/recipient-online.test.ts#L93).
5. **Key and recovery.** The recipient's browser generates the key locally. It saves the recovery words in [local storage](../src/recipient/storage.ts) under `farfield/v1` when available, with an in-memory fallback. The offline registration screen requires backup confirmation. The private `FFB1:` card or its 12 words can restore spending authority on a new device or origin. The card also prints the account's Stellar secret key, derived from the same words, for import into a standard Stellar wallet; its QR still carries only the words. The online page shows the key and words again only after **Show secret key** and a confirmation, and hides them after 60 seconds. Keep all of them separate from the officer's registration QR. See [backup and storage tests](../test/recipient.test.ts) and [recovery tests](../test/recipient-online.test.ts#L44).
6. **Move and XLM.** [Move](../src/recipient/move.ts) always sends the USDC amount the recipient enters and never an XLM amount of the recipient's choosing. It adds a fixed 0.01 XLM payment in the same transaction only when the destination has less than 0.005 spendable XLM and at least 0.02 XLM stays spendable on the recipient's account after that share and the 200-stroop fee. The recipient's XLM balance therefore cannot be emptied through Move, and the reserve is never touched. Flow 5b of the [recorded run](EVIDENCE.md) checks both cases on testnet; the [online tests](../test/recipient-online.test.ts#L187) cover the thresholds.
