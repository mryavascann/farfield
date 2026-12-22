/** Canned Horizon and RPC answers for one demo organisation. Nothing here reaches the network. */
import { Address, FeeBumpTransaction, SorobanDataBuilder, TransactionBuilder, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { ACCOUNT_OPENING_STROOPS, TESTNET, USDC, XLM_SAC, toStroops } from '../../src/core/network';
import type { PageRequest, Reply } from './chrome';

export const LEDGER = 1_000_000;

const i128 = (value: bigint) => nativeToScVal(value, { type: 'i128' });
const struct = (fields: Record<string, xdr.ScVal>) => xdr.ScVal.scvMap(
  Object.entries(fields).map(([key, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val })));

function contractRead(contract: string, fn: string, admin: string): xdr.ScVal | undefined {
  if (fn === 'balance') return i128(toStroops(contract === XLM_SAC ? '600' : '150'));
  if (fn === 'stats') return struct({ accounts_opened: xdr.ScVal.scvU32(0), total_paid: i128(0n) });
  if (fn === 'config') return struct({
    admin: nativeToScVal(admin, { type: 'address' }), first_tranche_cap: i128(toStroops('250')),
    opening_xlm: i128(ACCOUNT_OPENING_STROOPS), usdc: nativeToScVal(USDC.sac, { type: 'address' }), xlm: nativeToScVal(XLM_SAC, { type: 'address' }),
  });
}

function simulate(envelope: string, admin: string): unknown {
  const tx = TransactionBuilder.fromXDR(envelope, TESTNET.networkPassphrase);
  const operation = tx instanceof FeeBumpTransaction ? undefined : tx.operations[0];
  if (operation?.type !== 'invokeHostFunction' || operation.func.type !== 'hostFunctionTypeInvokeContract') return undefined;
  const { contractAddress, functionName } = operation.func.invokeContract;
  const value = contractRead(Address.fromScAddress(contractAddress).toString(), String(functionName), admin);
  return value && {
    latestLedger: LEDGER, minResourceFee: '1', events: [], transactionData: new SorobanDataBuilder().build().toXdr('base64'),
    results: [{ auth: [], xdr: value.toXdr('base64') }],
  };
}

/** Every address is unopened until `open` holds it. */
export function cannedNetwork(admin: string, open: ReadonlySet<string> = new Set()) {
  return ({ url, method, body }: PageRequest): Reply | undefined => {
    const { origin, pathname } = new URL(url);
    if (origin === TESTNET.horizonUrl && method === 'GET') {
      if (pathname === '/') return { body: { history_latest_ledger: LEDGER, history_latest_ledger_closed_at: new Date().toISOString() } };
      const [, account, history] = /^\/accounts\/(G[A-Z2-7]{55})(\/payments)?$/.exec(pathname) ?? [];
      if (!account) return undefined;
      if (!open.has(account)) return { status: 404, body: { status: 404 } };
      if (history) return { body: { _embedded: { records: [] } } };
      return { body: {
        account_id: account, sequence: '1', subentry_count: 1, num_sponsored: 0, num_sponsoring: 0,
        balances: [
          { asset_type: 'native', balance: '1.6000000' },
          { asset_type: 'credit_alphanum4', asset_code: USDC.code, asset_issuer: USDC.issuer, balance: '37.4200000', limit: '1000.0000000', is_authorized: true },
        ],
      } };
    }
    if (origin === TESTNET.rpcUrl && method === 'POST') {
      const call = JSON.parse(body) as { id: number; method: string; params: { transaction: string } };
      const result = call.method === 'simulateTransaction' ? simulate(call.params.transaction, admin) : undefined;
      return result ? { body: { jsonrpc: '2.0', id: call.id, result } } : undefined;
    }
    return undefined;
  };
}
