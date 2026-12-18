import qrcode from 'qrcode-generator';
import { isValidMnemonic, normalizeMnemonic } from '../core/mnemonic';

const PREFIX = 'SPB1:';
export const QR_MARGIN_MODULES = 4;

function checkedPhrase(text: string): string {
  const phrase = normalizeMnemonic(text);
  if (phrase.split(' ').length !== 12 || !isValidMnemonic(phrase)) throw new Error('Invalid backup phrase');
  return phrase;
}

export function encodeBackup(mnemonic: string): string {
  return PREFIX + checkedPhrase(mnemonic).toUpperCase();
}

export function decodeBackup(text: string): string {
  const trimmed = text.trim();
  return checkedPhrase(trimmed.slice(0, PREFIX.length).toUpperCase() === PREFIX ? trimmed.slice(PREFIX.length) : trimmed);
}

function alphanumericQr(text: string) {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Alphanumeric');
  qr.make();
  return qr;
}

export function createBackupQr(mnemonic: string) {
  return alphanumericQr(encodeBackup(mnemonic));
}

export function createRegistrationQr(token: string) {
  return alphanumericQr(token);
}
