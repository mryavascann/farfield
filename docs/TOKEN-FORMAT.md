# FF1 registration token

An FF1 token carries one recipient's signed permission to accept USDC on a classic Stellar account. The officer can reconstruct the full `SorobanAuthorizationEntry` from the token and the network passphrase.
The token omits the payment amount, sender, transaction sequence number, claim, officer and disburser contract. It grants no authority to transfer funds.

The [codec](../src/core/token.ts) and [authorisation builder](../src/core/trust-auth.ts) define this format. Farfield uses the [testnet settings](../src/core/network.ts) below.

| Setting | Value |
|---|---|
| Network passphrase | `Test SDF Network ; September 2015` |
| Circle TEST USDC issuer | `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` |
| USDC Stellar Asset Contract (SAC) | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |

## Binary layout

The payload is exactly **145 bytes**. Offsets start at zero. Ranges include both ends. Integers use big-endian byte order. There are no length prefixes or separators.

| Field | Bytes | Length | Value |
|---|---:|---:|---|
| Version | 0 | 1 | `0x01` |
| Network tag | 1–4 | 4 | First four bytes of SHA-256 of the UTF-8 network passphrase |
| Asset contract | 5–36 | 32 | Raw contract ID decoded from the SAC's `C…` address |
| Recipient | 37–68 | 32 | Raw Ed25519 public key decoded from the `G…` address |
| Nonce | 69–76 | 8 | Signed 64-bit integer, two's complement |
| Expiration | 77–80 | 4 | Unsigned 32-bit `signatureExpirationLedger` |
| Signature | 81–144 | 64 | Raw Ed25519 signature of the authorisation digest |

The two address fields exclude StrKey version and checksum bytes. The asset field identifies the contract. The issuer's public key is a separate value.

## Text and QR

Encode the entire payload with [RFC 4648 base32](../src/core/base32.ts), most significant bits first, using `ABCDEFGHIJKLMNOPQRSTUVWXYZ234567`.
Emit uppercase text without `=` padding or line breaks. Prepend the literal `FF1.` to the 232 base32 characters. The result is **236 characters**.

The [registration QR](../src/recipient/backup.ts) uses one alphanumeric segment with error correction M. Automatic sizing selects **version 9** (53 × 53 modules) for this string. The page adds a quiet zone of four modules on each side.
The kiosk's terminal QR contains a page URL. The phone's registration QR contains the token itself.

## Reconstruct and verify

1. Trim surrounding whitespace. Match `FF1.` case-insensitively. Decode the body accepting either ASCII letter case. Check length, version and the network tag in that order.
2. Encode bytes 5–36 with `StrKey.encodeContract` and bytes 37–68 with `StrKey.encodeEd25519PublicKey`. Convert those addresses to a contract `ScAddress` and an account `ScAddress` respectively.
3. Build the root `SorobanAuthorizedInvocation` as `sorobanAuthorizedFunctionTypeContractFn`. The call is `USDC_SAC.trust(recipient)`. Set `functionName` to `trust`, `args` to a single `scvAddress` containing the recipient and `subInvocations` to `[]`.
4. Build `SorobanAddressCredentials` with the recipient address, signed nonce and expiration from the payload. Set `signature` to an `scvVec` containing exactly one `scvMap` with the two entries below, in order.
5. Wrap the credentials with `sorobanCredentialsAddressV2`. Pair them with the root invocation in a `SorobanAuthorizationEntry`.
6. Use the full network passphrase to build the V2 preimage. Hash its XDR with SHA-256 and verify the 64-byte Ed25519 signature against that digest using the recipient key.
7. Check that the decoded contract equals the expected USDC SAC for this programme. Check expiry against the current ledger when available. The network enforces nonce use and expiry when it consumes the authorisation.

| Signature map key (`scvSymbol`) | Value (`scvBytes`) |
|---|---|
| `public_key` | Payload bytes 37–68 |
| `signature` | Payload bytes 81–144 |

The Stellar SDK computes the signed digest as follows.

```ts
const preimage = buildAuthorizationEntryPreimage(entry, validUntilLedger, networkPassphrase)
const digest = hash(preimage.toXdr())
const valid = Keypair.fromPublicKey(recipient).verify(digest, signature)
```

For independent implementations, encode the `HashIdPreimage` union with discriminant `envelopeTypeSorobanAuthorizationWithAddress` (10).
Its XDR arm contains, in order, the full 32-byte network ID, signed nonce, unsigned expiration ledger, credential `ScAddress` and root invocation.
The network ID is SHA-256 of the UTF-8 passphrase. The four-byte tag only supports an early network check.
The signature covers the digest of this XDR preimage. Neither the FF1 text nor the signature map enters the preimage.

## Decoder errors

`decodeRegistrationToken` raises the first applicable `TokenError` in this order.

| Code | Condition |
|---|---|
| `BAD_PREFIX` | Missing or different prefix |
| `BAD_ENCODING` | Invalid base32 character, padding, internal whitespace or invalid trailing bits |
| `BAD_LENGTH` | Decoded length differs from 145 bytes |
| `BAD_VERSION` | Version byte differs from 1 |
| `WRONG_NETWORK` | Network tag differs from the supplied passphrase's tag |
| `BAD_SIGNATURE` | Ed25519 verification fails for the reconstructed entry |

