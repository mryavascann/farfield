type Route = { strategy: 'network-first' | 'cache-first'; key: string };

export function route(
  request: Pick<Request, 'method' | 'mode' | 'url'> & { cache?: RequestCache },
  scope: URL,
  assets: ReadonlySet<string>,
): Route | undefined {
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;

  const asset = url.pathname.slice(scope.pathname.length) || 'index.html';
  // A newly deployed panel must fetch the contract matching its embedded checksum.
  if (asset === 'disburser.wasm' && request.cache === 'no-store') return;
  if (!assets.has(asset)) return;
  return {
    strategy: request.mode === 'navigate' ? 'network-first' : 'cache-first',
    key: new URL(asset, scope).href,
  };
}
