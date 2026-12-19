/**
 * Income split · periods and the split itself. Pure; identical file in
 * flowe-desktop/src/lib (only the type import path differs), unit-tested in both.
 *
 * Period rule (pay cycle, the default)
 *   · A period starts on the day a Salary credit lands and ends the day before
 *     the next one. It is named after the month it funds: a salary from the
 *     15th on funds next month (27 Nov → "Dec 2026"), one before the 15th
 *     funds its own month (1 Oct → "Oct 2026").
 *   · A salary credit within 7 days of the last one (a bonus) joins that
 *     period. One under half the last salary (a small top-up filed as
 *     salary) is income but doesn't start a period.
 *   · No salary yet for a month: it starts on the usual pay day.
 *   Calendar mode: the 1st to the last day of the month.
 *
 * Split rule
 *   · Income is the base. Expenses go to Needs / Wants / Savings by their
 *     category's group (no group → Wants). Money moved into a Tabung or an
 *     asset (KWSP included) is Savings. Moves between your own bank and wallet
 *     accounts, and on from a Tabung, aren't new spending or saving: ignored.
 *   · Income not spent by the end of the period is Savings too ("unspent").
 *   · Overspent (outflow > income): the base is the outflow instead.
 *   · Needs % + Wants % + Savings % = exactly 100.0 (largest remainder).
 *
 * Dates are 'YYYY-MM-DD' strings in the device's local calendar, the same
 * clock every transaction date is written in.
 */
import type {
  IncomeSplit, IncomeSplitRow, IncomeSplitSuggestion, SplitBucket, SplitGroup, SplitPeriodInfo,
  SplitPeriodSettings, SplitTargets, StoredSplitGroup, TransactionType,
} from '../types/database.types';

export const DEFAULT_PAY_DAY = 25;
export const DEFAULT_PERIOD_SETTINGS: SplitPeriodSettings = { mode: 'pay_cycle', payDay: DEFAULT_PAY_DAY };
/** The income category whose credits start a pay cycle. */
export const SALARY_CATEGORY = 'salary';
/** Salary credits this close to the last one share its period. */
export const SAME_PERIOD_DAYS = 7;
/** A salary credit under this share of the last one doesn't start a period. */
export const MIN_SALARY_SHARE = 0.5;
/** A category with no group counts here. */
export const DEFAULT_GROUP: SplitGroup = 'wants';

// ─── Dates ───────────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, '0');
function parts(s: string): [number, number, number] {
  return [Number(s.slice(0, 4)), Number(s.slice(5, 7)), Number(s.slice(8, 10))];
}
/** y-m-d with overflow (month 13 → next January, day 0 → last day of the month before). */
function ymd(y: number, m: number, d: number): string {
  const t = new Date(Date.UTC(y, m - 1, d));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}
function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
export function addDays(s: string, n: number): string {
  const [y, m, d] = parts(s);
  return ymd(y, m, d + n);
}
function daysBetween(a: string, b: string): number {
  const [y1, m1, d1] = parts(a);
  const [y2, m2, d2] = parts(b);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}
/** 'YYYY-MM-01' of the month `delta` months from `month` ('YYYY-MM-..'). */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = parts(month);
  return ymd(y, m + delta, 1);
}
/** 'YYYY-MM-01' of a 'YYYY-MM-DD'. */
export function monthOfDate(date: string): string {
  return `${date.slice(0, 7)}-01`;
}
/** Today in the device's calendar. */
export function todayYMD(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "27 Nov – 28 Dec"; the years are added when the range crosses one ("29 Dec 2026 – 27 Jan 2027"). */
export function periodRangeLabel(p: { start: string; end: string }): string {
  const [y1, m1, d1] = parts(p.start);
  const [y2, m2, d2] = parts(p.end);
  const year = y1 !== y2;
  return `${d1} ${SHORT_MONTHS[m1 - 1]}${year ? ` ${y1}` : ''} – ${d2} ${SHORT_MONTHS[m2 - 1]}${year ? ` ${y2}` : ''}`;
}

// ─── Periods ─────────────────────────────────────────────────────────────────

export interface PayAnchor {
  /** The day the salary landed, 'YYYY-MM-DD'. */
  date: string;
  /** The month it funds, 'YYYY-MM-01'. */
  month: string;
}

/** The month a salary landing on `date` funds: from the 15th on, the next one. */
export function fundedMonth(date: string): string {
  return Number(date.slice(8, 10)) >= 15 ? shiftMonth(date, 1) : monthOfDate(date);
}

/**
 * The salary credits that start a period, oldest first; at most one per month
 * (the earliest). `credits` are Salary-category income transactions.
 */
export function payAnchors(credits: readonly { date: string; amount: number }[]): PayAnchor[] {
  const sorted = [...credits].filter((c) => c.amount > 0).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : b.amount - a.amount));
  const out: PayAnchor[] = [];
  let last: { date: string; amount: number } | null = null;
  for (const c of sorted) {
    if (last && daysBetween(last.date, c.date) < SAME_PERIOD_DAYS) continue;
    if (last && c.amount < last.amount * MIN_SALARY_SHARE) continue;
    last = c;
    const month = fundedMonth(c.date);
    if (!out.some((a) => a.month === month)) out.push({ date: c.date, month });
  }
  return out;
}

