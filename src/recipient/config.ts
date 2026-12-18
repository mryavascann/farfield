import { TESTNET, USDC, toStroops } from '../core/network';
import type { RecipientRecord } from './state';
import { copy } from './strings';

export function pageMode(secure: boolean, record: Pick<RecipientRecord, 'backedUp'> | null) {
  if (!secure) return 'offline';
  return record ? (record.backedUp ? 'account' : 'backup') : 'welcome';
}

export class RecipientNetworkError extends Error {}

export function assertRecipientNetwork(passphrase: unknown, sac: unknown): void {
  if (passphrase !== TESTNET.networkPassphrase || sac !== USDC.sac) {
    throw new RecipientNetworkError('Recipient page requires Stellar testnet and its USDC contract');
  }
}

export function webUrl(value: unknown, allowLocalHttp = false): URL | undefined {
  if (typeof value !== 'string') return;
  try {
    const url = new URL(value);
    if (url.username || url.password) return;
    if (url.protocol === 'https:') return url;
    if (allowLocalHttp && url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return url;
  } catch {
    return;
  }
}

function baseUrl(value: unknown): string | undefined {
  const url = webUrl(value, true);
  if (url && !url.search && !url.hash) return url.href.replace(/\/+$/, '');
}

function limit(value: unknown, fallback: bigint): bigint {
  if (typeof value !== 'string' && typeof value !== 'number') return fallback;
  try {
    const amount = toStroops(String(value));
    return amount > 0n ? amount : fallback;
  } catch {
    return fallback;
  }
}

export function readOnlineConfig(embedded: unknown) {
  const config = embedded === null ? {
    horizonUrl: TESTNET.horizonUrl, usdcIssuer: USDC.issuer, explorerTxUrl: TESTNET.explorerTxBase,
  } : embedded;
  if (typeof config !== 'object' || Array.isArray(config) || !config) throw new Error('Invalid recipient configuration');
  const values = config as Record<string, unknown>;
  const networkPassphrase = values.networkPassphrase === undefined ? TESTNET.networkPassphrase : values.networkPassphrase;
  const usdcSac = values.usdcSac === undefined ? USDC.sac : values.usdcSac;
  assertRecipientNetwork(networkPassphrase, usdcSac);
  if ((values.usdcAssetCode !== undefined && values.usdcAssetCode !== USDC.code)
    || (values.usdcIssuer !== undefined && values.usdcIssuer !== USDC.issuer)) {
    throw new RecipientNetworkError('Recipient page requires Stellar testnet USDC');
  }
  const usdcAssetCode = USDC.code;
  const usdcIssuer = values.usdcIssuer === USDC.issuer ? USDC.issuer : undefined;
  const explorer = baseUrl(values.explorerTxUrl);
  const minimum = limit(values.cashOutMin, 10_000_000n);
  const maximum = limit(values.cashOutMax, 100_000_000n);
  return {
    programName: typeof values.programName === 'string' && values.programName.trim() ? values.programName : copy.pageTitle,
    networkPassphrase: TESTNET.networkPassphrase,
    served: values.served === 'kiosk' ? 'kiosk' as const : 'hosted' as const,
    usdcSac: USDC.sac,
    anchorAllowedDomains: Array.isArray(values.anchorAllowedDomains)
      ? values.anchorAllowedDomains.filter((value): value is string => typeof value === 'string') : undefined,
    horizonUrl: baseUrl(values.horizonUrl), usdcAssetCode, usdcIssuer,
    explorerTxUrl: explorer ? `${explorer}/` : undefined,
    anchorHomeDomain: typeof values.anchorHomeDomain === 'string' && values.anchorHomeDomain.trim() ? values.anchorHomeDomain.trim() : undefined,
    cashOutLimits: minimum <= maximum ? { minimum, maximum } : { minimum: 10_000_000n, maximum: 100_000_000n },
  };
}

export type OnlineConfig = ReturnType<typeof readOnlineConfig>;
