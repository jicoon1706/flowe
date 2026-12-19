import { supabase } from '../lib/supabase';
import { fromSupabaseError, type Result, type SupabaseError } from '../utils/result';
import { DEFAULT_SPLIT_TARGETS, targetsProblem } from '../lib/incomeSplit';
import { DEFAULT_PERIOD_SETTINGS, type SplitHistoryRow, type SplitInputs, type SplitTransaction } from '../lib/splitPeriod';
import { fetchAllPages } from './transactions.repository';
import type { CategoryGroup, SplitGroup, SplitPeriodSettings, SplitTargets, StoredSplitGroup } from '../types';

export interface CategoryGroupChange {
  /** transactions.category: a built-in slug or a custom category's name. */
  category: string;
  group: SplitGroup;
}

/** settings → targets and period settings; defaults for a missing row or a column not migrated yet. */
function readSettings(row: Record<string, unknown> | null): { targets: SplitTargets; settings: SplitPeriodSettings } {
  if (!row) return { targets: { ...DEFAULT_SPLIT_TARGETS }, settings: { ...DEFAULT_PERIOD_SETTINGS } };
  const payDay = Number(row.split_pay_day);
  return {
    targets: {
      needs: Number(row.split_needs_pct ?? DEFAULT_SPLIT_TARGETS.needs),
      wants: Number(row.split_wants_pct ?? DEFAULT_SPLIT_TARGETS.wants),
      invest: Number(row.split_invest_pct ?? DEFAULT_SPLIT_TARGETS.invest),
    },
    settings: {
      mode: row.split_period_mode === 'calendar' ? 'calendar' : 'pay_cycle',
      payDay: Number.isInteger(payDay) && payDay >= 1 && payDay <= 31 ? payDay : DEFAULT_PERIOD_SETTINGS.payDay,
    },
  };
}

/**
 * Income split: what the split is computed from (lib/splitPeriod), the
 * user's category groups, targets and period settings. Groups and targets are
 * saved together by save_income_split_groups, which rejects targets that
 * don't add up to 100; period settings by save_income_split_period
 * (migration 20261213).
 */
export const incomeSplitRepository = {
  /** Everything one split needs, in one round of parallel reads. */
  async fetchInputs(): Promise<Result<SplitInputs, SupabaseError>> {
    const [tx, accounts, assets, groups, settings, history] = await Promise.all([
      fetchAllPages<SplitTransaction>((from, to) => supabase
        .from('transactions')
        .select('date, type, category, amount, from_account_id, to_account_id, asset_id')
        .order('date', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to)),
      supabase.from('accounts').select('id, name, type'),
      supabase.from('assets').select('id, name, type'),
      supabase.from('category_groups').select('category, split_group'),
      // '*' so a database without the 20261213 columns still answers (defaults then).
      supabase.from('settings').select('*').maybeSingle(),
      supabase.from('income_split_history').select('effective_month, needs, wants, invest, groups'),
    ]);
    const err = (tx.error ?? accounts.error ?? assets.error ?? groups.error ?? settings.error ?? history.error) as Parameters<typeof fromSupabaseError>[0] | null;
    if (err) return { ok: false, error: fromSupabaseError(err) };
    const s = readSettings(settings.data as Record<string, unknown> | null);
    return {
      ok: true,
      data: {
        transactions: tx.data.map((t) => ({ ...t, amount: Number(t.amount) })),
        accounts: accounts.data ?? [],
        assets: assets.data ?? [],
        groups: Object.fromEntries((groups.data ?? []).map((g) => [g.category, g.split_group as StoredSplitGroup])),
        targets: s.targets,
        history: (history.data ?? []) as SplitHistoryRow[],
        settings: s.settings,
      },
    };
  },

  /** The caller's groups. A category with no row counts as Wants. */
  async fetchGroups(): Promise<Result<CategoryGroup[], SupabaseError>> {
    const { data, error } = await supabase
      .from('category_groups')
      .select('id, user_id, category, split_group, created_at, updated_at')
      .order('category', { ascending: true });
    if (error) return { ok: false, error: fromSupabaseError(error) };
    return { ok: true, data: (data ?? []) as CategoryGroup[] };
  },

  /** The caller's targets; 50 / 30 / 20 when they have no settings row yet. */
  async fetchTargets(): Promise<Result<SplitTargets, SupabaseError>> {
    const res = await this.fetchSettings();
    return res.ok ? { ok: true, data: res.data.targets } : res;
  },

  /** Targets and period settings, with defaults for anything not set. */
  async fetchSettings(): Promise<Result<{ targets: SplitTargets; settings: SplitPeriodSettings }, SupabaseError>> {
    const { data, error } = await supabase.from('settings').select('*').maybeSingle();
    if (error) return { ok: false, error: fromSupabaseError(error) };
    return { ok: true, data: readSettings(data as Record<string, unknown> | null) };
  },

  /**
   * Saves groups and targets in one transaction. Checks the targets here too
   * so a bad total never makes a request; the server enforces the same rule.
   */
  async saveGroups(groups: CategoryGroupChange[], targets: SplitTargets): Promise<Result<void, SupabaseError>> {
    const problem = targetsProblem(targets);
    if (problem) return { ok: false, error: { code: '23514', message: problem } };
    const { error } = await supabase.rpc('save_income_split_groups', {
      p_groups: groups.map((g) => ({ category: g.category, group: g.group })),
      p_needs: targets.needs,
      p_wants: targets.wants,
      p_invest: targets.invest,
    });
    if (error) return { ok: false, error: fromSupabaseError(error) };
    return { ok: true, data: undefined };
  },

  /** Group by (pay cycle / calendar month) and the usual pay day. */
  async savePeriodSettings(s: SplitPeriodSettings): Promise<Result<void, SupabaseError>> {
    if (!Number.isInteger(s.payDay) || s.payDay < 1 || s.payDay > 31) {
      return { ok: false, error: { code: '23514', message: 'Pay day is a day of the month, 1 to 31.' } };
    }
    const { error } = await supabase.rpc('save_income_split_period', { p_mode: s.mode, p_pay_day: s.payDay });
    if (error) return { ok: false, error: fromSupabaseError(error) };
    return { ok: true, data: undefined };
  },
};