/** Where `month`'s period starts: its salary, else the usual pay day. */
function periodStart(month: string, anchors: readonly PayAnchor[], payDay: number): { start: string; projected: boolean } {
  const hit = anchors.find((a) => a.month === month);
  if (hit) return { start: hit.date, projected: false };
  // A pay day from the 15th on lands in the month before the one it funds.
  const [y, m] = parts(payDay >= 15 ? shiftMonth(month, -1) : month);
  return { start: ymd(y, m, Math.min(payDay, daysInMonth(y, m))), projected: true };
}

/** The dates of `month`'s period ('YYYY-MM-01'). */
export function splitPeriod(month: string, anchors: readonly PayAnchor[], settings: SplitPeriodSettings, today: string): SplitPeriodInfo {
  const key = monthOfDate(month);
  let start: string;
  let end: string;
  let projected = false;
  if (settings.mode === 'calendar') {
    const [y, m] = parts(key);
    start = key;
    end = ymd(y, m, daysInMonth(y, m));
  } else {
    const s = periodStart(key, anchors, settings.payDay);
    let next = periodStart(shiftMonth(key, 1), anchors, settings.payDay).start;
    if (next <= s.start) next = addDays(s.start, 30);
    start = s.start;
    end = addDays(next, -1);
    projected = s.projected;
  }
  return { month: key, start, end, mode: settings.mode, projected, inProgress: today >= start && today <= end };
}

/** The month whose period contains `date`. */
export function periodMonthOf(date: string, anchors: readonly PayAnchor[], settings: SplitPeriodSettings): string {
  if (settings.mode === 'calendar') return monthOfDate(date);
  const base = monthOfDate(date);
  for (const delta of [0, 1, -1, 2]) {
    const m = shiftMonth(base, delta);
    const p = splitPeriod(m, anchors, settings, date);
    if (date >= p.start && date <= p.end) return m;
  }
  return base;
}

// ─── The split ───────────────────────────────────────────────────────────────

export interface SplitTransaction {
  date: string;
  type: TransactionType;
  category: string | null;
  amount: number;
  from_account_id: string | null;
  to_account_id: string | null;
  asset_id: string | null;
}

export interface SplitHistoryRow {
  /** 'YYYY-MM-01', or '-infinity' for "before the first change". */
  effective_month: string;
  needs: number;
  wants: number;
  invest: number;
  groups: Record<string, StoredSplitGroup>;
}

export interface SplitInputs {
  transactions: readonly SplitTransaction[];
  accounts: readonly { id: string; name: string; type: string }[];
  assets: readonly { id: string; name: string; type: string }[];
  /** Today's groups (category_groups). */
  groups: Record<string, StoredSplitGroup>;
  /** Today's targets (settings). */
  targets: SplitTargets;
  /** Groups and targets in force from a month on (income_split_history). */
  history: readonly SplitHistoryRow[];
  settings: SplitPeriodSettings;
}

/** A stored group as a bucket: Skip (before 20261213) and anything unknown count as Wants. */
export function bucketOf(group: string | null | undefined): SplitGroup {
  return group === 'needs' || group === 'wants' || group === 'savings' ? group : DEFAULT_GROUP;
}

