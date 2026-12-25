import { Account, Address, Keypair, rpc, xdr, type Transaction } from '@stellar/stellar-sdk';
import { afterEach, expect, it, vi } from 'vitest';
import { Disburser } from '../src/core/disburser';
import { TESTNET, USDC, XLM_SAC } from '../src/core/network';
import { submitAndWait, transactionOutcome } from '../src/core/submit';
import { buildTrustAuthEntry } from '../src/core/trust-auth';

const hash = 'ab'.repeat(32);
const tx = { hash: () => Buffer.from(hash, 'hex') } as unknown as Transaction;
const mockServer = (methods: object) => ({ getLatestLedger: async () => ({ closeTime: '1' }), ...methods }) as unknown as rpc.Server;
afterEach(() => { vi.useRealTimers(); });

it('treats a timeout as unknown and keeps the local transaction hash', async () => {
  const server = mockServer({ sendTransaction: async () => ({ status: 'PENDING', hash }) });
  await expect(submitAndWait(server, tx, 0)).rejects.toMatchObject({ name: 'TxUnknownError', hash });
});

it('refuses an unexpected simulation source account before requesting authorization', async () => {
  const sender = Keypair.random();
  const simulateTransaction = vi.fn().mockResolvedValue({ error: 'unexpected simulation' });
  const server = mockServer({ getAccount: async () => new Account(Keypair.random().publicKey(), '12'), simulateTransaction });
  const client = new Disburser({ server, contractId: USDC.sac, networkPassphrase: TESTNET.networkPassphrase });
  await expect(client.prepareAdminCall('unbind', [], { admin: sender })).rejects.toThrow(/source account/i);
  expect(simulateTransaction).not.toHaveBeenCalled();
});

it('polls a duplicate by its original hash without submitting again', async () => {
  vi.useFakeTimers();
  const sendTransaction = vi.fn(async () => ({ status: 'DUPLICATE', hash }));
  const getTransaction = vi.fn(async () => ({ status: 'SUCCESS', txHash: hash, ledger: 20, resultXdr: { feeCharged: 1n } }));
  const result = expect(submitAndWait(mockServer({ sendTransaction, getTransaction }), tx)).resolves.toMatchObject({ hash, ledger: 20 });
  await Promise.all([result, vi.advanceTimersByTimeAsync(2000)]);
  expect(getTransaction).toHaveBeenCalledWith(hash);
  expect(sendTransaction).toHaveBeenCalledTimes(1);
});

it('requires continuous ledger coverage through expiry before releasing a missing transaction', async () => {
  const response = { status: 'NOT_FOUND', txHash: hash, oldestLedger: 5, latestLedger: 42, latestLedgerCloseTime: 200 };
  const server = mockServer({ getTransaction: async () => response });
  const check = () => transactionOutcome(server, { hash, beforeLedger: 10, maxTime: 200 });
  expect(await check()).toBe('unknown');
  response.latestLedgerCloseTime++;
  response.oldestLedger = 15;
  expect(await check()).toBe('unknown');
  response.oldestLedger = 5;
  expect(await check()).toBe('expired');
});

it.each(['contract', 'function', 'argument', 'subcall', 'source', 'address', 'duplicate', 'missing', 'valid'])(
  'checks the full admin invocation before signing (%s)', async (change) => {
    const admin = Keypair.random();
    const sender = Keypair.random();
    const recipient = Keypair.random().publicKey();
    const extra = buildTrustAuthEntry(recipient, USDC.sac, 8n);
    const saved = extra.toXdr('base64');
    const sign = vi.spyOn(admin, 'sign');
    const root = new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(change === 'contract' ? XLM_SAC : USDC.sac).toScAddress(),
        functionName: change === 'function' ? 'other' : 'set_officer',
        args: [change === 'argument' ? xdr.ScVal.scvI32(7) : xdr.ScVal.scvU32(7)],
      })),
      subInvocations: change === 'subcall' ? [extra.rootInvocation] : [],
    });
    const entry = new xdr.SorobanAuthorizationEntry({
      credentials: change === 'source' ? xdr.SorobanCredentials.sorobanCredentialsSourceAccount()
        : buildTrustAuthEntry(change === 'address' ? recipient : admin.publicKey(), USDC.sac, 1n).credentials,
      rootInvocation: root,
    });
    const auth = change === 'missing' ? [] : change === 'duplicate' ? [entry, entry] : [entry];
    const simulateTransaction = vi.fn().mockResolvedValueOnce({ result: { auth }, latestLedger: 120 })
      .mockResolvedValueOnce({ error: 'stop after signing' });
    const server = mockServer({ getAccount: async () => new Account(sender.publicKey(), '12'), simulateTransaction });
    const client = new Disburser({ server, contractId: USDC.sac, networkPassphrase: TESTNET.networkPassphrase });
    const result = client.prepareAdminCall('set_officer', [xdr.ScVal.scvU32(7)], { admin, sender }, [extra]);
    if (change === 'valid') {
      await expect(result).rejects.toThrow(/stop after signing/);
      expect(sign).toHaveBeenCalledOnce();
    } else {
      await expect(result).rejects.toThrow(/authorization/i);
      expect(sign).not.toHaveBeenCalled();
      expect(simulateTransaction).toHaveBeenCalledOnce();
    }
    expect(extra.toXdr('base64')).toBe(saved);
  });
