import { MAX_LEDGER, validUntilLedger } from '../core/expiry';
import { generateMnemonic, keypairFromMnemonic } from '../core/mnemonic';
import { encodeRegistrationToken } from '../core/token';
import { randomNonce, signTrustAuthorization } from '../core/trust-auth';
import { assertRecipientNetwork } from './config';
import type { AidKey } from './state';

export interface RecipientConfig {
  networkPassphrase: string;
  usdcSac: string;
  referenceLedger: number;
  referenceUnixSeconds: number;
  programName: string;
  served?: 'kiosk' | 'hosted';
  horizonUrl?: string;
  usdcAssetCode?: string;
  usdcIssuer?: string;
  explorerTxUrl?: string;
  anchorHomeDomain?: string;
  anchorAllowedDomains?: string[];
  cashOutMin?: string | number;
  cashOutMax?: string | number;
  onlineUrl?: string;
}

export function readConfig(json: string): RecipientConfig {
  const config = JSON.parse(json) as Partial<RecipientConfig> | null;
  if (!config || typeof config.referenceLedger !== 'number' || !Number.isSafeInteger(config.referenceLedger)
    || config.referenceLedger <= 0 || config.referenceLedger > MAX_LEDGER
    || typeof config.referenceUnixSeconds !== 'number' || !Number.isFinite(config.referenceUnixSeconds)
    || config.referenceUnixSeconds <= 0 || typeof config.programName !== 'string' || !config.programName.trim()
    || (config.onlineUrl !== undefined && typeof config.onlineUrl !== 'string')) {
    throw new Error('Invalid recipient configuration');
  }
  assertRecipientNetwork(config.networkPassphrase, config.usdcSac);
  return config as RecipientConfig;
}

export function createAidKey(): AidKey {
  const mnemonic = generateMnemonic();
  return { mnemonic, recipient: keypairFromMnemonic(mnemonic).publicKey() };
}

export async function createRegistration(key: AidKey, config: RecipientConfig, nowUnixSeconds: number): Promise<string> {
  assertRecipientNetwork(config.networkPassphrase, config.usdcSac);
  const recipient = keypairFromMnemonic(key.mnemonic);
  if (recipient.publicKey() !== key.recipient) throw new Error('Saved phrase does not match the recipient');
  const entry = await signTrustAuthorization({
    recipient,
    usdcSac: config.usdcSac,
    nonce: randomNonce(),
    referenceLedger: config.referenceLedger,
    validUntilLedger: validUntilLedger({ ...config, nowUnixSeconds, validityDays: 90 }),
    networkPassphrase: config.networkPassphrase,
  });
  return encodeRegistrationToken(entry, config.networkPassphrase);
}
