/**
 * Stellar TESTNET constants. This is the single place where network addresses live.
 * Nothing in this project targets mainnet.
 */

export const TESTNET = {
  networkPassphrase: 'Test SDF Network ; September 2015',
  rpcUrl: 'https://soroban-testnet.stellar.org',
  horizonUrl: 'https://horizon-testnet.stellar.org',
  friendbotUrl: 'https://friendbot.stellar.org',
  explorerTxBase: 'https://stellar.expert/explorer/testnet/tx/',
} as const;

/** Circle's testnet USDC (classic asset) and its Stellar Asset Contract. */
export const USDC = {
  code: 'USDC',
  issuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
  sac: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
  decimals: 7,
} as const;

/**
 * SDF's SEP-24 test anchor. Its interactive form is served by the reference server,
 * which the browser calls from the anchor's page (not from ours).
 */
export const TEST_ANCHOR = {
  homeDomain: 'testanchor.stellar.org',
  referenceServer: 'https://anchor-reference-server-testanchor.stellar.org',
  /** The anchor's own interactive withdrawal page; SEP-24 returns a URL on this host. */
  interactiveUi: 'https://anchor-ref-ui-testanchor.stellar.org',
} as const;

/** Origins a page served on this machine may call: Horizon, RPC, friendbot and the test anchor. */
export function testnetConnectSources(): string[] {
  return [TESTNET.horizonUrl, TESTNET.rpcUrl, TESTNET.friendbotUrl, `https://${TEST_ANCHOR.homeDomain}`, TEST_ANCHOR.referenceServer];
}

/** Native XLM Stellar Asset Contract on testnet. */
export const XLM_SAC = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';

/** Stroops per unit for both XLM and USDC (7 decimals). */
export const STROOPS_PER_UNIT = 10_000_000n;

/**
 * XLM the organization sends to open a recipient account: 1.5 XLM stays locked
 * (1 base reserve for the account + 0.5 for the USDC trustline), 0.1 XLM covers the
 * recipient's own fees later.
 */
export const ACCOUNT_OPENING_STROOPS = 16_000_000n;

/** Roughly one day of ledgers at ~5 s per ledger. */
export const LEDGERS_PER_DAY = 17_280;

/** Network-wide cap for auth entry lifetime observed on testnet (max_entry_ttl). */
export const MAX_SIGNATURE_LEDGERS = 3_110_400;

export function explorerTxUrl(hash: string): string {
  return TESTNET.explorerTxBase + hash;
}

/** Convert a decimal amount string such as "1.23" into stroops without floating point. */
export function toStroops(amount: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,7}))?$/.exec(amount.trim());
  if (!m) throw new Error(`invalid amount: ${amount}`);
  const whole = BigInt(m[1]!);
  const frac = BigInt((m[2] ?? '').padEnd(7, '0'));
  return whole * STROOPS_PER_UNIT + frac;
}

/** Format stroops as a 7-decimal string, as Horizon prints amounts ("1.2300000"). */
export function fromStroops(stroops: bigint): string {
  const neg = stroops < 0n;
  const abs = neg ? -stroops : stroops;
  const whole = abs / STROOPS_PER_UNIT;
  const frac = (abs % STROOPS_PER_UNIT).toString().padStart(7, '0');
  return `${neg ? '-' : ''}${whole}.${frac}`;
}
