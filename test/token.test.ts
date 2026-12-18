import { describe, expect, it } from 'vitest';
import { Address, hash, Keypair, scValToNative, StrKey, xdr } from '@stellar/stellar-sdk/base';
import qrcode from 'qrcode-generator';
import jsQR from 'jsqr';
import { qrToRgba } from '../scripts/insecure-context/checks';
import { base32Decode, base32Encode } from '../src/core/base32';
import { TESTNET, USDC } from '../src/core/network';
import { decodeRegistrationToken, describeToken, encodeRegistrationToken } from '../src/core/token';
import { buildTrustAuthEntry, randomNonce, signTrustAuthorization } from '../src/core/trust-auth';

const PASSPHRASE = TESTNET.networkPassphrase;
const LEDGER = 1_234_567;
const OTHER_NETWORK = 'Public Global Stellar Network ; September 2015';

async function signed(nonce = -42n, recipient = Keypair.random(), validUntilLedger = LEDGER) {
  const entry = await signTrustAuthorization({
    recipient, usdcSac: USDC.sac, nonce, validUntilLedger, networkPassphrase: PASSPHRASE,
  });
  return { entry, recipient: recipient.publicKey(), nonce, validUntilLedger };
}

async function expectRoundTrip(sample: Awaited<ReturnType<typeof signed>>) {
  const text = encodeRegistrationToken(sample.entry, PASSPHRASE);
  expect(text).toHaveLength(236);
  expect(text).toMatch(/^SP1\.[0-9A-Z.]+$/);

  const decoded = decodeRegistrationToken(text, PASSPHRASE);
  expect(decoded).toMatchObject({
    recipient: sample.recipient,
    usdcSac: USDC.sac,
    nonce: sample.nonce,
    validUntilLedger: sample.validUntilLedger,
  });
  expect(decoded.entry.toXdr()).toEqual(sample.entry.toXdr());
}

function changeByte(text: string, offset: number): string {
  const bytes = base32Decode(text.slice(4));
  bytes[offset] = bytes[offset]! ^ 1;
  return 'SP1.' + base32Encode(bytes);
}

