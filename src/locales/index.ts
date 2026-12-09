import { ja } from './ja';
import { vi } from './vi';
import type { Dictionary, Locale } from './types';

export type { Dictionary, Locale };

export const dictionaries: Record<Locale, Dictionary> = {
  ja,
  vi,
};

export function getDictionary(locale: Locale): Dictionary {
  return dictionaries[locale] ?? vi;
}
