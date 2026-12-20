import { expect, it } from 'vitest';
import { route } from '../src/sw/route';

it('routes only listed same-origin GET requests within the worker scope', () => {
  const scope = new URL('https://www.farfield.cash/demo/');
  const assets = new Set(['index.html', 'recipient.html', 'org.html', 'img/road.webp']);
  const request = (path: string, mode: RequestMode, method = 'GET') => ({
    url: new URL(path, scope).href, mode, method,
  });
  expect(route(request('recipient.html', 'navigate'), scope, assets)).toEqual({
    strategy: 'network-first', key: 'https://www.farfield.cash/demo/recipient.html',
  });
  expect(route(request('org.html', 'navigate'), scope, assets)?.strategy).toBe('network-first');
  expect(route(request('img/road.webp?v=1', 'no-cors'), scope, assets)).toEqual({
    strategy: 'cache-first', key: 'https://www.farfield.cash/demo/img/road.webp',
  });
  expect(route(request('https://horizon-testnet.stellar.org/demo/recipient.html', 'navigate'), scope, assets)).toBeUndefined();
  expect(route(request('recipient.html', 'navigate', 'POST'), scope, assets)).toBeUndefined();
  expect(route(request('/demo-other/recipient.html', 'navigate'), scope, assets)).toBeUndefined();
  expect(route(request('api/registrations', 'same-origin'), scope, assets)).toBeUndefined();
});
