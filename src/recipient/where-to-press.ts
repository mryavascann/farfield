import { pointAt, stopPointing } from '../shared/pointer';
import type { Language } from './strings';

/**
 * The pointer on this page: at the way to a key and through the backup, one press after the other.
 * With the code on screen there is nothing to press but to show it, so it goes away; only the practice
 * phone hands its registration to the panel beside it.
 */
export function showWhereToPress(root: HTMLElement, step: 'welcome' | 'backup' | 'hand-over' | undefined, language: Language): void {
  const waiting = step === 'backup' ? root.querySelector<HTMLInputElement>('.confirm-check input:not(:checked)') : null;
  const target = step && (waiting?.closest('label') ?? root.querySelector('.primary:not(:disabled)'));
  if (!target) return stopPointing();
  // Its two words are English; in the other languages the ring says enough.
  pointAt(target, { step: waiting ? `${step}/tick` : step, within: root, ...(language === 'en' ? {} : { label: '' }) });
}
