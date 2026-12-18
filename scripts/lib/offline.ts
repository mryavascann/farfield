/**
 * Run code with the network locked: `fetch`, `http(s).request` and `http(s).get`
 * throw while the callback runs. Used to show that the recipient's signing code
 * path needs no network at all.
 */
import http from 'node:http';
import https from 'node:https';

export class NetworkLockedError extends Error {
  constructor(what: string) {
    super(`network is locked (${what} was called during offline signing)`);
    this.name = 'NetworkLockedError';
  }
}

export interface LockReport<T> {
  value: T;
  /** Network attempts that were blocked (should be 0). */
  blockedCalls: number;
}

export async function withNetworkLocked<T>(fn: () => Promise<T> | T): Promise<LockReport<T>> {
  let blockedCalls = 0;
  const saved = {
    fetch: globalThis.fetch,
    httpRequest: http.request,
    httpGet: http.get,
    httpsRequest: https.request,
    httpsGet: https.get,
  };
  const block = (what: string) =>
    ((..._args: unknown[]) => {
      blockedCalls++;
      throw new NetworkLockedError(what);
    }) as never;
  globalThis.fetch = block('fetch');
  http.request = block('http.request');
  http.get = block('http.get');
  https.request = block('https.request');
  https.get = block('https.get');
  try {
    const value = await fn();
    return { value, blockedCalls };
  } finally {
    globalThis.fetch = saved.fetch;
    http.request = saved.httpRequest;
    http.get = saved.httpGet;
    https.request = saved.httpsRequest;
    https.get = saved.httpsGet;
  }
}