const anchorCache = new WeakMap<object, PayAnchor[]>();
/** The inputs' salary anchors (memoised per inputs object). */
export function inputAnchors(inputs: SplitInputs): PayAnchor[] {
  let a = anchorCache.get(inputs);
  if (!a) {
    a = payAnchors(inputs.transactions.filter((t) => t.type === 'income' && t.category === SALARY_CATEGORY).map((t) => ({ date: t.date, amount: Number(t.amount) })));
    anchorCache.set(inputs, a);
  }
  return a;
}

/** The earliest transaction date, or null with none. */
export function firstTransactionDate(inputs: SplitInputs): string | null {
  let first: string | null = null;
  for (const t of inputs.transactions) if (!first || t.date < first) first = t.date;
  return first;
}

/** Every expense category that has transactions, for the bucket pickers. */
export function expenseCategoriesSeen(inputs: SplitInputs): string[] {
  return [...new Set(inputs.transactions.filter((t) => t.type === 'expense').map((t) => t.category ?? 'others'))].sort();
}

const cents = (n: number) => Math.round(n * 100) / 100;

/**
 * Tenths of a percent for each part of `base`, adding up to exactly 1000
 * (largest remainder; ties go to the earlier part).
 */
export function splitTenths(amounts: readonly number[], base: number): number[] {
  if (base <= 0) return amounts.map(() => 0);
  const raw = amounts.map((a) => (Math.max(0, a) * 1000) / base);
  const floors = raw.map(Math.floor);
  let rest = 1000 - floors.reduce((s, n) => s + n, 0);
  const order = raw.map((r, i) => ({ i, frac: r - floors[i] })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; rest > 0 && k < order.length; k++, rest--) floors[order[k].i]++;
  return floors;
}

/** The groups and targets in force for `month`: the latest history row from it or before, else today's. */
function inForce(inputs: SplitInputs, month: string): { groups: Record<string, StoredSplitGroup>; targets: SplitTargets } {
  let best: SplitHistoryRow | null = null;
  for (const h of inputs.history) {
    const eff = h.effective_month === '-infinity' ? '' : h.effective_month.slice(0, 10);
    if (eff <= month && (!best || eff > (best.effective_month === '-infinity' ? '' : best.effective_month.slice(0, 10)))) best = h;
  }
  return best
    ? { groups: best.groups ?? {}, targets: { needs: Number(best.needs), wants: Number(best.wants), invest: Number(best.invest) } }
    : { groups: inputs.groups, targets: inputs.targets };
}

type RowGroup = IncomeSplitRow['group'];

