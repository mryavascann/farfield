import { PRODUCT_NAME } from '../src/core/brand';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import qrcode from 'qrcode-generator';
import { TEST_ANCHOR, TESTNET, USDC, testnetConnectSources } from '../src/core/network';
import { wasmSha256Hex } from '../src/core/org-setup';
import { testnetPanelConfig } from '../src/org/config';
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
  const port = Number(process.env.FARFIELD_KIOSK_PORT ?? '8080');
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid FARFIELD_KIOSK_PORT');
  const wasm = new Uint8Array(await readFile(new URL('../contracts/disburser/artifacts/disburser.wasm', import.meta.url)));
  const server = createKioskServer({
    html: await readFile(new URL('../dist/recipient.html', import.meta.url), 'utf8'),
    stateDir: process.env.FARFIELD_STATE_DIR ?? '.farfield',
    networkPassphrase: TESTNET.networkPassphrase,
    usdcSac: USDC.sac,
    programName: process.env.FARFIELD_PROGRAM_NAME?.trim() || PRODUCT_NAME,
    onlineUrl: process.env.FARFIELD_ONLINE_URL?.trim() || undefined,
    online: {
      horizonUrl: TESTNET.horizonUrl,
      usdcIssuer: USDC.issuer,
      explorerTxUrl: TESTNET.explorerTxBase,
      anchorHomeDomain: TEST_ANCHOR.homeDomain,
    },
    orgHtml: await readFile(new URL('../dist/org.html', import.meta.url), 'utf8'),
    orgConfig: testnetPanelConfig('kiosk', wasmSha256Hex(wasm)),
    wasm,
    connectSources: testnetConnectSources(),
    fetchLatestLedger,
  });
  await server.ready;
  server.listen(port, '0.0.0.0');
  await once(server, 'listening');
  const bound = server.address();
  if (!bound || typeof bound === 'string') throw new Error('Kiosk did not bind a TCP port');
  console.log(`Kiosk listening on 0.0.0.0:${bound.port}`);
  console.log(`Organisation panel: http://localhost:${bound.port}/org`);
  console.log(`Recipient page, online face (this machine only): http://localhost:${bound.port}/`);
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
