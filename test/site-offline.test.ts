import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { inflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildSite } from '../scripts/build-site';
import { bundlePage, ROOT } from '../scripts/lib/page';
import { LARGE_IMAGES, PHONE_IMAGES, SITE_IMAGES } from '../src/site/page';

const origin = 'https://www.farfield.cash';
const reference = { ledger: 1_000_000, unixSeconds: 1_800_000_000 };
const assets = [
  'index.html', 'recipient.html', 'org.html', 'disburser.wasm', 'manifest.webmanifest',
  'icon-192.png', 'icon-512.png', ...PHONE_IMAGES.map((name) => `img/${name}`),
];
const site = resolve(ROOT, 'site');
let output: string;

beforeAll(async () => {
  await mkdir(site, { recursive: true });
  output = await mkdtemp(resolve(site, '.offline-test-'));
  await buildSite(output, reference);
}, 60_000);

afterAll(async () => {
  if (output && output.startsWith(resolve(site, '.offline-test-'))) {
    await rm(output, { recursive: true, force: true });
  }
});

async function worker(directory = output) {
  const handlers = new Map<string, (event: unknown) => void>();
  const addAll = vi.fn(async (_requests: Request[]) => {});
  const open = vi.fn(async (_name: string) => ({ addAll }));
  const keys = vi.fn(async () => ['farfield-00000000', 'another-app']);
  const remove = vi.fn(async () => true);
  const match = vi.fn(async (_url: string) => new Response('cached'));
  const fetch = vi.fn(async (_request: Request, _options?: RequestInit): Promise<Response> => new Response('network'));
  const skipWaiting = vi.fn(async () => {});
  const claim = vi.fn(async () => {});
  const script = await readFile(resolve(directory, 'sw.js'), 'utf8');
  vm.runInNewContext(script, {
    self: {
      registration: { scope: `${origin}/` }, skipWaiting, clients: { claim },
      addEventListener: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler),
    },
    caches: { open, keys, delete: remove, match },
    fetch,
    setTimeout: (callback: () => void, delay: number) => setTimeout(callback, delay),
    clearTimeout: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
    AbortController, URL, Request, Response,
  });
  async function dispatch(name: string) {
    const waitUntil = vi.fn<(work: Promise<unknown>) => void>();
    handlers.get(name)!({ waitUntil });
    await waitUntil.mock.calls[0]![0];
  }
  function request(path: string, mode = 'same-origin', method = 'GET') {
    const respondWith = vi.fn<(response: Promise<Response>) => void>();
    handlers.get('fetch')!({ request: { url: new URL(path, origin).href, mode, method }, respondWith });
    return respondWith.mock.calls[0]?.[0];
  }
  return { dispatch, request, addAll, open, keys, remove, match, fetch, skipWaiting, claim };
}

/** Every colour in the picture, and where the mark is: a white F whose middle arm is yellow. */
const MARK = { all: ['#052c38', '#f5ba4d', '#ffffff'], corner: '#052c38', stem: '#ffffff', top: '#ffffff', arm: '#f5ba4d', below: '#052c38' };
function colours(pixels: Buffer, size: number) {
  const at = (x: number, y: number) => {
    const start = y * (1 + size * 3) + 1 + x * 3;
    return `#${pixels.toString('hex', start, start + 3)}`;
  };
  const part = (x: number, y: number) => at(Math.floor((x / 512) * size), Math.floor((y / 512) * size));
  const all = new Set<string>();
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) all.add(at(x, y));
  return { all: [...all].sort(), corner: at(0, 0), stem: part(196, 380), top: part(320, 120), arm: part(290, 240), below: part(290, 380) };
}

