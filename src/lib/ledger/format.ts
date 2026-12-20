import { oreToSek } from '@/lib/money';
import type { CategoryNode } from './categories';

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** 1 234,50 kr — whole kronor without decimals. */
export function kr(ore: number): string {
  return `${oreToSek(ore).toLocaleString('sv-SE', { minimumFractionDigits: ore % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })} kr`;
}

export type CategoryOption = { id: string; label: string };

/** Picker options in tree order, children labelled "Parent › Child". */
export function categoryOptions(tree: CategoryNode[]): CategoryOption[] {
  const names = new Map(tree.map((c) => [c.id, c.name]));
  return tree.map((c) => ({ id: c.id, label: c.depth === 1 && c.parentId ? `${names.get(c.parentId)} › ${c.name}` : c.name }));
}

/** Where an action may send the browser back to: only a /ledger page. */
export function safeBack(raw: FormDataEntryValue | null, fallback = '/ledger/explorer'): string {
  const s = typeof raw === 'string' ? raw : '';
  return s.startsWith('/ledger/') && !s.startsWith('//') ? s : fallback;
}

export function withParam(href: string, key: string, value: string): string {
  const url = new URL(href, 'http://x');
  url.searchParams.set(key, value);
  return `${url.pathname}${url.search}`;
}
