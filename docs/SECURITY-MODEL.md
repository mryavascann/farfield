# Farfield security model

For a new classic account, three people make distinct decisions. The recipient accepts USDC, a field officer links the address to a claim, and the programme manager approves payment. The organisation decides who qualifies and supplies the device that serves the registration page.

The [disburser](../contracts/disburser/src/lib.rs) enforces the programme rules. Stellar and its asset contracts enforce account authorisation and transfers. The [recorded testnet run](EVIDENCE.md) lists the successful transactions and the reasons for each rejection.

## Three signatures for a new account

1. **Recipient.** The phone signs a V2 Soroban authorisation for `USDC_SAC.trust(recipient)`, with no subcalls. The disburser first sends XLM to create the account. When the USDC Stellar Asset Contract (SAC) creates the trustline it requires the recipient's authorisation. The disburser then transfers USDC. The recipient's signature covers no amount, sender, claim or disburser. It cannot authorise spending. See the [scope test](../contracts/disburser/src/test.rs#L169), [opening transaction](https://stellar.expert/explorer/testnet/tx/8ec51969065aa19139f48d0bdbdf03c0d88be1d0aa65a1dd23673f7e9a9a4b21) and [FF1 format](TOKEN-FORMAT.md).
2. **Officer.** Each opening carries an officer's 32-byte public key and 64-byte Ed25519 signature. The disburser looks up that key, checks that it is active and verifies the signature over the claim and recipient in the network and contract context below. Testnet rejected an [unknown officer](https://stellar.expert/explorer/testnet/tx/6ba9e6c60881ce6a0487233d4340459b85f8aa4ee5a1675975c2f4561694d992), a [disabled officer](https://stellar.expert/explorer/testnet/tx/6b0f4ed82a7d74b21bf6bdeb784d7d0eb2356748d6ab3b349c834fc0931e50da) and a [different signing key](https://stellar.expert/explorer/testnet/tx/0dd966af688d2dfdc66489633e491e957bd51d25ef52bf2c71afd22d01030df2).
3. **Programme manager.** The configured administrator authorises `open_and_pay` including its amounts and recipients. The contract calls `require_auth` on the admin address. One authorisation can cover the whole batch. See the [batch test](../contracts/disburser/src/test.rs#L208) and [failed non-admin call](https://stellar.expert/explorer/testnet/tx/0bcaf542587b61c6e5ae04a9459bbf8ac7329ff17532e027bdd15cda2049c25e).

The [client](../src/core/disburser.ts) can use a separate sender to sign the transaction envelope and pay the network fee. In flow 2 that sender submitted two Soroban authorisations, one from the admin and one from the recipient. The officer's signature travelled inside the opening data.

**Recipient replay protection.** Stellar checks the signed invocation, address, nonce and expiration when the SAC requests authorisation. The network refused [another recipient's token](https://stellar.expert/explorer/testnet/tx/31e9dce4fb9064dec16b34cf12e5ed25970b3d0da3709aeb3854638db7b66443), a [changed signature](https://stellar.expert/explorer/testnet/tx/e4bc175d1bc76615775e5f8e3b2c29d3ec2408ed0b833331b0959cfb067fb5a0) and an [expired signature](https://stellar.expert/explorer/testnet/tx/37e5c6c0a97c7d1a3516c04a18003d30a7982c03d47d8115749b3d0e1c06b670).
In [flow 6c](https://stellar.expert/explorer/testnet/tx/a0d389447c5d40a58283b77f288d0e81164ece45043c06181f96398ec1257b9d), the recipient had returned the balance and removed the trustline. Recreating it with the old token failed because Stellar had already consumed that nonce.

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

- **One current recipient per claim.** A successful opening records the recipient, officer, tranche count, total paid and `bound = true`. A second opening for a bound `claim_id` fails with [`ClaimAlreadyBound`](https://stellar.expert/explorer/testnet/tx/b70395e9b3450bd4ba725350ac5039794edda87fe3c40e51f2f3e6df253288ef). Uniqueness applies to the claim ID. The contract does not enforce a one-to-one mapping from addresses to people.
- **Consecutive payments.** The first opening records tranche 1. For a bound claim, `pay_tranche` pays the stored recipient and requires `tranche == tranches_paid + 1`. Only admin authorisation is needed. See [tranche 2](https://stellar.expert/explorer/testnet/tx/5242792464e9705ca9c901a18759a97e77fce10ef251ac11eb3090fa9e403fa4), [rejected repeat](https://stellar.expert/explorer/testnet/tx/d67d34d0de3f37fd6faf7c12b96167526450b5741d89c009a908fc122882c279) and the [gap test](../contracts/disburser/src/test.rs#L273).
- **Daily officer cap.** The counter key combines the officer public key with `floor(ledger timestamp / 86400)`. A day is 86,400 seconds, starting at midnight UTC. Each opening or rebinding uses one slot. The third opening [failed at a cap of two](https://stellar.expert/explorer/testnet/tx/2239a64e5278efaef84d4125fcbaf52fdf4379716acb9577315ba24ee1bd5ce2). [The next UTC day](../contracts/disburser/src/test.rs#L387) has a new counter. [Updating or reactivating an officer](../contracts/disburser/src/test.rs#L735) preserves that day's usage.
- **First tranche cap.** Every `open_and_pay` amount must be positive and at most `first_tranche_cap`, including on rebinding. [The demo sets 250 USDC](../src/core/org-setup.ts). [251 USDC failed](https://stellar.expert/explorer/testnet/tx/5b156a7d8fcd11cd6e91780ce9bc003e0b9106da300d597a71732b2d0c65a80c). The [boundary test](../contracts/disburser/src/test.rs#L400) accepts the exact cap. Later `pay_tranche` amounts must be positive and are outside this opening cap.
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
5. **Key and recovery.** The recipient's browser generates the key locally. It saves the recovery words in [local storage](../src/recipient/storage.ts) under `farfield/v1` when available, with an in-memory fallback. The offline registration screen requires backup confirmation. The private `FFB1:` card or its 12 words can restore spending authority on a new device or origin. Keep them separate from the officer's registration QR. See [backup and storage tests](../test/recipient.test.ts) and [recovery tests](../test/recipient-online.test.ts#L44).