describe('SP1 registration tokens', () => {
  it('round-trips twenty random keys and nonces with byte-for-byte XDR equality', async () => {
    for (let i = 0; i < 20; i++) {
      await expectRoundTrip(await signed(randomNonce()));
    }
  });

  it.each([-42n, -(1n << 63n), (1n << 63n) - 1n])('round-trips signed i64 nonce %s', async (nonce) => {
    await expectRoundTrip(await signed(nonce, Keypair.random(), 0xffff_ffff));
  });

  it('writes the specified bytes at the specified offsets in big-endian order', async () => {
    const { entry, recipient } = await signed(-0x0102030405060708n, Keypair.random(), 0xfedcba98);
    const text = encodeRegistrationToken(entry, PASSPHRASE);
    const bytes = base32Decode(text.slice(4));
    expect(bytes).toHaveLength(145);
    expect(bytes[0]).toBe(1);
    expect(bytes.slice(1, 5)).toEqual(hash(PASSPHRASE).slice(0, 4));
    expect(bytes.slice(5, 37)).toEqual(StrKey.decodeContract(USDC.sac));
    expect(bytes.slice(37, 69)).toEqual(StrKey.decodeEd25519PublicKey(recipient));
    expect(Array.from(bytes.slice(69, 81))).toEqual([
      0xfe, 0xfd, 0xfc, 0xfb, 0xfa, 0xf9, 0xf8, 0xf8, 0xfe, 0xdc, 0xba, 0x98,
    ]);
    if (entry.credentials.type !== 'sorobanCredentialsAddressV2') throw new Error('Expected V2 credentials');
    const signature = scValToNative(entry.credentials.addressV2.signature) as { signature: Uint8Array }[];
    expect(bytes.slice(81)).toEqual(signature[0]!.signature);
  });

  it('accepts lowercase tokens surrounded by whitespace and describes only the trust operation', async () => {
    const { entry, nonce, recipient } = await signed();
    const text = encodeRegistrationToken(entry, PASSPHRASE);
    const decoded = decodeRegistrationToken(' \t' + text.toLowerCase() + '\n ', PASSPHRASE);
    expect(decoded.entry.toXdr()).toEqual(entry.toXdr());
    expect(describeToken(decoded)).toEqual({
      signs: 'trust',
      contract: USDC.sac,
      recipient,
      validUntilLedger: LEDGER,
      nonce,
      amount: null,
      sender: null,
      organisationContract: null,
    });
  });

  it.each([
    ['version', 0, 'BAD_VERSION'],
    ['network', 1, 'WRONG_NETWORK'],
    ['contract', 5, 'BAD_SIGNATURE'],
    ['recipient', 37, 'BAD_SIGNATURE'],
    ['nonce', 69, 'BAD_SIGNATURE'],
    ['expiry ledger', 77, 'BAD_SIGNATURE'],
    ['signature', 81, 'BAD_SIGNATURE'],
  ])('rejects a corrupted %s byte at offset %i with %s', async (_field, offset, code) => {
    const { entry } = await signed();
    const text = encodeRegistrationToken(entry, PASSPHRASE);
    expect(() => decodeRegistrationToken(changeByte(text, offset), PASSPHRASE)).toThrow(
      expect.objectContaining({ code }),
    );
  });

  it('checks the prefix, encoding, length, version, network, and signature in that order', async () => {
    const bytes = new Uint8Array(145);
    const invalidVersion = base32Encode(bytes);
    expect(() => decodeRegistrationToken('AM2.' + invalidVersion + '!', PASSPHRASE))
      .toThrow(expect.objectContaining({ code: 'BAD_PREFIX' }));
    expect(() => decodeRegistrationToken('SP1.!', PASSPHRASE))
      .toThrow(expect.objectContaining({ code: 'BAD_ENCODING' }));
    expect(() => decodeRegistrationToken('SP1.' + base32Encode(bytes.slice(1)), PASSPHRASE))
      .toThrow(expect.objectContaining({ code: 'BAD_LENGTH' }));
    expect(() => decodeRegistrationToken('SP1.' + invalidVersion, PASSPHRASE))
      .toThrow(expect.objectContaining({ code: 'BAD_VERSION' }));
    bytes[0] = 1;
    expect(() => decodeRegistrationToken('SP1.' + base32Encode(bytes), PASSPHRASE))
      .toThrow(expect.objectContaining({ code: 'WRONG_NETWORK' }));
    bytes.set(hash(PASSPHRASE).slice(0, 4), 1);
    expect(() => decodeRegistrationToken('SP1.' + base32Encode(bytes), PASSPHRASE))
      .toThrow(expect.objectContaining({ code: 'BAD_SIGNATURE' }));
  });

  it('rejects another network passphrase', async () => {
    const { entry } = await signed();
    const text = encodeRegistrationToken(entry, PASSPHRASE);
    expect(() => decodeRegistrationToken(text, OTHER_NETWORK))
      .toThrow(expect.objectContaining({ code: 'WRONG_NETWORK' }));
  });

  it('encodes and scans an alphanumeric QR code at error correction M within version 10', async () => {
    const recipient = Keypair.fromRawEd25519Seed(new Uint8Array(32).fill(42));
    const { entry } = await signed(-42n, recipient);
    const text = encodeRegistrationToken(entry, PASSPHRASE);
    const qr = qrcode(0, 'M');
    qr.addData(text, 'Alphanumeric');
    qr.make();
    const modules = qr.getModuleCount();
    const version = (modules - 17) / 4;
    console.info(`SP1 QR version ${version} (${modules}x${modules} modules)`);
    expect(version).toBeLessThanOrEqual(10);
    const { data, width, height } = qrToRgba(qr);
    const scanned = jsQR(data, width, height);
    expect(scanned?.data).toBe(text);
    expect(scanned?.version).toBe(version);
    expect(scanned?.chunks.map(({ type }) => type)).toEqual(['alphanumeric']);
  });
});