/** `month`'s split ('YYYY-MM-01'). `today` decides which period is in progress. */
export function computeIncomeSplit(inputs: SplitInputs, month: string, today: string = todayYMD()): IncomeSplit {
  const period = splitPeriod(month, inputAnchors(inputs), inputs.settings, today);
  const { groups, targets } = inForce(inputs, period.month);
  const accounts = new Map(inputs.accounts.map((a) => [a.id, a]));
  const assets = new Map(inputs.assets.map((a) => [a.id, a]));
  const inPeriod = inputs.transactions.filter((t) => t.date >= period.start && t.date <= period.end);

  let income = 0;
  const rows = new Map<string, { kind: IncomeSplitRow['kind']; category: string | null; label: string | null; group: RowGroup; amount: number }>();
  const add = (key: string, row: { kind: IncomeSplitRow['kind']; category: string | null; label: string | null; group: RowGroup }, amount: number) => {
    const r = rows.get(key);
    if (r) r.amount += amount;
    else rows.set(key, { ...row, amount });
  };

  for (const t of inPeriod) {
    const amount = Number(t.amount);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    if (t.type === 'income') { income += amount; continue; }
    if (t.type === 'expense') {
      const cat = t.category ?? 'others';
      const bucket = bucketOf(groups[cat]);
      add(`category:${cat}`, { kind: 'category', category: cat, label: null, group: bucket === 'savings' ? 'invest' : bucket }, amount);
      continue;
    }
    if (t.type !== 'transfer' && t.type !== 'tabung_topup') continue;
    const from = t.from_account_id ? accounts.get(t.from_account_id) : undefined;
    // Money already in a Tabung moving on (Tabung → Tabung or → an asset) was saved before: not new savings.
    if (from?.type === 'tabung') continue;
    const to = t.to_account_id ? accounts.get(t.to_account_id) : undefined;
    if (to?.type === 'tabung') {
      add(`tabung:${to.id}`, { kind: 'tabung', category: null, label: `Tabung · ${to.name}`, group: 'invest' }, amount);
    } else if (t.type === 'transfer' && !t.to_account_id) {
      const asset = t.asset_id ? assets.get(t.asset_id) : undefined;
      const name = asset?.name ?? t.category ?? 'Investment';
      add(`asset:${t.asset_id ?? t.category ?? ''}`, { kind: 'asset', category: null, label: `${name} top-up`, group: 'invest' }, amount);
    }
  }

  income = cents(income);
  const list = [...rows.entries()].map(([key, r]) => ({ key: r.kind === 'category' ? r.category! : key, ...r, amount: cents(r.amount) }));
  const sum = (g: RowGroup) => cents(list.filter((r) => r.group === g).reduce((s, r) => s + r.amount, 0));
  const needs = sum('needs');
  const wants = sum('wants');
  const saved = sum('invest');
  const outflow = cents(needs + wants + saved);

  if (income <= 0) {
    return { month: period.month, period, state: 'empty', income: 0, outflow, targets, buckets: null, rows: [], suggestions: [] };
  }

  const overspent = outflow > income;
  const unspent = overspent ? 0 : cents(income - outflow);
  const base = overspent ? outflow : income;
  const [tN, tW, tS, tU] = splitTenths([needs, wants, saved, unspent], base);
  const bucket = (amount: number, tenths: number): SplitBucket => ({ amount, pct: tenths / 10 });
  const buckets = {
    needs: bucket(needs, tN),
    wants: bucket(wants, tW),
    invest: bucket(cents(saved + unspent), tS + tU),
    saved: bucket(saved, tS),
    unspent: bucket(unspent, tU),
  };

  const order: Record<RowGroup, number> = { needs: 0, wants: 1, invest: 2 };
  const splitRows: IncomeSplitRow[] = list
    .sort((a, b) => order[a.group] - order[b.group] || b.amount - a.amount || (a.key < b.key ? -1 : 1))
    .map((r) => ({ kind: r.kind, key: r.key, category: r.category, label: r.label, group: r.group, amount: r.amount, pct: Math.round((r.amount * 1000) / base) / 10 }));

  return {
    month: period.month,
    period,
    state: overspent ? 'overspent' : 'ok',
    income,
    outflow,
    targets,
    buckets,
    rows: splitRows,
    suggestions: suggestionsFor(income, buckets, targets, splitRows),
  };
}

/** At most 3, in rule order. */
function suggestionsFor(income: number, b: NonNullable<IncomeSplit['buckets']>, t: SplitTargets, rows: readonly IncomeSplitRow[]): IncomeSplitSuggestion[] {
  const out: IncomeSplitSuggestion[] = [];
  // 1. Money moved to savings is under target while some income is unspent.
  const targetAmount = cents((income * t.invest) / 100);
  const gap = cents(targetAmount - b.saved.amount);
  if (b.saved.pct < t.invest && b.unspent.amount > 0 && gap > 0) {
    out.push({ kind: 'invest_below_target', amount: Math.ceil(Math.min(gap, b.unspent.amount)), target_pct: t.invest, current_pct: b.saved.pct, target_amount: targetAmount });
  }
  // 2. More than 10% of income still unspent.
  if (b.unspent.pct > 10) out.push({ kind: 'unspent', amount: b.unspent.amount, pct: b.unspent.pct });
  // 3–4. Needs / Wants over target → the biggest category in it.
  for (const g of ['needs', 'wants'] as const) {
    if (b[g].pct <= t[g]) continue;
    const big = rows.filter((r) => r.group === g).sort((x, y) => y.amount - x.amount)[0];
    if (!big) continue;
    const category = big.category ?? big.label ?? '';
    out.push(g === 'needs'
      ? { kind: 'needs_over_target', category, amount: big.amount, pct: b.needs.pct, target_pct: t.needs }
      : { kind: 'wants_over_target', category, amount: big.amount, pct: b.wants.pct, target_pct: t.wants });
  }
  return out.slice(0, 3);
}
