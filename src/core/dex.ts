/**
 * Choose a DEX path for buying an exact amount of USDC with XLM, from Horizon's
 * `paths/strict-receive` records. Pure: works in Node and in the browser.
 */
import { toStroops, fromStroops } from './network';

export interface StrictReceiveHop {
  asset_type: string;
  asset_code?: string;
  asset_issuer?: string;
}

export interface StrictReceiveRecord {
  source_asset_type: string;
  source_amount: string;
  destination_amount: string;
  path: StrictReceiveHop[];
}

export type PathAsset = 'native' | { code: string; issuer: string };

export interface ChosenPath {
  /** XLM the DEX quoted for the exact destination amount. */
  sourceAmount: string;
  /** Quote plus slippage, rounded up to 7 decimals. */
  sendMax: string;
  path: PathAsset[];
}

function hop(h: StrictReceiveHop): PathAsset {
  if (h.asset_type === 'native') return 'native';
  if (!h.asset_code || !h.asset_issuer) throw new Error(`incomplete path asset ${JSON.stringify(h)}`);
  return { code: h.asset_code, issuer: h.asset_issuer };
}

/** Cheapest XLM-funded path; `slippageBps` is added on top of the quote (500 = 5%). */
export function bestStrictReceivePath(records: readonly StrictReceiveRecord[], slippageBps: number): ChosenPath {
  const native = records.filter((r) => r.source_asset_type === 'native');
  if (native.length === 0) throw new Error('no XLM path on the DEX for this USDC amount');
  let best = native[0]!;
  for (const r of native) if (toStroops(r.source_amount) < toStroops(best.source_amount)) best = r;
  const quote = toStroops(best.source_amount);
  const scaled = quote * BigInt(10_000 + slippageBps);
  const sendMax = (scaled + 9_999n) / 10_000n;
  return { sourceAmount: fromStroops(quote), sendMax: fromStroops(sendMax), path: best.path.map(hop) };
}
