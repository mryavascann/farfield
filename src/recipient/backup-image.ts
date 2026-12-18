import { type createBackupQr, QR_MARGIN_MODULES } from './backup';
import { copy, fill } from './strings';

const INK = '#12393d';
const MUTED = '#3f5e60';
const LINE = '#c3cac7';
const BODY = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const HEAD = '"Avenir Next Condensed", "Bahnschrift SemiCondensed", "Roboto Condensed", "Arial Narrow", system-ui, sans-serif';
const MONO = 'ui-monospace, "SF Mono", "Cascadia Mono", "Roboto Mono", Menlo, Consolas, monospace';

function wrapLines(context: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (line && context.measureText(next).width > width) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  return [...lines, line];
}

export async function backupPng(qr: ReturnType<typeof createBackupQr>, words: string[], code: string, keyLines: readonly [string, string]): Promise<Blob> {
  const canvas = document.createElement('canvas');
  const width = 360;
  const cell = 4;
  const modules = qr.getModuleCount();
  const qrWidth = (modules + QR_MARGIN_MODULES * 2) * cell;
  const band = 44;
  const qrTop = band + 4;
  const wordsTop = qrTop + qrWidth + 24;
  const rowHeight = 28;
  const codeRule = wordsTop + 5 * rowHeight + 18;
  const codeTop = codeRule + 16;
  const codeBox = 52;
  const keyLabel = codeTop + codeBox + 26;
  const keyTop = keyLabel + 22;
  const keyRowHeight = 21;
  const warningTop = keyTop + (keyLines.length - 1) * keyRowHeight + 30;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is unavailable');
  context.font = `bold 18px ${BODY}`;
  const warning = wrapLines(context, copy.backupWarning, width - 36);
  const height = warningTop + (warning.length - 1) * 23 + 24;
  canvas.width = width * 2;
  canvas.height = height * 2;
  context.scale(2, 2);
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);

  // Title band. It ends above the QR's quiet zone, which stays white.
  context.fillStyle = INK;
  context.fillRect(0, 0, width, band);
  context.fillStyle = '#fff';
  context.font = `bold 24px ${HEAD}`;
  context.fillText(copy.backupCard, 18, 30);

  // QR: black modules on white with the full quiet zone, unchanged scale.
  context.fillStyle = '#111';
  const left = (width - qrWidth) / 2 + QR_MARGIN_MODULES * cell;
  const top = qrTop + QR_MARGIN_MODULES * cell;
  for (let row = 0; row < modules; row++) {
    for (let col = 0; col < modules; col++) {
      if (qr.isDark(row, col)) context.fillRect(left + col * cell, top + row * cell, cell, cell);
    }
  }

  // Recovery words in two numbered columns.
  words.forEach((word, index) => {
    const x = 18 + Math.floor(index / 6) * 172;
    const y = wordsTop + (index % 6) * rowHeight;
    context.fillStyle = MUTED;
    context.font = `15px ${MONO}`;
    context.textAlign = 'right';
    context.fillText(`${index + 1}`, x + 20, y);
    context.textAlign = 'left';
    context.fillStyle = INK;
    context.font = `600 21px ${BODY}`;
    context.fillText(word, x + 30, y);
  });

  context.fillStyle = LINE;
  context.fillRect(18, codeRule, width - 36, 1);

  // Address code: label, then the four digits spaced in a box, as on the screens.
  const label = fill(copy.addressCode, { code });
  const at = label.lastIndexOf(code);
  const prefix = (at >= 0 ? label.slice(0, at) : label).trim();
  context.fillStyle = INK;
  context.font = `600 18px ${BODY}`;
  context.textBaseline = 'middle';
  context.fillText(prefix, 18, codeTop + codeBox / 2);
  const labelWidth = context.measureText(prefix).width;
  if (at >= 0) {
    context.font = `bold 34px ${MONO}`;
    const digit = context.measureText('0').width;
    const gap = 8;
    const boxWidth = code.length * digit + (code.length - 1) * gap + 24;
    const boxLeft = Math.min(width - 18 - boxWidth, 18 + labelWidth + 14);
    context.lineWidth = 2;
    context.strokeStyle = INK;
    context.strokeRect(boxLeft + 1, codeTop + 1, boxWidth - 2, codeBox - 2);
    [...code].forEach((char, index) => {
      context.fillText(char, boxLeft + 12 + index * (digit + gap), codeTop + codeBox / 2 + 1);
    });
  }
  context.textBaseline = 'alphabetic';

  context.fillStyle = INK;
  context.font = `600 15px ${BODY}`;
  context.fillText(copy.backupSecretKey, 18, keyLabel);
  context.font = `16px ${MONO}`;
  keyLines.forEach((line, index) => {
    context.fillText(line, 18, keyTop + index * keyRowHeight, width - 36);
  });

  context.font = `bold 18px ${BODY}`;
  warning.forEach((line, index) => {
    context.fillText(line, 18, warningTop + index * 23);
  });
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob?.type === 'image/png') resolve(blob);
      else reject(new Error('PNG is unavailable'));
    }, 'image/png');
  });
}
