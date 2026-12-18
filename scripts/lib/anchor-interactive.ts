/**
 * SIMULATED interactive step of the SDF test anchor, for the headless demo only.
 *
 * In the real flow the recipient opens the anchor's interactive URL in a browser and
 * fills in the anchor's form. Here the demo makes the same HTTP calls the test anchor's
 * reference UI makes (`/start`, `/transaction`, `/submit`) and sends OBVIOUSLY FAKE data.
 * The interactive URL carries a bearer token: it is read here and never logged or stored.
 */
import { AnchorError, AnchorUnreachableError, anchorServiceUrl } from '../../src/core/anchor';

import { TEST_ANCHOR } from '../../src/core/network';

/** The data the demo types into the anchor's form. Fake test data, nothing else. */
export const FAKE_KYC = {
  name: 'Test',
  surname: 'User',
  email: 'test-user@example.com',
  bank: 'FAKE TEST BANK',
  account: '0000000000',
} as const;

async function call(url: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new AnchorUnreachableError(`${new URL(url).host} unreachable`);
  }
  if (res.status >= 500) throw new AnchorUnreachableError(`${new URL(url).host} answered HTTP ${res.status}`);
  if (res.redirected || !res.ok) throw new AnchorError(`interactive step ${new URL(url).pathname}: HTTP ${res.status}`, res.status);
  return res;
}

async function readInteractiveJson(res: Response): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await res.json();
    if (body && typeof body === 'object' && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch { /* Keep raw reply text out of the report. */ }
  throw new AnchorError('Interactive step returned invalid JSON');
}

function interactiveStatus(body: Record<string, unknown>): string {
  const status = body.status;
  if (typeof status !== 'string' || !/^[a-z][a-z_]{0,39}$/.test(status)) {
    throw new AnchorError('Interactive step returned an invalid status');
  }
  return status;
}

export interface SimulatedInteractiveResult {
  statusBefore: string;
  statusAfter: string;
  sentFakeData: typeof FAKE_KYC & { amount: string };
}

export async function completeInteractiveWithFakeData(homeDomain: string, interactiveUrl: string, amount: string, allowedDomains?: readonly string[]): Promise<SimulatedInteractiveResult> {
  const reference = process.env.FARFIELD_ANCHOR_REFERENCE_SERVER
    ?? (homeDomain === TEST_ANCHOR.homeDomain ? TEST_ANCHOR.referenceServer : undefined);
  if (!reference) throw new AnchorError('No headless interactive endpoint is configured for the anchor');
  const url = anchorServiceUrl(reference, homeDomain, allowedDomains);
  if (url.search || url.hash) throw new AnchorError('Interactive endpoint cannot include a query or fragment');
  const base = url.href.replace(/\/+$/, '');
  const token = anchorServiceUrl(interactiveUrl, homeDomain, allowedDomains).searchParams.get('token');
  if (!token) throw new AnchorError('interactive URL has no token');

  const start = await readInteractiveJson(await call(`${base}/start`, {
    method: 'POST', headers: { authorization: `Bearer ${token}` },
  }));
  if (typeof start.sessionId !== 'string' || !start.sessionId || /\s/.test(start.sessionId)) throw new AnchorError('interactive /start returned no session');
  const session = { authorization: `Bearer ${start.sessionId}` };
  const before = interactiveStatus(await readInteractiveJson(await call(`${base}/transaction`, { headers: session })));
  const sentFakeData = { amount, ...FAKE_KYC };
  await call(`${base}/submit`, { method: 'POST', headers: { ...session, 'content-type': 'application/json' }, body: JSON.stringify(sentFakeData) });
  const after = interactiveStatus(await readInteractiveJson(await call(`${base}/transaction`, { headers: session })));
  return { statusBefore: before, statusAfter: after, sentFakeData };
}
