/**
 * Runs the insecure-context page logic in Node with `crypto.subtle` removed and all
 * network APIs blocked, and checks that the page bundles for the browser.
 */
import vm from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installNetworkGuard, runChecks } from '../scripts/insecure-context/checks';
import { buildPage } from '../scripts/insecure-context/build';

describe('insecure-context checks (Node)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('pass without crypto.subtle and without any network access', async () => {
    const real = globalThis.crypto;
    // Same shape as a browser on http://192.168.x.x: getRandomValues only, no subtle.
    vi.stubGlobal('crypto', { getRandomValues: real.getRandomValues.bind(real) });
    vi.stubGlobal('isSecureContext', false);
    expect(typeof globalThis.crypto.subtle).toBe('undefined');

    const guard = installNetworkGuard();
    try {
      const report = await runChecks();
      expect(report.steps.filter((s) => !s.ok)).toEqual([]);
      expect(report.pass).toBe(true);
      expect(report.isSecureContext).toBe(false);
      expect(report.cryptoSubtle).toBe('undefined');
      expect(report.steps.map((s) => s.name)).toEqual([
        'generate 12 words',
        'SEP-5 known vector',
        'SEP-5 derive key from new words',
        'sign trust entry (fake ledger)',
        'draw QR (qrcode-generator)',
      ]);
      expect(guard.attempts).toEqual([]);
    } finally {
      guard.restore();
    }
  });

  it('the guard records and refuses network calls', async () => {
    const guard = installNetworkGuard();
    try {
      expect(() => fetch('https://example.invalid/')).toThrow(/blocked/);
      expect(guard.attempts).toHaveLength(1);
    } finally {
      guard.restore();
    }
  });
});

describe('insecure-context page bundle', () => {
  it('bundles into one HTML file for the browser with no external references', async () => {
    const { html, scriptBytes } = await buildPage();
    expect(scriptBytes).toBeGreaterThan(10_000);
    expect(html).not.toContain('/*BUNDLE*/');
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+href=/i);
    // The page must not depend on Node built-ins or on WebCrypto subtle APIs.
    expect(html).not.toMatch(/require\(["']node:/);
    expect(html).not.toMatch(/subtle\.(digest|importKey|sign|deriveBits)/);
  }, 60_000);

  it('the bundled script runs in a bare context (no Buffer, no process, no subtle, no network) and reports PASS', async () => {
    const { html } = await buildPage();
    const js = html.split('<script>')[1]!.split('</script>')[0]!;
    const app = { innerHTML: '', textContent: '' };
    const doc = { title: 'RUNNING', getElementById: () => app };
    const real = globalThis.crypto;
    const ctx: Record<string, unknown> = {
      document: doc,
      location: { origin: 'http://192.168.1.105:8787' },
      isSecureContext: false,
      crypto: { getRandomValues: <T extends ArrayBufferView>(a: T) => real.getRandomValues(a as never) as T },
      performance,
      console,
      setTimeout,
      btoa,
      atob,
      fetch: () => {
        throw new Error('network used');
      },
    };
    ctx.window = ctx;
    ctx.self = ctx;
    vm.createContext(ctx);
    // TextEncoder/TextDecoder are web APIs, not JS built-ins. Define them inside the context so the
    // typed arrays they return belong to the context's own realm (as they would in a browser).
    vm.runInContext(
      `globalThis.TextEncoder = class { encode(s = '') { const u = unescape(encodeURIComponent(s)); const a = new Uint8Array(u.length); for (let i = 0; i < u.length; i++) a[i] = u.charCodeAt(i); return a; } };
       globalThis.TextDecoder = class { decode(x = new Uint8Array()) {
         const a = ArrayBuffer.isView(x) ? new Uint8Array(x.buffer, x.byteOffset, x.byteLength) : new Uint8Array(x);
         let s = '', i = 0;
         while (i < a.length) {
           const b = a[i]; let cp, n;
           if (b < 0x80) { cp = b; n = 1; } else if ((b & 0xe0) === 0xc0) { cp = b & 0x1f; n = 2; }
           else if ((b & 0xf0) === 0xe0) { cp = b & 0x0f; n = 3; } else if ((b & 0xf8) === 0xf0) { cp = b & 0x07; n = 4; }
           else { s += '\\uFFFD'; i++; continue; }
           let ok = i + n <= a.length;
           for (let k = 1; ok && k < n; k++) { const c = a[i + k]; if ((c & 0xc0) !== 0x80) ok = false; else cp = (cp << 6) | (c & 0x3f); }
           if (!ok) { s += '\\uFFFD'; i++; continue; }
           s += String.fromCodePoint(cp); i += n;
         }
         return s;
       } };`,
      ctx,
    );
    vm.runInContext(js, ctx);
    for (let i = 0; i < 100 && doc.title === 'RUNNING'; i++) await new Promise((r) => setTimeout(r, 50));
    const text = app.innerHTML.replace(/<svg[\s\S]*<\/svg>/, '').replace(/<[^>]+>/g, ' ');
    expect(doc.title, text).toBe('PASS');
    expect(app.innerHTML).toContain('<svg');
    expect(text).toMatch(/insecure context confirmed\s+yes/);
  }, 60_000);
});