The [kiosk](../server/kiosk-server.ts) returns these codes with HTTP 400. A valid signature for a different SAC gives `WRONG_CONTRACT` there.
The [panel](../src/org/model.ts) checks the SAC separately and rejects `validUntilLedger <= currentLedger` when it has a ledger estimate.
An expired token can still pass the offline signature check. See [rejections 6c–6f](EVIDENCE.md#rejections-flow-6) for nonce reuse, address substitution, altered signature and expiry.

## Expiration ledger

The kiosk supplies its last synchronised ledger number and Unix time. It can reuse a saved reference when offline.
The online recipient page can [read a reference from Horizon](../src/recipient/online-registration.ts). Use Unix seconds for both timestamps.

```text
elapsed = max(0, nowUnixSeconds - referenceUnixSeconds)
estimatedLedger = min(4294967295, referenceLedger + floor(elapsed / 5))
validUntilLedger = min(estimatedLedger + validityDays * 17280, referenceLedger + 3110400, 4294967295)
```

The [estimator](../src/core/expiry.ts) defaults to five seconds per ledger and 17,280 ledgers per day. It accepts integer validity periods from 1 through 150 days.
The [recipient page](../src/recipient/registration.ts) requests 90 days, or 1,555,200 ledgers, subject to both caps. The recorded testnet lifetime limit is 3,110,400 ledgers.
Use a positive expiration that fits a `u32`. The signed deadline is a ledger number, so the wall-clock duration is approximate.

## Four-digit address code

[Hash the raw 32-byte recipient public key](../src/core/address-code.ts) with SHA-256. Read the first two digest bytes as an unsigned big-endian integer.
Take the remainder modulo 10,000 and pad on the left with zeroes to four decimal digits. The [all-zero key](../test/address-code.test.ts) gives `6216`.
Both screens derive this comparison code locally. It occupies no token bytes and does not authenticate a person's identity.

## Private backup card

The [backup QR](../src/recipient/backup.ts) contains `FFB1:` immediately followed by 12 uppercase English BIP-39 words separated by single ASCII spaces.
The card shows the words, the address code and the account's Stellar secret key (`S…`, in two lines) separately. The QR content is unchanged: it carries only the words. The secret key lets the recipient import the account into a standard Stellar wallet. Only the registration QR goes to the officer. Anyone with the backup can reconstruct the signing key.

For recovery, trim the input, remove the optional case-insensitive `FFB1:` prefix, lowercase the words and collapse whitespace to single spaces.
Require exactly 12 words and a valid English BIP-39 checksum. The page uses an empty BIP-39 passphrase, a 64-byte seed and [SLIP-0010 Ed25519 derivation](../src/core/mnemonic.ts) at the SEP-5 path `m/44'/148'/0'`.

## Issue a token from another wallet

1. Select the intended network and USDC SAC. Use a single Ed25519 account key controlled by the recipient. Farfield generates 128 bits of entropy for its 12-word backup and derives account zero.
2. Generate eight random bytes with a cryptographically secure generator. Interpret them as a signed big-endian `i64`. Preserve all 64 bits, including negative values.
3. Calculate the expiration ledger. Construct the root and V2 credentials above using `signatureExpirationLedger = 0` and `signature = scvVoid()` as initial values.
4. Call `authorizeEntry(unsignedEntry, keypair, validUntilLedger, networkPassphrase)` or sign the V2 digest and populate the expiration and signature vector yourself.
5. Pass the signed entry and passphrase to `encodeRegistrationToken` or write the seven fields above. Encode the text and display the QR and address code.
6. Decode the result with the expected network and compare the rebuilt entry's XDR byte for byte with the signed entry. The [codec tests](../test/token.test.ts) exercise this round trip and malformed inputs.

### Reproducible test vector

The QR test uses an Ed25519 seed of 32 bytes each equal to decimal 42, nonce `-42` and expiration ledger `1234567` with the testnet settings above.
Use this public fixture only for tests. Its expiration is historical.

| Check | Expected value |
|---|---|
| Network tag, hex | `cee0302d` |
| Recipient | `GAMX62ZD4FWIKMWGVPEDR6WNL2TYTPQMO2ZJEAZUAON7VCZ5G2GWDF7W` |
| Address code | `6592` |
| Signed digest, hex | `039cffa4e856a6f1ee34b8882bbf2efe8ec352fe901e7c9056ccde5c9bdff7bc` |

```text
FF1.AHHOAMBNKBC42XWAOKNHND6VVUBFAWCS35HQFDOOQMHFVRJCBG5EQSB3F4ARS73LEPQWZBJSY2V4QOH2ZVPKPCN6BR3LFEQDGQBZX6ULHU3I2YP77777777777LAAEWWQ7W4VY64WJ4V2XUORQ4L7RSWA3G632Z4FFF4CJVDICHNLT2EJC4QMHAY7JVYQBZGRMR7BAOUU6PLVIF2YZTZ2S25KYCNWCR4CFGEC7ID
```
