/**
 * Browser entry for the insecure-context check page (bundled into one HTML file).
 * Open it over plain http from another device, e.g. http://192.168.x.x:8787.
 */
import qrcode from 'qrcode-generator';
import { installNetworkGuard, runChecks, type CheckReport } from './checks';

const guard = installNetworkGuard();

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

function render(report: CheckReport, totalMs: number): void {
  const insecure = report.isSecureContext === false && report.cryptoSubtle === 'undefined';
  const rows = report.steps
    .map(
      (s) =>
        `<tr class="${s.ok ? 'ok' : 'bad'}"><td>${s.ok ? 'OK' : 'FAIL'}</td><td>${esc(s.name)}</td><td>${s.ms.toFixed(1)} ms</td><td>${esc(s.detail)}</td></tr>`,
    )
    .join('');
  let qrSvg = '';
  if (report.authEntryBase64) {
    const qr = qrcode(0, 'L');
    qr.addData(report.authEntryBase64, 'Byte');
    qr.make();
    qrSvg = qr.createSvgTag({ cellSize: 3, margin: 4, scalable: true });
  }
  const root = document.getElementById('app')!;
  root.innerHTML = `
    <h1 class="${report.pass ? 'ok' : 'bad'}">${report.pass ? 'PASS' : 'FAIL'}</h1>
    <table class="env">
      <tr><th>window.isSecureContext</th><td>${String(report.isSecureContext)}</td></tr>
      <tr><th>typeof crypto.subtle</th><td>${esc(report.cryptoSubtle)}</td></tr>
      <tr><th>typeof crypto.getRandomValues</th><td>${esc(report.getRandomValues)}</td></tr>
      <tr><th>network attempts</th><td>${report.networkAttempts.length}${report.networkAttempts.length ? ': ' + esc(report.networkAttempts.join(', ')) : ''}</td></tr>
      <tr><th>origin</th><td>${esc(location.origin)}</td></tr>
      <tr><th>insecure context confirmed</th><td>${insecure ? 'yes' : 'no (open via LAN IP over http to test)'}</td></tr>
      <tr><th>total</th><td>${totalMs.toFixed(1)} ms</td></tr>
    </table>
    <table class="steps">${rows}</table>
    <div class="qr">${qrSvg}</div>
    <p class="note">Test keys only. Nothing leaves this page.</p>`;
  document.title = report.pass ? 'PASS' : 'FAIL';
}

async function main(): Promise<void> {
  const t0 = performance.now();
  const report = await runChecks();
  report.networkAttempts = [...guard.attempts];
  if (report.networkAttempts.length) report.pass = false;
  render(report, performance.now() - t0);
}

main().catch((e: unknown) => {
  document.title = 'FAIL';
  document.getElementById('app')!.textContent = `FAIL: ${e instanceof Error ? e.message : String(e)}`;
});
