import { type createBackupQr, QR_MARGIN_MODULES } from './backup';
import { copy, fill } from './strings';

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

export function backupPng(qr: ReturnType<typeof createBackupQr>, words: string[], code: string): string {
  const canvas = document.createElement('canvas');
  const width = 360;
  const cell = 4;
  const modules = qr.getModuleCount();
  const qrWidth = (modules + QR_MARGIN_MODULES * 2) * cell;
  const wordsTop = 68 + qrWidth;
  const warningTop = wordsTop + 6 * 27 + 34;
  const height = warningTop + 64;
  canvas.width = width * 2;
  canvas.height = height * 2;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is unavailable');
  context.scale(2, 2);
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.fillStyle = '#111';
  context.font = 'bold 26px sans-serif';
  context.fillText(copy.backupCard, 18, 35);

  const left = (width - qrWidth) / 2 + QR_MARGIN_MODULES * cell;
  const top = 46 + QR_MARGIN_MODULES * cell;
  for (let row = 0; row < modules; row++) {
    for (let col = 0; col < modules; col++) {
      if (qr.isDark(row, col)) context.fillRect(left + col * cell, top + row * cell, cell, cell);
    }
  }
  context.font = '21px sans-serif';
  words.forEach((word, index) => {
    const x = 20 + Math.floor(index / 6) * 172;
    const y = wordsTop + (index % 6) * 27;
    context.fillText(`${index + 1}. ${word}`, x, y);
  });
  context.font = 'bold 22px sans-serif';
  context.fillText(fill(copy.addressCode, { code }), 18, wordsTop + 6 * 27 + 1);
  context.font = '21px sans-serif';
  wrapLines(context, copy.backupWarning, width - 36).forEach((line, index) => {
    context.fillText(line, 18, warningTop + index * 23);
  });
  const url = canvas.toDataURL('image/png');
  if (!url.startsWith('data:image/png;')) throw new Error('PNG is unavailable');
  return url;
}
