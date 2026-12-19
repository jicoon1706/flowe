import { useEffect, useState } from 'react';
import { monthBounds, monthFromKey, type MonthBounds } from '../lib/splitMonth';
import { loadSplitMonthRange } from '../services/incomeSplitCache';
import { useSplitCacheGeneration } from './useIncomeSplit';

/**
 * Income split: the months the page may show — from the period holding the
 * user's first transaction to the period in progress (on 29 Dec, after the
 * salary, that is already January). Until they are known (`ready` false)
 * only the current calendar month counts. Re-read after transaction writes
 * and settings saves.
 */
export function useSplitBounds(): { bounds: MonthBounds; ready: boolean } {
  const generation = useSplitCacheGeneration();
  const [state, setState] = useState(() => ({ bounds: monthBounds(null), ready: false }));

  useEffect(() => {
    let live = true;
    loadSplitMonthRange().then((range) => {
      if (!live) return;
      const earliest = monthFromKey(range?.earliest);
      const latest = monthFromKey(range?.latest);
      setState({ bounds: earliest && latest ? { earliest, latest } : monthBounds(null), ready: true });
    });
    return () => { live = false; };
  }, [generation]);

  return state;
}
