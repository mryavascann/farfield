import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import qrcode from 'qrcode-generator';
import { TESTNET, USDC } from '../src/core/network';
import { createKioskServer } from './kiosk-server';

async function fetchLatestLedger() {
  const response = await fetch(TESTNET.rpcUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getLatestLedger' }),
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error(`Soroban RPC returned HTTP ${response.status}`);
  const { result } = await response.json() as { result?: { sequence: number; closeTime?: string } };
  if (!result) throw new Error('Soroban RPC did not return a latest ledger');
  return {
    ledger: result.sequence,
    unixSeconds: result.closeTime === undefined ? Math.floor(Date.now() / 1000) : Number(result.closeTime),
  };
}

async function main(): Promise<void> {
  const port = Number(process.env.SEEDPOD_KIOSK_PORT ?? '8080');
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid SEEDPOD_KIOSK_PORT');
  const server = createKioskServer({
    html: await readFile(new URL('../dist/recipient.html', import.meta.url), 'utf8'),
    stateDir: process.env.SEEDPOD_STATE_DIR ?? '.seedpod',
    networkPassphrase: TESTNET.networkPassphrase,
    usdcSac: USDC.sac,
    programName: process.env.SEEDPOD_PROGRAM_NAME?.trim() || 'Seedpod',
    onlineUrl: process.env.SEEDPOD_ONLINE_URL?.trim() || undefined,
    fetchLatestLedger,
  });
  await server.ready;
  server.listen(port, '0.0.0.0');
  await once(server, 'listening');
  const bound = server.address();
  if (!bound || typeof bound === 'string') throw new Error('Kiosk did not bind a TCP port');
  console.log(`Kiosk listening on 0.0.0.0:${bound.port}`);
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      const url = `http://${entry.address}:${bound.port}/`;
      const qr = qrcode(0, 'M');
      qr.addData(url, 'Byte');
      qr.make();
      console.log(url);
      console.log(qr.createASCII(1, 4));
    }
  }
  console.log('Connect the phone to the same Wi-Fi, then scan.');
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Could not start the kiosk');
  process.exitCode = 1;
});
