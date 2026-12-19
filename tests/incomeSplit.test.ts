// Income split · wording the split (the computation is in splitPeriod.test.ts).
import {
  guideLabel, incomeUsedPct, overspentBy, parseNetWorthBreakdown, pct1, pctShort, splitGuideHelp, suggestionCopy, targetsProblem,
} from '../src/lib/incomeSplit';
import type { IncomeSplit, IncomeSplitSuggestion } from '../src/types/database.types';

const PERIOD = { month: '2026-12-01', start: '2026-11-27', end: '2026-12-28', mode: 'pay_cycle' as const, projected: false, inProgress: true };
const OK: IncomeSplit = {
  month: '2026-12-01', period: PERIOD, state: 'ok', income: 4450, outflow: 2986.7,
  targets: { needs: 50, wants: 30, invest: 20 },
  buckets: {
    needs: { amount: 2073.91, pct: 46.6 }, wants: { amount: 412.79, pct: 9.3 },
    invest: { amount: 1963.3, pct: 44.1 }, saved: { amount: 500, pct: 11.2 }, unspent: { amount: 1463.3, pct: 32.9 },
  },
  rows: [],
  suggestions: [],
};
const OVER: IncomeSplit = { ...OK, state: 'overspent', outflow: 5028.5, buckets: null };

const names: Record<string, string> = { food: 'Food & Drink', shopping: 'Shopping' };
const label = (c: string) => names[c] ?? c;

describe('overspent', () => {
  it('reports the overspent amount and the % of income used (dl-split-over)', () => {
    expect(overspentBy(OVER)).toBe(578.5);
    expect(incomeUsedPct(OVER)).toBe(113);
  });
  it('is 0 when income covers everything', () => {
    expect(overspentBy(OK)).toBe(0);
  });
});

describe('suggestionCopy', () => {
  const below: IncomeSplitSuggestion = { kind: 'invest_below_target', amount: 390, target_pct: 20, current_pct: 11.2, target_amount: 890 };
  const unspent: IncomeSplitSuggestion = { kind: 'unspent', amount: 1463.3, pct: 32.9 };
  it('savings below target and unspent income', () => {
    expect(suggestionCopy(below, 'December', label)).toMatchObject({
      title: 'Move RM 390 a month to reach 20%',
      body: 'Money moved to savings is 11.2% of income. The guide is 20% (RM 890.00).',
      action: 'Top up a Tabung', target: 'tabung',
    });
    expect(suggestionCopy(unspent, 'December', label)).toMatchObject({
      title: 'RM 1,463.30 is still unspent',
      body: '32.9% of December’s income counts as savings while it sits in your accounts. Move it to a Tabung to keep it.',
      action: 'Move to Tabung', target: 'tabung',
    });
  });
  it('names the biggest category in an over-target group', () => {
    expect(suggestionCopy({ kind: 'needs_over_target', category: 'food', amount: 1150, pct: 72, target_pct: 50 }, 'October', label)).toMatchObject({
      title: 'Food & Drink is your biggest need: RM 1,150.00',
      body: 'Needs are 72% of income against a 50% guide.',
      action: 'View transactions', target: 'transactions', category: 'food',
    });
    expect(suggestionCopy({ kind: 'wants_over_target', category: 'shopping', amount: 1512.3, pct: 41, target_pct: 30 }, 'October', label)).toMatchObject({
      title: 'Shopping is your biggest want: RM 1,512.30',
      category: 'shopping',
    });
  });
  it('the guide tooltip', () => {
    expect(splitGuideHelp('pay_cycle')).toBe('Percent of your income for this pay cycle. Unspent money counts as savings.');
  });
});


describe('targets', () => {
  it('must add up to 100 (dl-edit-groups: 50 / 35 / 20 = 105%)', () => {
    expect(targetsProblem({ needs: 50, wants: 35, invest: 20 })).toBe('Targets add up to 105%. Make them 100%.');
    expect(targetsProblem({ needs: 50, wants: 30, invest: 10 })).toBe('Targets add up to 90%. Make them 100%.');
    expect(targetsProblem({ needs: 50, wants: 30, invest: 20 })).toBeNull();
    expect(targetsProblem({ needs: 100, wants: 0, invest: 0 })).toBeNull();
  });
  it('rejects fractions and out-of-range values', () => {
    expect(targetsProblem({ needs: 50.5, wants: 29.5, invest: 20 })).not.toBeNull();
    expect(targetsProblem({ needs: 120, wants: -20, invest: 0 })).not.toBeNull();
  });
  it('labels the guide', () => {
    expect(guideLabel({ needs: 50, wants: 30, invest: 20 })).toBe('Guide: 50 / 30 / 20');
  });
});

describe('percent formatting', () => {
  it('pct1 keeps one decimal; pctShort trims .0', () => {
    expect(pct1(46.6)).toBe('46.6%');
    expect(pct1(0)).toBe('0.0%');
    expect(pctShort(72)).toBe('72%');
    expect(pctShort(11.2)).toBe('11.2%');
    expect(pctShort(-13)).toBe('−13%');
  });
});

describe('parseNetWorthBreakdown', () => {
  it('keeps totals and shares (dn-networth-breakdown)', () => {
    const nw = parseNetWorthBreakdown({
      total_assets: 64525, total_liabilities: 25000, net_worth: 39525, cash_accounts: 5,
      groups: [
        { key: 'cash', total: 12000, count: 5, share_pct: 18.6 },
        { key: 'kwsp', total: 40000, count: 1, share_pct: 62.0 },
        { key: 'gold', total: '6525.00', count: 1, share_pct: '10.1' },
        { key: 'asb', total: 6000, count: 1, share_pct: 9.3 },
      ],
      liabilities: [{ id: 'l1', name: 'PTPTN', type: 'study_loan', amount_owed: 25000 }],
    });
    expect(nw.net_worth).toBe(nw.total_assets - nw.total_liabilities);
    expect(Math.round(nw.groups.reduce((s, g) => s + g.share_pct, 0) * 10) / 10).toBe(100);
    expect(nw.groups.find((g) => g.key === 'gold')).toEqual({ key: 'gold', total: 6525, count: 1, share_pct: 10.1 });
    expect(nw.liabilities[0].name).toBe('PTPTN');
  });
  it('an empty answer is all zeros', () => {
    expect(parseNetWorthBreakdown(null)).toEqual({ total_assets: 0, total_liabilities: 0, net_worth: 0, cash_accounts: 0, groups: [], liabilities: [] });
  });
});
