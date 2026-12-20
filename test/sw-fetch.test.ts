import { afterEach, expect, it, vi } from 'vitest';

// Exercise the real worker without requiring the static site build or a network.
async function installedWorker() {
  vi.resetModules();
  const scope = 'https://www.farfield.cash/';
  let handle!: (event: { request: object; respondWith: (response: Promise<Response>) => void }) => void;
  vi.stubGlobal('self', {
    registration: { scope },
    addEventListener(name: string, listener: typeof handle) { if (name === 'fetch') handle = listener; },
  });
  vi.stubGlobal('FARFIELD_CACHE', 'farfield-11111111');
  vi.stubGlobal('FARFIELD_PRECACHE', ['org.html', 'recipient.html', 'disburser.wasm']);
  const match = vi.fn(async () => new Response('installed v1'));
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response('network v2'));
  vi.stubGlobal('caches', { match });
  vi.stubGlobal('fetch', fetch);
  await import('../src/sw/sw');
  function request(path: string, cache: RequestCache = 'default') {
    const req = { url: scope + path, method: 'GET', mode: path.endsWith('.html') ? 'navigate' : 'same-origin', cache };
    let result: Promise<Response> | undefined;
    handle({ request: req, respondWith(response) { result = response; } });
    return result ?? fetch(req.url, { cache });
  }
  return { request, match, fetch };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('keeps the new panel and its no-store contract together under the old worker', async () => {
  const sw = await installedWorker();
  expect(await (await sw.request('org.html')).text()).toBe('network v2');
  expect(await (await sw.request('disburser.wasm', 'no-store')).text()).toBe('network v2');
  expect(sw.match).not.toHaveBeenCalled();
  expect(await (await sw.request('disburser.wasm')).text()).toBe('installed v1');
});

it('falls back to the installed page when a 200 response breaks mid-body', async () => {
  const sw = await installedWorker();
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  sw.fetch.mockResolvedValueOnce(new Response(new ReadableStream<Uint8Array>({
    start(controller) { stream = controller; controller.enqueue(new TextEncoder().encode('<html>')); },
  })));
  const page = sw.request('recipient.html');
  await Promise.resolve();
  stream.error(new Error('lost signal'));
  expect(await (await page).text()).toBe('installed v1');
  expect(sw.match).toHaveBeenCalledWith('https://www.farfield.cash/recipient.html', { cacheName: 'farfield-11111111' });
});

it.each([true, false])('includes a stalled body in the deadline (stream reacts to abort: %s)', async (reacts) => {
  vi.useFakeTimers();
  const sw = await installedWorker();
  sw.fetch.mockImplementationOnce(async (_input, init) => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('<html>'));
      if (reacts) init?.signal?.addEventListener('abort', () => controller.error(new Error('timeout')));
    },
  })));
  const page = sw.request('org.html');
  await vi.advanceTimersByTimeAsync(2999);
  expect(sw.match).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(sw.fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(sw.match).toHaveBeenCalledOnce();
  expect(await (await page).text()).toBe('installed v1');
});
