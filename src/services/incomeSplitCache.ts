/**
 * Income split · what the split page, its history strip and the Cashflow card
 * share, so revisiting a period is instant and they can never disagree.
 * Identical file in flowe-desktop/src/lib/services (only import paths differ).
 *
 * - The inputs (transactions, accounts, groups, targets, period settings) are
 *   read once; every period's split is computed from them (lib/splitPeriod).
 * - Dropped whole when any transaction is written (onTransactionsChanged),
 *   after Edit groups or a bucket / period setting saves, and on reset /
 *   sign-out (clearIncomeSplitCache). Mounted hooks hear about it
 *   (subscribeIncomeSplits) and reload.
 * - Failures aren't cached; the next ask retries.
 */
import { incomeSplitRepository } from '../repositories/incomeSplit.repository';
import { onTransactionsChanged } from '../repositories/transactions.repository';
import { computeIncomeSplit, firstTransactionDate, inputAnchors, periodMonthOf, todayYMD, type SplitInputs } from '../lib/splitPeriod';
import type { IncomeSplit } from '../types';
import type { SupabaseError } from '../utils/result';

export interface SplitEntry {
  data: IncomeSplit | null;
  error: SupabaseError | null;
}

/** The months the split page may show, 'YYYY-MM-01': the first period with data to the one in progress. */
export interface SplitMonthRange {
  earliest: string;
  latest: string;
}

const months = new Map<string, SplitEntry>();
let inputs: Promise<{ data: SplitInputs | null; error: SupabaseError | null }> | null = null;
let generation = 0;
const listeners = new Set<() => void>();
let unsubscribe: (() => void) | null = null;

function drop(): void {
  generation++;
  months.clear();
  inputs = null;
}

/** Forget everything (reset all data, sign-out, a settings save). Mounted hooks reload. */
export function clearIncomeSplitCache(): void {
  drop();
  listeners.forEach((l) => l());
}

/** Calls `listener` after every clear. Starts watching transaction writes on first use. */
export function subscribeIncomeSplits(listener: () => void): () => void {
  if (!unsubscribe) unsubscribe = onTransactionsChanged(clearIncomeSplitCache);
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The inputs: cached, already on their way, or read now. */
export function loadSplitInputs(): Promise<{ data: SplitInputs | null; error: SupabaseError | null }> {
  if (!inputs) {
    const gen = generation;
    const request = incomeSplitRepository.fetchInputs().then((res) => {
      if (!res.ok && gen === generation) inputs = null; // retry next time
      return res.ok ? { data: res.data, error: null } : { data: null, error: res.error };
    });
    inputs = request;
  }
  return inputs;
}

/** The cached split for a month ('YYYY-MM-01'), without loading. */
export function peekIncomeSplit(monthStart: string): SplitEntry | null {
  return months.get(monthStart) ?? null;
}

/** The month's split, computed from the shared inputs. */
export function loadIncomeSplit(monthStart: string): Promise<SplitEntry> {
  const hit = months.get(monthStart);
  if (hit) return Promise.resolve(hit);
  const gen = generation;
  return loadSplitInputs().then((res): SplitEntry => {
    if (!res.data) return { data: null, error: res.error };
    const entry = { data: computeIncomeSplit(res.data, monthStart, todayYMD()), error: null };
    if (gen === generation) months.set(monthStart, entry);
    return entry;
  });
}

/** The first and the current period's months, or null on a failed read. */
export function loadSplitMonthRange(): Promise<SplitMonthRange | null> {
  return loadSplitInputs().then((res) => {
    if (!res.data) return null;
    const anchors = inputAnchors(res.data);
    const today = todayYMD();
    const latest = periodMonthOf(today, anchors, res.data.settings);
    const first = firstTransactionDate(res.data);
    const earliest = first ? periodMonthOf(first, anchors, res.data.settings) : latest;
    return { earliest: earliest < latest ? earliest : latest, latest };
  });
}
