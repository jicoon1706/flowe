/**
 * Desktop L · what the Income split screens draw from an income_split()
 * answer: the stacked bar (dl-cashflow-card, dl-split, dl-split-over), the
 * table rows' links (state 4) and the Edit groups category list (dl-edit-groups).
 * Pure, so it is unit-tested.
 */
import { pct1 } from './incomeSplit';
import { bucketOf } from './splitPeriod';
import type { IncomeSplit, IncomeSplitRow, SplitGroup, StoredSplitGroup } from '../types/database.types';

/** Bar parts: Savings is drawn as money moved ('invest') then the lighter unspent income. */
export type SplitPart = 'needs' | 'wants' | 'invest' | 'unspent';

export interface BarSegment {
  part: SplitPart;
  /** Width in % of the bar. */
  width: number;
}

export interface SplitBarModel {
  segments: BarSegment[];
  /** Overspent: where income (100%) falls on the bar, in % of its width; else null. */
  incomeAt: number | null;
  label: string;
}

/**
 * The 100% bar: Needs, Wants, Savings moved, Savings (unspent). The parts are
 * % of income and add up to 100. Overspent: they are % of what went out, and
 * a line marks where income ran out (income ÷ outflow: 100 ÷ 113 → 88.5%).
 */
export function splitBar(split: IncomeSplit): SplitBarModel | null {
  const b = split.buckets;
  if (!b) return null;
  const savings = b.unspent.amount > 0
    ? `Investments & savings ${b.invest.pct.toFixed(1)}% (${b.unspent.pct.toFixed(1)}% unspent)`
    : `Investments & savings ${b.invest.pct.toFixed(1)}%`;
  const label = `Income split: Needs ${b.needs.pct.toFixed(1)}%, Wants ${b.wants.pct.toFixed(1)}%, ${savings}`;
  const widths: Record<SplitPart, number> = { needs: b.needs.pct, wants: b.wants.pct, invest: b.saved.pct, unspent: b.unspent.pct };
  const segments = (['needs', 'wants', 'invest', 'unspent'] as const).filter((p) => widths[p] > 0).map((p) => ({ part: p, width: widths[p] }));
  const incomeAt = split.state === 'overspent' && split.outflow > 0 ? Math.round((split.income / split.outflow) * 10000) / 100 : null;
  return { segments, incomeAt, label };
}

/** A table row's name: the category's label, "Tabung · {name}" or "{asset} top-up". */
export function rowName(row: IncomeSplitRow, categoryLabel: (c: string) => string): string {
  return row.kind === 'category' && row.category ? categoryLabel(row.category) : row.label ?? '';
}

/**
 * Where a table row leads (spec §5.4.5 state 4): the category's transactions,
 * the Tabung's top-ups or the asset's transfers, for that month.
 * @param month 'YYYY-MM'
 */
export function rowHref(row: IncomeSplitRow, month: string): string {
  const q = new URLSearchParams();
  if (row.kind === 'category' && row.category) {
    q.set('category', row.category);
  } else if (row.kind === 'tabung') {
    q.set('types', 'tabung_topup');
    q.set('account', row.key.replace(/^tabung:/, ''));
  } else {
    q.set('types', 'transfer');
    q.set('search', (row.label ?? '').replace(/ top-up$/, ''));
  }
  q.set('month', month);
  return `/transactions?${q.toString()}`;
}

/** Group card line: "46.6% of income · guide 50%"; overspent "61.2% of spending · guide 50%". */
export function groupNote(pct: number, guide: number, overspent = false): string {
  return `${pct1(pct)} of ${overspent ? 'spending' : 'income'} · guide ${guide}%`;
}

export interface GroupCategory {
  category: string;
  label: string;
  custom: boolean;
  group: SplitGroup;
}

/**
 * Every expense category for the bucket pickers: built-ins, the user's custom
 * expense categories ("(custom)"), any other category that already has a
 * group row (the seeded Groceries / Leisure) and any category seen on an
 * expense (`seen`, e.g. one whose custom category was deleted). No group →
 * Wants, so nothing is unassigned. Needs, then Wants, then Savings; built-in
 * order, then by name, within each.
 */
export function groupCategories(
  builtins: readonly { id: string; name: string }[],
  custom: readonly { name: string }[],
  groups: Record<string, StoredSplitGroup>,
  seen: readonly string[] = [],
): GroupCategory[] {
  const out = new Map<string, GroupCategory>();
  builtins.forEach((b) => out.set(b.id, { category: b.id, label: b.name, custom: false, group: bucketOf(groups[b.id]) }));
  custom.forEach((c) => { if (!out.has(c.name)) out.set(c.name, { category: c.name, label: `${c.name} (custom)`, custom: true, group: bucketOf(groups[c.name]) }); });
  [...Object.keys(groups), ...seen].forEach((cat) => { if (!out.has(cat)) out.set(cat, { category: cat, label: cat, custom: false, group: bucketOf(groups[cat]) }); });
  const order: Record<SplitGroup, number> = { needs: 0, wants: 1, savings: 2 };
  const builtinIndex = (c: string) => { const i = builtins.findIndex((b) => b.id === c); return i === -1 ? builtins.length : i; };
  return [...out.values()].sort((a, b) => order[a.group] - order[b.group] || builtinIndex(a.category) - builtinIndex(b.category) || a.label.localeCompare(b.label));
}
