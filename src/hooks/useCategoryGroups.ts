import { useCallback, useEffect, useRef, useState } from 'react';
import { incomeSplitRepository, type CategoryGroupChange } from '../repositories/incomeSplit.repository';
import { clearIncomeSplitCache, loadSplitInputs } from '../services/incomeSplitCache';
import { bucketOf, expenseCategoriesSeen } from '../lib/splitPeriod';
import type { SplitGroup, SplitPeriodSettings, SplitTargets, StoredSplitGroup } from '../types';
import type { SupabaseError } from '../utils/result';

interface Loaded {
  groups: Record<string, StoredSplitGroup>;
  targets: SplitTargets | null;
  period: SplitPeriodSettings | null;
  /** Expense categories that have transactions (so an unknown one still gets a picker). */
  seen: string[];
  error: SupabaseError | null;
}

/** Groups, targets and period settings in one answer. */
async function fetchAll(): Promise<Loaded> {
  const [g, s, inputs] = await Promise.all([incomeSplitRepository.fetchGroups(), incomeSplitRepository.fetchSettings(), loadSplitInputs()]);
  const empty = { groups: {}, targets: null, period: null, seen: [] };
  if (!g.ok) return { ...empty, error: g.error };
  if (!s.ok) return { ...empty, error: s.error };
  return {
    groups: Object.fromEntries(g.data.map((r) => [r.category, r.split_group])),
    targets: s.data.targets,
    period: s.data.settings,
    seen: inputs.data ? expenseCategoriesSeen(inputs.data) : [],
    error: null,
  };
}

/**
 * Income split: the user's category → Needs / Wants / Savings map, targets
 * and period settings, for Edit groups and Settings → Categories.
 * `groupOf` answers Wants for a category with no row. Each save writes and
 * re-reads, and drops the split cache so every split screen recomputes.
 * Pass `enabled = false` to skip loading until needed.
 */
export function useCategoryGroups(enabled = true) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [saving, setSaving] = useState(false);
  // Only the latest request may set state.
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++latest.current;
    const next = await fetchAll();
    if (request === latest.current) setLoaded(next);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const request = ++latest.current;
    fetchAll().then((next) => { if (request === latest.current) setLoaded(next); });
  }, [enabled]);

  const groups = loaded?.groups;
  const groupOf = useCallback((category: string): SplitGroup => bucketOf(groups?.[category]), [groups]);

  const save = useCallback(async (changes: CategoryGroupChange[], next: SplitTargets) => {
    setSaving(true);
    const res = await incomeSplitRepository.saveGroups(changes, next);
    setSaving(false);
    if (res.ok) { clearIncomeSplitCache(); await refresh(); }
    return res;
  }, [refresh]);

  const savePeriod = useCallback(async (next: SplitPeriodSettings) => {
    setSaving(true);
    const res = await incomeSplitRepository.savePeriodSettings(next);
    setSaving(false);
    if (res.ok) { clearIncomeSplitCache(); await refresh(); }
    return res;
  }, [refresh]);

  return {
    groups: groups ?? {},
    groupOf,
    targets: loaded?.targets ?? null,
    period: loaded?.period ?? null,
    seen: loaded?.seen ?? [],
    error: loaded?.error ?? null,
    loading: enabled && loaded === null,
    saving,
    refresh,
    save,
    savePeriod,
  };
}