describe('SP1 registration token input validation', () => {
  it('rejects legacy credentials and a contract address used as the recipient', async () => {
    const { entry } = await signed();
    const { credentials, rootInvocation } = entry;
    if (credentials.type !== 'sorobanCredentialsAddressV2') throw new Error('Expected V2 credentials');
    const legacy = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(credentials.addressV2),
      rootInvocation,
    });
    const contractRecipient = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(new xdr.SorobanAddressCredentials({
        ...credentials.addressV2,
        address: Address.fromString(USDC.sac).toScAddress(),
      })),
      rootInvocation,
    });
    expect(() => encodeRegistrationToken(legacy, PASSPHRASE)).toThrow(/V2/i);
    expect(() => encodeRegistrationToken(contractRecipient, PASSPHRASE)).toThrow(/recipient|account/i);
  });

  it('rejects changes to the function, contract type, argument, and sub-invocations', async () => {
    const { entry, recipient } = await signed();
    const { credentials, rootInvocation } = entry;
    const fn = rootInvocation.function;
    if (fn.type !== 'sorobanAuthorizedFunctionTypeContractFn') throw new Error('Expected contract invocation');
    const { contractAddress, functionName, args } = fn.contractFn;
    const withCall = (changes: Partial<ConstructorParameters<typeof xdr.InvokeContractArgs>[0]>) => (
      new xdr.SorobanAuthorizationEntry({
        credentials,
        rootInvocation: new xdr.SorobanAuthorizedInvocation({
          function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
            new xdr.InvokeContractArgs({ contractAddress, functionName, args, ...changes }),
          ),
          subInvocations: [],
        }),
      })
    );
    const withSubcall = new xdr.SorobanAuthorizationEntry({
      credentials,
      rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: fn, subInvocations: [rootInvocation] }),
    });
    for (const invalid of [
      withCall({ functionName: 'transfer' }),
      withCall({ contractAddress: Address.fromString(recipient).toScAddress() }),
      withCall({ args: [] }),
      withCall({ args: [...args, args[0]!] }),
      withCall({ args: [xdr.ScVal.scvSymbol(recipient.slice(0, 4))] }),
      withCall({ args: [Address.fromString(USDC.issuer).toScVal()] }),
      withSubcall,
    ]) {
      expect(() => encodeRegistrationToken(invalid, PASSPHRASE)).toThrow(/trust|contract|invocation/i);
    }
  });

  it('rejects unsigned, multisignature, reordered, and mismatched signature values', async () => {
    const { entry, recipient, nonce } = await signed();
    const { credentials, rootInvocation } = entry;
    if (credentials.type !== 'sorobanCredentialsAddressV2') throw new Error('Expected V2 credentials');
    const signature = credentials.addressV2.signature;
    const element = signature.type === 'scvVec' ? signature.vec?.[0] : undefined;
    if (element?.type !== 'scvMap' || !element.map) {
      throw new Error('Expected a vector containing a signature map');
    }
    const [publicKey, signatureBytes] = element.map;
    const wrongKey = new xdr.ScMapEntry({
      key: publicKey!.key,
      val: xdr.ScVal.scvBytes(StrKey.decodeEd25519PublicKey(USDC.issuer)),
    });
    const withSignature = (value: xdr.ScVal) => new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(new xdr.SorobanAddressCredentials({
        ...credentials.addressV2,
        signature: value,
      })),
      rootInvocation,
    });
    for (const invalid of [
      buildTrustAuthEntry(recipient, USDC.sac, nonce),
      withSignature(xdr.ScVal.scvVec([element, element])),
      withSignature(xdr.ScVal.scvVec([xdr.ScVal.scvMap([signatureBytes!, publicKey!])])),
      withSignature(xdr.ScVal.scvVec([xdr.ScVal.scvMap([wrongKey, signatureBytes!])])),
    ]) {
      expect(() => encodeRegistrationToken(invalid, PASSPHRASE)).toThrow(/signature/i);
    }
  });
});
