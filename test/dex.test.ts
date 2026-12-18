import { describe, expect, it } from 'vitest';
import { bestStrictReceivePath, type StrictReceiveRecord } from '../src/core/dex';

const usdcHop = { asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: 'GISSUER' };

describe('DEX path choice for buying USDC with XLM', () => {
  const records: StrictReceiveRecord[] = [
    { source_asset_type: 'native', source_amount: '22.4300000', destination_amount: '50.0000000', path: [] },
    { source_asset_type: 'native', source_amount: '22.1000000', destination_amount: '50.0000000', path: [usdcHop] },
    { source_asset_type: 'credit_alphanum4', source_amount: '1.0000000', destination_amount: '50.0000000', path: [] },
  ];

  it('picks the cheapest XLM path and adds slippage to sendMax', () => {
    const best = bestStrictReceivePath(records, 500);
    expect(best.sourceAmount).toBe('22.1000000');
    // 22.1 * 1.05 = 23.205, rounded up to 7 decimals
    expect(best.sendMax).toBe('23.2050000');
    expect(best.path).toEqual([{ code: 'USDC', issuer: 'GISSUER' }]);
  });

  it('rounds sendMax up, never down', () => {
    const best = bestStrictReceivePath(
      [{ source_asset_type: 'native', source_amount: '0.0000001', destination_amount: '1', path: [] }],
      100,
    );
    expect(best.sendMax).toBe('0.0000002');
  });

  it('maps native hops to "native"', () => {
    const best = bestStrictReceivePath(
      [{ source_asset_type: 'native', source_amount: '1.0000000', destination_amount: '1', path: [{ asset_type: 'native' }] }],
      0,
    );
    expect(best.path).toEqual(['native']);
    expect(best.sendMax).toBe('1.0000000');
  });

  it('fails clearly when the DEX has no XLM path', () => {
    expect(() => bestStrictReceivePath([records[2]!], 500)).toThrow(/no XLM path/);
    expect(() => bestStrictReceivePath([], 500)).toThrow(/no XLM path/);
  });
});
