import { describe, expect, it } from 'vitest';
import { operationResultCodes } from '../src/core/testnet';

const b64 = (hex: string) => Buffer.from(hex.replace(/\s/g, ''), 'hex').toString('base64');

describe('operation result codes', () => {
  it('names a failed classic payment to a missing account op_no_destination', () => {
    // feeCharged=100 | txFAILED(-1) | 1 result | opINNER | PAYMENT | PAYMENT_NO_DESTINATION(-5) | ext v0
    const xdr = b64('0000000000000064 ffffffff 00000001 00000000 00000001 fffffffb 00000000');
    expect(operationResultCodes(xdr)).toEqual(['op_no_destination']);
  });

  it('names a successful payment op_success', () => {
    const xdr = b64('0000000000000064 00000000 00000001 00000000 00000001 00000000 00000000');
    expect(operationResultCodes(xdr)).toEqual(['op_success']);
  });
});
