import { en } from './locales/en';
import { fr } from './locales/fr';
import { ht } from './locales/ht';
import { es } from './locales/es';
import { pt } from './locales/pt';
import { uk } from './locales/uk';
import { ru } from './locales/ru';
import { ar } from './locales/ar';
import { prs } from './locales/prs';
import { ps } from './locales/ps';
import { tr } from './locales/tr';
import { sw } from './locales/sw';
import { so } from './locales/so';
import { am } from './locales/am';
import { ha } from './locales/ha';
import { bn } from './locales/bn';
import { my } from './locales/my';
import { tl } from './locales/tl';

export type CopyKey = keyof typeof en;
export type RecipientCopy = Record<CopyKey, string>;

export const strings = { en, fr, ht, es, pt, uk, ru, ar, prs, ps, tr, sw, so, am, ha, bn, my, tl } as const;
export type Language = keyof typeof strings;
export const copy = strings.en;

export function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (match, field: string) => values[field] ?? match);
}
