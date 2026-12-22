/** What the network charges today for the records of one opening, on testnet and on mainnet. Reads settings only. */
import { rpc } from '@stellar/stellar-sdk';
import { openingRent, readPrice, rentPerKb } from '../src/core/rent';
import { TESTNET } from '../src/core/network';

for (const [name, url] of [['testnet', TESTNET.rpcUrl], ['mainnet', 'https://mainnet.sorobanrpc.com']] as const) {
  try {
    const { settings } = await readPrice(new rpc.Server(url));
    const gb = (bytes: bigint) => (Number(bytes) / 1e9).toFixed(2);
    console.log(`${name}: ${gb(settings.stateBytes)} GB stored, target ${gb(settings.targetBytes)} GB, ${rentPerKb(settings)} stroops per KB, ${(Number(openingRent(settings)) / 1e7).toFixed(4)} XLM rent for one opening`);
  } catch (error) {
    console.log(`${name}: not reachable (${error instanceof Error ? error.message : String(error)})`);
  }
}