describe('hosted offline build', () => {
  it.each(['org', 'recipient'])('puts the loading status in the %s render root before the app bundle', async (name) => {
    const html = await readFile(resolve(output, `${name}.html`), 'utf8');
    const body = html.split('<body>')[1]!;
    const app = body.indexOf('<script>');
    expect(app).toBeGreaterThan(0);
    expect(body.slice(0, app)).toMatch(new RegExp(
      `^\\s*<main\\s+id="${name}">\\s*<p[^>]*role="status"[^>]*>Loading Farfield…</p>\\s*</main>`,
    ));
  });

  it('precaches exactly the hosted pages and their assets, and removes only old Farfield caches', async () => {
    const sw = await worker();
    await sw.dispatch('install');
    const name = sw.open.mock.calls[0]![0];
    expect(name).toMatch(/^farfield-[a-f0-9]{8}$/);
    expect(sw.addAll.mock.calls[0]![0].map((request) => request.url).sort()).toEqual(
      assets.map((asset) => `${origin}/${asset}`).sort(),
    );
    expect(sw.skipWaiting).toHaveBeenCalledOnce();
    for (const asset of assets) expect((await readFile(resolve(output, asset))).byteLength).toBeGreaterThan(0);
    // The photographs for larger windows are published but not stored. A phone on its side asks for them too;
    // offline it shows their colours instead (see the tests of the landing page in a browser).
    for (const name of LARGE_IMAGES) expect((await readFile(resolve(output, `img/${name}`))).byteLength).toBeGreaterThan(0);
    const stored = await Promise.all(PHONE_IMAGES.map(async (name) => (await readFile(resolve(output, `img/${name}`))).byteLength));
    expect(stored.reduce((sum, bytes) => sum + bytes, 0)).toBeLessThan(600_000);
    sw.keys.mockResolvedValueOnce(['farfield-00000000', name, 'another-app']);
    await sw.dispatch('activate');
    expect(sw.remove.mock.calls).toEqual([['farfield-00000000']]);
    expect(sw.claim).toHaveBeenCalledOnce();
  });

  it('leaves nothing of an earlier build behind, and no folder of somebody else touched', async () => {
    const again = resolve(output, 'again');
    await mkdir(resolve(again, 'img/own'), { recursive: true });
    for (const name of ['img/shot-old.webp', 'old.html', 'img/own/kept.txt', '.kept']) await writeFile(resolve(again, name), 'old');
    await buildSite(again, reference);
    const pages = ['index.html', 'details.html', 'recorded.html', 'report.html', 'farfield-payments-2026-12-24.csv', 'org.html', 'recipient.html', 'sw.js', 'manifest.webmanifest', 'disburser.wasm', 'icon-192.png', 'icon-512.png', 'share.jpg'];
    expect((await readdir(again)).sort()).toEqual([...pages, 'img', '.kept'].sort());
    expect((await readdir(resolve(again, 'img'))).sort()).toEqual([...SITE_IMAGES, 'own'].sort());
  }, 60_000);

  it('changes the cache version when generated page content changes', async () => {
    const changed = resolve(output, 'changed');
    await buildSite(changed, { ...reference, ledger: reference.ledger + 1 });
    const first = await worker();
    const second = await worker(changed);
    await Promise.all([first.dispatch('install'), second.dispatch('install')]);
    expect(second.open.mock.calls[0]![0]).not.toBe(first.open.mock.calls[0]![0]);
  }, 60_000);

  it('shows the mark in the tab of every page, from the page itself', async () => {
    const pages = (await readdir(output)).filter((name) => name.endsWith('.html'));
    expect(pages).toHaveLength(6);
    for (const name of pages) {
      const html = await readFile(resolve(output, name), 'utf8');
      const icons = [...html.split('</head>')[0]!.matchAll(/<link rel="icon" href="([^"]*)">/g)].map(([, href]) => href!);
      expect(icons, name).toHaveLength(1);
      // No request for it, so it is there offline and on the page that comes from the laptop.
      expect(icons[0], name).toMatch(/^data:image\/png;base64,/);
      expect(html, name).toMatch(/img-src [^;"]*data:/);
      const png = Buffer.from(icons[0]!.split(',')[1]!, 'base64');
      expect([png.readUInt32BE(16), png.readUInt32BE(20)], name).toEqual([32, 32]);
      expect(colours(inflateSync(png.subarray(41, 41 + png.readUInt32BE(33))), 32), name).toEqual(MARK);
    }
    expect(await bundlePage('src/recipient')).toContain('<link rel="icon" href="data:image/png;base64,');
  });

  it('gives a shared link its title, sentence and picture, which no page loads and no phone saves', async () => {
    for (const [name, url] of [['index.html', `${origin}/`], ['org.html', `${origin}/org.html`]] as const) {
      const html = await readFile(resolve(output, name), 'utf8');
      const tags = Object.fromEntries([...html.split('</head>')[0]!.matchAll(/<meta (?:property|name)="((?:og|twitter):[^"]+)" content="([^"]*)">/g)].map(([, key, value]) => [key, value]));
      expect(tags, name).toEqual({
        'og:type': 'website', 'og:url': url, 'og:title': 'Farfield',
        'og:description': 'Cash support sign-up that works with no signal. One Stellar transaction opens the account and makes the first payment.',
        'og:image': `${origin}/share.jpg`, 'og:image:width': '1200', 'og:image:height': '630', 'twitter:card': 'summary_large_image',
      });
      expect(html.split('share.jpg'), name).toHaveLength(2);
    }
    const picture = await readFile(resolve(output, 'share.jpg'));
    expect(picture.byteLength).toBeLessThan(300_000);
    const frame = picture.findIndex((byte, i) => byte === 0xff && [0xc0, 0xc2].includes(picture[i + 1]!) && picture.readUInt16BE(i + 2) === 17);
    expect([picture.readUInt16BE(frame + 7), picture.readUInt16BE(frame + 5)]).toEqual([1200, 630]);
    expect(await readFile(resolve(output, 'sw.js'), 'utf8')).not.toContain('share.jpg');
  });

  it('uses the network first for navigation and the saved page after failure or a one-second timeout', async () => {
    const sw = await worker();
    expect(await (await sw.request('/recipient.html', 'navigate'))?.text()).toBe('network');
    expect(sw.match).not.toHaveBeenCalled();
    sw.fetch.mockRejectedValueOnce(new Error('offline'));
    expect(await (await sw.request('/recipient.html?source=home', 'navigate'))?.text()).toBe('cached');
    expect(sw.match.mock.calls[0]![0]).toBe(`${origin}/recipient.html`);

    vi.useFakeTimers();
    try {
      sw.fetch.mockImplementationOnce((_request, options) => new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => reject(new Error('timeout')));
      }));
      const slow = sw.request('/', 'navigate');
      const signal = sw.fetch.mock.calls.at(-1)?.[1]?.signal;
      await vi.advanceTimersByTimeAsync(999);
      expect(signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await (await slow)?.text()).toBe('cached');
      expect(sw.match.mock.calls.at(-1)?.[0]).toBe(`${origin}/index.html`);
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses the cache first for static files and leaves external, POST and unlisted requests alone', async () => {
    const sw = await worker();
    expect(await (await sw.request('/disburser.wasm'))?.text()).toBe('cached');
    expect(sw.fetch).not.toHaveBeenCalled();
    expect(sw.request('https://horizon-testnet.stellar.org/recipient.html', 'navigate')).toBeUndefined();
    expect(sw.request('https://example.org/disburser.wasm')).toBeUndefined();
    expect(sw.request('/recipient.html', 'navigate', 'POST')).toBeUndefined();
    expect(sw.request('/api/registrations')).toBeUndefined();
    expect(sw.request('/other.html', 'navigate')).toBeUndefined();
    expect(sw.match).toHaveBeenCalledOnce();
  });

  it('ships a manifest, full-size PNG icons and hosted head metadata without loosening network permissions', async () => {
    const manifest = JSON.parse(await readFile(resolve(output, 'manifest.webmanifest'), 'utf8'));
    expect(manifest).toMatchObject({
      name: 'Farfield', short_name: 'Farfield', start_url: 'recipient.html', display: 'standalone',
      theme_color: '#052c38', background_color: '#e4edf3',
    });
    expect(manifest.icons).toHaveLength(2);
    for (const size of [192, 512]) {
      expect(manifest.icons).toContainEqual({ src: `icon-${size}.png`, sizes: `${size}x${size}`, type: 'image/png' });
      const png = await readFile(resolve(output, `icon-${size}.png`));
      expect(png.subarray(0, 8)).toEqual(Buffer.from('89504e470d0a1a0a', 'hex'));
      expect(png.toString('ascii', 12, 16)).toBe('IHDR');
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
      expect(png.toString('ascii', 37, 41)).toBe('IDAT');
      const pixels = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
      expect(pixels).toHaveLength(size * (1 + size * 3));
      expect(colours(pixels, size)).toEqual(MARK);
    }
    const org = await readFile(resolve(output, 'org.html'), 'utf8');
    const connectPolicy = org.match(/connect-src [^;"]+/)?.[0];
    expect(connectPolicy).toBeDefined();
    for (const name of ['index.html', 'recipient.html']) {
      const html = await readFile(resolve(output, name), 'utf8');
      const head = html.split('</head>')[0]!;
      expect(head).toContain('<link rel="manifest" href="manifest.webmanifest">');
      expect(head).toContain('<meta name="theme-color" content="#052c38">');
      expect(head).toContain("manifest-src 'self'");
      if (name === 'recipient.html') {
        expect(head).toContain("worker-src 'self'");
        expect(head.match(/connect-src [^;"]+/)?.[0]).toBe(connectPolicy);
      }
    }
    expect(org).not.toContain("worker-src 'self'");
    expect(org).not.toContain('<link rel="manifest"');
    const vercel = JSON.parse(await readFile(resolve(ROOT, 'vercel.json'), 'utf8'));
    expect(vercel.headers).toEqual(expect.arrayContaining([
      { source: '/sw.js', headers: expect.arrayContaining([
        { key: 'Cache-Control', value: 'no-cache' }, { key: 'Service-Worker-Allowed', value: '/' },
      ]) },
      { source: '/manifest.webmanifest', headers: [{ key: 'Content-Type', value: 'application/manifest+json' }] },
    ]));
  });
});
