/**
 * The checks the insecure-context page runs. Shared by the browser page and a Node test.
 * Uses only the core modules that will run on the recipient's phone.
 * Makes no network requests; `installNetworkGuard` counts any attempt.
 */
import qrcode from 'qrcode-generator';
import jsQR from 'jsqr';
import vectors from '../../test/fixtures/sep5-vectors.json';
import { generateMnemonic, isValidMnemonic, keypairFromMnemonic } from '../../src/core/mnemonic';
import { TESTNET, USDC } from '../../src/core/network';
import { encodeAuthEntry, randomNonce, signTrustAuthorization, summarizeAuthEntry } from '../../src/core/trust-auth';

/** Fixed fake ledger: the phone is offline and cannot know the real one. */
export const FAKE_LEDGER = 1_000_000;

export interface StepResult {
  name: string;
  ok: boolean;
  ms: number;
  detail: string;
}

export interface CheckReport {
  pass: boolean;
  isSecureContext: boolean | 'n/a';
  cryptoSubtle: string;
  getRandomValues: string;
  networkAttempts: string[];
  steps: StepResult[];
  /** The signed entry (base64), for drawing the QR code on the page. */
  authEntryBase64?: string;
}

export interface NetworkGuard {
  attempts: string[];
  restore(): void;
}

/** Replace fetch / XMLHttpRequest / WebSocket / sendBeacon with recorders that refuse. */
export function installNetworkGuard(): NetworkGuard {
  const g = globalThis as Record<string, unknown>;
  const attempts: string[] = [];
  const saved: Array<[string, unknown]> = [];
  const block = (name: string) => {
    if (!(name in g)) return;
    saved.push([name, g[name]]);
    g[name] = function blocked(...args: unknown[]) {
      attempts.push(`${name}(${String(args[0]).slice(0, 80)})`);
      throw new Error(`network access blocked: ${name}`);
    };
  };
  ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'].forEach(block);
  const nav = g.navigator as { sendBeacon?: unknown } | undefined;
  let savedBeacon: unknown;
  if (nav && typeof nav.sendBeacon === 'function') {
    savedBeacon = nav.sendBeacon;
    nav.sendBeacon = (url: unknown) => {
      attempts.push(`sendBeacon(${String(url)})`);
      return false;
    };
  }
  return {
    attempts,
    restore() {
      for (const [name, value] of saved) g[name] = value;
      if (nav && savedBeacon) nav.sendBeacon = savedBeacon;
    },
  };
}

const now = () => globalThis.performance.now();

async function step(name: string, steps: StepResult[], fn: () => string | Promise<string>): Promise<void> {
  const t0 = now();
  try {
    const detail = await fn();
    steps.push({ name, ok: true, ms: now() - t0, detail });
  } catch (e) {
    steps.push({ name, ok: false, ms: now() - t0, detail: e instanceof Error ? e.message : String(e) });
  }
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

/** Render a QR matrix into RGBA pixels (what a camera frame would give jsQR). */
export function qrToRgba(qr: { getModuleCount(): number; isDark(r: number, c: number): boolean }, scale = 4, margin = 4) {
  const n = qr.getModuleCount();
  const size = (n + margin * 2) * scale;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      if (!qr.isDark(r, c)) continue;
      for (let y = 0; y < scale; y++)
        for (let x = 0; x < scale; x++) {
          const i = (((r + margin) * scale + y) * size + (c + margin) * scale + x) * 4;
          data[i] = data[i + 1] = data[i + 2] = 0;
        }
    }
  return { data, width: size, height: size };
}

export async function runChecks(): Promise<CheckReport> {
  const g = globalThis as { isSecureContext?: boolean; crypto?: Crypto };
  const steps: StepResult[] = [];
  const report: CheckReport = {
    pass: false,
    isSecureContext: typeof g.isSecureContext === 'boolean' ? g.isSecureContext : 'n/a',
    cryptoSubtle: typeof g.crypto?.subtle,
    getRandomValues: typeof g.crypto?.getRandomValues,
    networkAttempts: [],
    steps,
  };

  let phrase = '';
  let entryB64 = '';

  await step('generate 12 words', steps, () => {
    phrase = generateMnemonic();
    assert(phrase.split(' ').length === 12 && isValidMnemonic(phrase), 'bad phrase');
    return `${phrase.split(' ').length} words, checksum valid`;
  });

  await step('SEP-5 known vector', steps, () => {
    const v = vectors.vectors[0]!;
    const got = keypairFromMnemonic(v.mnemonic, 0, v.passphrase).publicKey();
    assert(got === v.accounts[0]!.publicKey, `expected ${v.accounts[0]!.publicKey}, got ${got}`);
    return `${v.name} account 0 = ${got.slice(0, 8)}...`;
  });

  let recipient: ReturnType<typeof keypairFromMnemonic> | undefined;
  await step('SEP-5 derive key from new words', steps, () => {
    assert(phrase, 'no phrase');
    recipient = keypairFromMnemonic(phrase);
    return `m/44'/148'/0' -> ${recipient.publicKey()}`;
  });

  await step('sign trust entry (fake ledger)', steps, async () => {
    assert(recipient, 'no key');
    const entry = await signTrustAuthorization({
      recipient,
      usdcSac: USDC.sac,
      nonce: randomNonce(),
      validUntilLedger: FAKE_LEDGER,
      networkPassphrase: TESTNET.networkPassphrase,
    });
    const s = summarizeAuthEntry(entry);
    assert(s.functionName === 'trust' && s.contract === USDC.sac, 'root is not USDC_SAC.trust');
    assert(s.args.length === 1 && s.args[0] === recipient.publicKey(), 'wrong trust argument');
    assert(s.subInvocations === 0 && s.signed, 'unexpected sub-invocations or unsigned');
    entryB64 = encodeAuthEntry(entry);
    return `${entry.toXdr().length} bytes, ${entryB64.length} base64 chars, valid until ${FAKE_LEDGER}`;
  });

  await step('draw QR (qrcode-generator)', steps, () => {
    assert(entryB64, 'no entry');
    const qr = qrcode(0, 'L');
    qr.addData(entryB64, 'Byte');
    qr.make();
    const n = qr.getModuleCount();
    const decoded = (() => {
      const img = qrToRgba(qr);
      return jsQR(img.data, img.width, img.height)?.data;
    })();
    assert(decoded === entryB64, 'QR did not decode back to the entry');
    return `version ${(n - 17) / 4} (${n}x${n} modules), decodes back with jsQR`;
  });

  report.authEntryBase64 = entryB64;
  report.pass = steps.every((s) => s.ok) && report.getRandomValues === 'function';
  return report;
}
