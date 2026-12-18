/**
 * The panel's embedded settings (`<script id="farfield-config">`). The core clients use the
 * TESTNET constants of `core/network.ts`; the embedded settings must name the same network,
 * so a page that was built for anything else refuses to start. Pure.
 */
import { TESTNET, USDC } from '../core/network';

export interface PanelConfig {
  networkPassphrase: string;
  horizonUrl: string;
  rpcUrl: string;
  friendbotUrl: string;
  usdc: { code: string; issuer: string; sac: string };
  explorerTxUrl: string;
  /** `kiosk`: served by the field kiosk on this machine (it has an inbox). `hosted`: static site. */
  served: 'kiosk' | 'hosted';
  /** Relative or absolute URL of the contract bytes, same origin. */
  wasmUrl: string;
  /** Expected sha256 of the contract bytes, hex. */
  wasmSha256: string;
  /** Recipient page, for the hosted site's link. */
  recipientUrl?: string;
  /** Local network addresses of the recipient page, supplied by the kiosk. */
  recipientUrls: string[];
}

/** Base settings for the kiosk and static site. */
export function testnetPanelConfig(served: PanelConfig['served'], wasmSha256: string, recipientUrl?: string): PanelConfig {
  const c: PanelConfig = {
    networkPassphrase: TESTNET.networkPassphrase,
    horizonUrl: TESTNET.horizonUrl,
    rpcUrl: TESTNET.rpcUrl,
    friendbotUrl: TESTNET.friendbotUrl,
    usdc: { code: USDC.code, issuer: USDC.issuer, sac: USDC.sac },
    explorerTxUrl: TESTNET.explorerTxBase,
    served,
    wasmUrl: 'disburser.wasm',
    wasmSha256,
    recipientUrls: [],
  };
  if (recipientUrl) c.recipientUrl = recipientUrl;
  return c;
}

export function readPanelConfig(text: string): PanelConfig {
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error('panel settings are not JSON');
  }
  if (!v || typeof v !== 'object') throw new Error('panel settings missing');
  const usdc = v.usdc as Record<string, unknown> | undefined;
  const same =
    v.networkPassphrase === TESTNET.networkPassphrase &&
    v.horizonUrl === TESTNET.horizonUrl &&
    v.rpcUrl === TESTNET.rpcUrl &&
    v.friendbotUrl === TESTNET.friendbotUrl &&
    v.explorerTxUrl === TESTNET.explorerTxBase &&
    usdc?.code === USDC.code &&
    usdc?.issuer === USDC.issuer &&
    usdc?.sac === USDC.sac;
  if (!same) throw new Error('panel settings are not the TESTNET settings');
  if (v.served !== 'kiosk' && v.served !== 'hosted') throw new Error('panel settings: served must be kiosk or hosted');
  if (typeof v.wasmUrl !== 'string' || /^[a-z]+:/i.test(v.wasmUrl) || v.wasmUrl.startsWith('//')) throw new Error('panel settings: wasmUrl must be same-origin');
  if (typeof v.wasmSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(v.wasmSha256)) throw new Error('panel settings: wasmSha256 missing');
  const c = testnetPanelConfig(v.served, v.wasmSha256, typeof v.recipientUrl === 'string' && !/^[a-z]+:/i.test(v.recipientUrl) ? v.recipientUrl : undefined);
  c.wasmUrl = v.wasmUrl;
  if (c.served === 'kiosk' && Array.isArray(v.recipientUrls)) {
    c.recipientUrls = v.recipientUrls.filter((url): url is string =>
      typeof url === 'string' && /^http:\/\/(?:\d{1,3}\.){3}\d{1,3}:\d{1,5}\/$/.test(url));
  }
  return c;
}

export function explorerContractUrl(config: PanelConfig, contractId: string): string {
  return config.explorerTxUrl.replace(/tx\/$/, 'contract/') + contractId;
}
