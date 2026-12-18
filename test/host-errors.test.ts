import { xdr } from '@stellar/stellar-sdk/base';
import { describe, expect, it } from 'vitest';
import { failureMentions, readHostFailure, scErrorText } from '../src/core/host-errors';

function diag(topics: xdr.ScVal[], data: xdr.ScVal): xdr.DiagnosticEvent {
  return new xdr.DiagnosticEvent({
    inSuccessfulContractCall: false,
    event: new xdr.ContractEvent({
      ext: xdr.ExtensionPoint.v0(),
      contractId: null,
      type: xdr.ContractEventType.diagnostic,
      body: xdr.ContractEventBody.v0(new xdr.ContractEventV0({ topics, data })),
    }),
  });
}

const sym = (s: string) => xdr.ScVal.scvSymbol(s);
const str = (s: string) => xdr.ScVal.scvString(s);

describe('host failure from diagnostic events', () => {
  it('formats errors like the host does', () => {
    expect(scErrorText(xdr.ScError.sceContract(4))).toBe('Error(Contract, #4)');
    expect(scErrorText(xdr.ScError.sceAuth(xdr.ScErrorCode.scecExistingValue))).toBe('Error(Auth, ExistingValue)');
  });

  it('names a contract error', () => {
    const f = readHostFailure([
      diag([sym('fn_call'), sym('pay_tranche')], xdr.ScVal.scvVoid()),
      diag([sym('error'), xdr.ScVal.scvError(xdr.ScError.sceContract(4))], str('escalating error to VM trap from failed host function call')),
    ]);
    expect(f.contractError).toBe('WrongTranche');
    expect(f.errors).toEqual(['Error(Contract, #4)']);
  });

  it('reads the host message of an auth error', () => {
    const f = readHostFailure([
      diag(
        [sym('error'), xdr.ScVal.scvError(xdr.ScError.sceAuth(xdr.ScErrorCode.scecExistingValue))],
        xdr.ScVal.scvVec([str('nonce already exists for address'), xdr.ScVal.scvU32(1)]),
      ),
    ]);
    expect(f.contractError).toBeUndefined();
    expect(f.errors).toEqual(['Error(Auth, ExistingValue)']);
    expect(failureMentions(f, 'nonce already exists')).toBe(true);
    expect(failureMentions(f, 'signature has expired')).toBe(false);
  });
});
