/**
 * SIMULATED interactive step of the SDF test anchor, for the headless demo only.
 *
 * In the real flow the recipient opens the anchor's interactive URL in a browser and
 * fills in the anchor's form. Here the demo makes the same HTTP calls the test anchor's
 * reference UI makes (`/start`, `/transaction`, `/submit`) and sends OBVIOUSLY FAKE data.
 * The interactive URL carries a bearer token: it is read here and never logged or stored.
 */
import { AnchorError, AnchorUnreachableError } from '../../src/core/anchor';

/** The data the demo types into the anchor's form. Fake test data, nothing else. */
export const FAKE_KYC = {
  name: 'Test',
  surname: 'User',
  email: 'test-user@example.com',
  bank: 'FAKE TEST BANK',
  account: '0000000000',
} as const;

const REFERENCE_SERVERS: Record<string, string> = {
  'testanchor.stellar.org': 'https://anchor-reference-server-testanchor.stellar.org',
};

async function call(url: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    throw new AnchorUnreachableError(`${new URL(url).host} unreachable (${e instanceof Error ? e.message : String(e)})`);
  }
  if (res.status >= 500) throw new AnchorUnreachableError(`${new URL(url).host} answered HTTP ${res.status}`);
  if (!res.ok) throw new AnchorError(`interactive step ${new URL(url).pathname}: HTTP ${res.status}`, res.status);
  return res;
}

export interface SimulatedInteractiveResult {
  statusBefore: string;
  statusAfter: string;
  sentFakeData: typeof FAKE_KYC & { amount: string };
}

export async function completeInteractiveWithFakeData(homeDomain: string, interactiveUrl: string, amount: string): Promise<SimulatedInteractiveResult> {
  const base = process.env.FARFIELD_ANCHOR_REFERENCE_SERVER ?? REFERENCE_SERVERS[homeDomain];
  if (!base) throw new AnchorError(`no headless interactive step known for ${homeDomain}`);
  const token = new URL(interactiveUrl).searchParams.get('token');
  if (!token) throw new AnchorError('interactive URL has no token');

  const start = (await (await call(`${base}/start`, { method: 'POST', headers: { authorization: `Bearer ${token}` } })).json()) as {
    sessionId?: string;
  };
  if (!start.sessionId) throw new AnchorError('interactive /start returned no session');
  const session = { authorization: `Bearer ${start.sessionId}` };
  const before = (await (await call(`${base}/transaction`, { headers: session })).json()) as { status?: string };
  const sentFakeData = { amount, ...FAKE_KYC };
  await call(`${base}/submit`, { method: 'POST', headers: { ...session, 'content-type': 'application/json' }, body: JSON.stringify(sentFakeData) });
  const after = (await (await call(`${base}/transaction`, { headers: session })).json()) as { status?: string };
  return { statusBefore: String(before.status), statusAfter: String(after.status), sentFakeData };
}
