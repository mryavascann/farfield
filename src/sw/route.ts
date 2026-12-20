type Route = { strategy: 'network-first' | 'cache-first'; key: string };

export function route(
  request: Pick<Request, 'method' | 'mode' | 'url'>,
  scope: URL,
  assets: ReadonlySet<string>,
): Route | undefined {
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;

  const asset = url.pathname.slice(scope.pathname.length) || 'index.html';
  if (!assets.has(asset)) return;
  return {
    strategy: request.mode === 'navigate' ? 'network-first' : 'cache-first',
    key: new URL(asset, scope).href,
  };
}
