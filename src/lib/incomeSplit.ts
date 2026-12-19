/**
 * Desktop L · Income split and net worth: turning the server's answers into
 * what the screens show. Pure; shared with the app (identical file in
 * flowe-akmal/src/lib, only import paths differ) and unit-tested.
 *
 * The split itself is computed in one place, lib/splitPeriod
 * (computeIncomeSplit); net worth by net_worth_breakdown(). This module only
 * parses the server's net worth, validates targets and words the split — no
 * maths that could disagree with either.
 */
import { formatRM } from './money';
import type { IncomeSplit, IncomeSplitSuggestion, NetWorthBreakdown, SplitPeriodMode, SplitTargets } from '../types/database.types';

export const DEFAULT_SPLIT_TARGETS: SplitTargets = { needs: 50, wants: 30, invest: 20 };

export const SPLIT_GROUP_LABEL = {
  needs: 'Needs',
  wants: 'Wants',
  invest: 'Investments & savings',
  /** The lighter part of the Savings segment: income not spent by the period's end. */
  unspent: 'Savings (unspent)',
} as const;

/** Short group label used in the table and the drawer ("Savings"). */
export const SPLIT_GROUP_SHORT = { needs: 'Needs', wants: 'Wants', invest: 'Savings', unspent: 'Unspent' } as const;

/** The "?" next to the guide. */
export function splitGuideHelp(mode: SplitPeriodMode): string {
  return mode === 'calendar'
    ? 'Percent of your income for this month. Unspent money counts as savings.'
    : 'Percent of your income for this pay cycle. Unspent money counts as savings.';
}

export const SPLIT_DISCLAIMER = 'A general guide, not financial advice.';

/** Edit groups: a save is snapshotted per month (migration 20261125), so it never rewrites earlier months. */
export const SPLIT_HISTORY_NOTE = 'Changes apply from this month on. Past months keep the groups and targets they had.';

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};
/** Parses net_worth_breakdown()'s JSON. */
export function parseNetWorthBreakdown(raw: unknown): NetWorthBreakdown {
  const r = (raw ?? {}) as Record<string, any>;
  return {
    total_assets: num(r.total_assets),
    total_liabilities: num(r.total_liabilities),
    net_worth: num(r.net_worth),
    cash_accounts: num(r.cash_accounts),
    groups: (Array.isArray(r.groups) ? r.groups : []).map((g: any) => ({
      key: String(g.key) as NetWorthBreakdown['groups'][number]['key'],
      total: num(g.total),
      count: num(g.count),
      share_pct: num(g.share_pct),
    })),
    liabilities: (Array.isArray(r.liabilities) ? r.liabilities : []).map((l: any) => ({
      id: String(l.id), name: String(l.name ?? ''), type: l.type, amount_owed: num(l.amount_owed),
    })),
  };
}

export function targetsTotal(t: SplitTargets): number {
  return t.needs + t.wants + t.invest;
}

/**
 * The Edit groups drawer's inline error, or null when the targets are valid
 * (each a whole number 0–100, together exactly 100). The server rejects the
 * same cases (settings_split_targets_check, save_income_split_groups).
 */
export function targetsProblem(t: SplitTargets): string | null {
  const vals = [t.needs, t.wants, t.invest];
  if (vals.some((v) => !Number.isInteger(v) || v < 0 || v > 100)) return 'Each target is a whole number from 0 to 100.';
  const total = targetsTotal(t);
  return total === 100 ? null : `Targets add up to ${total}%. Make them 100%.`;
}

/** "Guide: 50 / 30 / 20". */
export function guideLabel(t: SplitTargets): string {
  return `Guide: ${t.needs} / ${t.wants} / ${t.invest}`;
}

/** 1 dp for cards and the table ("46.6%", "0.0%", "−13.0%"). */
export function pct1(n: number): string {
  const v = Math.round(n * 10) / 10;
  return `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}%`;
}

/** Trims ".0" in running copy ("72%", "11.2%"). */
export function pctShort(n: number): string {
  const v = Math.round(n * 10) / 10;
  const s = Number.isInteger(v) ? String(Math.abs(v)) : Math.abs(v).toFixed(1);
  return `${v < 0 ? '−' : ''}${s}%`;
}

/** Whole-ringgit amount for a suggestion headline ("RM 390"). */
function wholeRM(n: number): string {
  return `RM ${Math.round(n).toLocaleString('en-MY')}`;
}

export interface SuggestionCopy {
  title: string;
  body: string;
  /** Button label. */
  action: 'Top up a Tabung' | 'Move to Tabung' | 'View transactions';
  /** Where the button goes. */
  target: 'tabung' | 'transactions';
  /** For 'transactions': the category to filter by. */
  category?: string;
}

/**
 * The suggestion card copy (dl-split, dl-split-over).
 * @param monthName e.g. "November"
 * @param categoryName resolves a category slug/name to its display label
 */
export function suggestionCopy(s: IncomeSplitSuggestion, monthName: string, categoryName: (c: string) => string): SuggestionCopy {
  switch (s.kind) {
    case 'invest_below_target':
      return {
        title: `Move ${wholeRM(s.amount)} a month to reach ${s.target_pct}%`,
        body: `Money moved to savings is ${pctShort(s.current_pct)} of income. The guide is ${s.target_pct}% (${formatRM(s.target_amount)}).`,
        action: 'Top up a Tabung', target: 'tabung',
      };
    case 'unspent':
      return {
        title: `${formatRM(s.amount)} is still unspent`,
        body: `${pctShort(s.pct)} of ${monthName}’s income counts as savings while it sits in your accounts. Move it to a Tabung to keep it.`,
        action: 'Move to Tabung', target: 'tabung',
      };
    case 'needs_over_target':
      return {
        title: `${categoryName(s.category)} is your biggest need: ${formatRM(s.amount)}`,
        body: `Needs are ${pctShort(s.pct)} of income against a ${s.target_pct}% guide.`,
        action: 'View transactions', target: 'transactions', category: s.category,
      };
    case 'wants_over_target':
      return {
        title: `${categoryName(s.category)} is your biggest want: ${formatRM(s.amount)}`,
        body: `Wants are ${pctShort(s.pct)} of income against a ${s.target_pct}% guide.`,
        action: 'View transactions', target: 'transactions', category: s.category,
      };
  }
}

/** Overspent amount (positive RM): outflow beyond income, else 0. */
export function overspentBy(split: IncomeSplit): number {
  if (split.state !== 'overspent') return 0;
  return Math.round((split.outflow - split.income) * 100) / 100;
}

/** "113%" of income used (outflow ÷ income), for the overspent chip. */
export function incomeUsedPct(split: IncomeSplit): number {
  if (split.income <= 0) return 0;
  return Math.round((split.outflow / split.income) * 1000) / 10;
}
