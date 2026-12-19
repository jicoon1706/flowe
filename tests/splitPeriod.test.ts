// Income split · pay-cycle periods and the 100% split.
// Same cases as flowe-desktop/src/lib/splitPeriod.test.ts.
import {
  bucketOf, computeIncomeSplit, fundedMonth, payAnchors, periodMonthOf, periodRangeLabel, splitPeriod, splitTenths,
  type SplitInputs, type SplitTransaction,
} from '../src/lib/splitPeriod';

const PAY = { mode: 'pay_cycle' as const, payDay: 25 };
const tx = (date: string, type: SplitTransaction['type'], amount: number, extra: Partial<SplitTransaction> = {}): SplitTransaction => ({
  date, type, amount, category: null, from_account_id: null, to_account_id: null, asset_id: null, ...extra,
});
const salary = (date: string, amount: number) => tx(date, 'income', amount, { category: 'salary' });
const inputs = (transactions: SplitTransaction[], over: Partial<SplitInputs> = {}): SplitInputs => ({
  transactions,
  accounts: [
    { id: 'bank1', name: 'Maybank', type: 'bank' },
    { id: 'bank2', name: 'CIMB', type: 'bank' },
    { id: 'wallet', name: 'TnG', type: 'wallet' },
    { id: 'tab', name: 'ASNB', type: 'tabung' },
  ],
  assets: [{ id: 'kwsp', name: 'KWSP', type: 'kwsp' }],
  groups: { food: 'needs', shopping: 'wants', health: 'skip', Investments: 'savings' },
  targets: { needs: 50, wants: 30, invest: 20 },
  history: [],
  settings: PAY,
  ...over,
});

describe('pay-cycle periods', () => {
  const anchors = payAnchors([{ date: '2026-11-27', amount: 3000 }, { date: '2026-12-29', amount: 3000 }]);

  it('names a period after the month it funds', () => {
    expect(fundedMonth('2026-11-27')).toBe('2026-12-01');
    expect(fundedMonth('2026-12-29')).toBe('2027-01-01');
    expect(fundedMonth('2026-10-01')).toBe('2026-10-01');
  });

  it('27 Nov salary → Dec 2026 period, 27 Nov – 28 Dec; 29 Dec starts Jan 2027', () => {
    const dec = splitPeriod('2026-12-01', anchors, PAY, '2026-12-13');
    expect(dec).toMatchObject({ month: '2026-12-01', start: '2026-11-27', end: '2026-12-28', projected: false, inProgress: true });
    expect(periodRangeLabel(dec)).toBe('27 Nov – 28 Dec');
    expect(splitPeriod('2027-01-01', anchors, PAY, '2026-12-13')).toMatchObject({ start: '2026-12-29', inProgress: false });
    expect(periodMonthOf('2026-11-27', anchors, PAY)).toBe('2026-12-01');
    expect(periodMonthOf('2026-11-26', anchors, PAY)).toBe('2026-11-01');
    expect(periodMonthOf('2026-12-29', anchors, PAY)).toBe('2027-01-01');
  });

  it('projects the start from the usual pay day until the salary lands', () => {
    const only = payAnchors([{ date: '2026-11-28', amount: 3280.34 }]);
    const dec = splitPeriod('2026-12-01', only, { mode: 'pay_cycle', payDay: 28 }, '2026-12-13');
    expect(dec).toMatchObject({ start: '2026-11-28', end: '2026-12-27', inProgress: true });
    const jan = splitPeriod('2027-01-01', only, { mode: 'pay_cycle', payDay: 28 }, '2026-12-29');
    expect(jan).toMatchObject({ start: '2026-12-28', projected: true, inProgress: true });
    // Pay day 31 in a short month clamps to its last day.
    expect(splitPeriod('2027-03-01', [], { mode: 'pay_cycle', payDay: 31 }, '2027-01-01').start).toBe('2027-02-28');
  });

  it('treats salary credits within 7 days as one period (a bonus)', () => {
    const a = payAnchors([{ date: '2026-11-27', amount: 3000 }, { date: '2026-12-02', amount: 1500 }, { date: '2026-12-29', amount: 3000 }]);
    expect(a.map((x) => x.date)).toEqual(['2026-11-27', '2026-12-29']);
  });

  it('ignores a salary credit under half the last one as a period start', () => {
    const a = payAnchors([
      { date: '2026-07-29', amount: 1000 }, { date: '2026-08-06', amount: 119.07 }, { date: '2026-09-01', amount: 26 },
      { date: '2026-10-01', amount: 1440.78 }, { date: '2026-10-30', amount: 3667.18 },
    ]);
    expect(a.map((x) => x.date)).toEqual(['2026-07-29', '2026-10-01', '2026-10-30']);
    const sep = splitPeriod('2026-09-01', a, { mode: 'pay_cycle', payDay: 28 }, '2026-12-13');
    expect(sep).toMatchObject({ start: '2026-08-28', end: '2026-09-30', projected: true });
    expect(splitPeriod('2026-08-01', a, { mode: 'pay_cycle', payDay: 28 }, '2026-12-13')).toMatchObject({ start: '2026-07-29', end: '2026-08-27' });
  });

  it('calendar mode is the 1st to the last day', () => {
    expect(splitPeriod('2026-11-01', anchors, { mode: 'calendar', payDay: 25 }, '2026-11-15')).toMatchObject({ start: '2026-11-01', end: '2026-11-30', inProgress: true });
    expect(periodRangeLabel({ start: '2026-12-29', end: '2027-01-27' })).toBe('29 Dec 2026 – 27 Jan 2027');
  });
});

describe('the split', () => {
  it('sums to exactly 100.0 with unspent income as savings', () => {
    const s = computeIncomeSplit(inputs([
      salary('2026-11-27', 3000),
      tx('2026-11-30', 'expense', 1000.33, { category: 'food' }),
      tx('2026-12-01', 'expense', 333.33, { category: 'shopping' }),
      tx('2026-12-02', 'tabung_topup', 200, { to_account_id: 'tab' }),
      salary('2026-12-29', 3000),
      tx('2026-12-29', 'expense', 999, { category: 'food' }), // next period
    ]), '2026-12-01', '2026-12-13');
    expect(s.state).toBe('ok');
    expect(s.income).toBe(3000);
    const b = s.buckets!;
    expect(b.needs.amount).toBe(1000.33);
    expect(b.saved.amount).toBe(200);
    expect(b.unspent.amount).toBe(1466.34);
    expect(b.invest.amount).toBe(1666.34);
    expect(Math.round((b.needs.pct + b.wants.pct + b.invest.pct) * 10)).toBe(1000);
    expect(b.invest.pct).toBeCloseTo(b.saved.pct + b.unspent.pct, 5);
  });

  it('maps groups: skip / unknown → Wants, savings expenses → Savings', () => {
    const s = computeIncomeSplit(inputs([
      salary('2026-11-27', 1000),
      tx('2026-11-28', 'expense', 10, { category: 'health' }),
      tx('2026-11-28', 'expense', 20, { category: 'Tools' }),
      tx('2026-11-28', 'expense', 30, { category: 'Investments' }),
      tx('2026-11-28', 'expense', 40, { category: null }),
    ], { groups: { health: 'skip', Investments: 'savings', others: 'needs' } }), '2026-12-01', '2026-12-13');
    const g = Object.fromEntries(s.rows.map((r) => [r.key, r.group]));
    expect(g).toEqual({ health: 'wants', Tools: 'wants', Investments: 'invest', others: 'needs' });
    expect(bucketOf('skip')).toBe('wants');
  });

  it('counts Tabung and asset (KWSP too) top-ups as savings; not bank/wallet moves or Tabung → Tabung', () => {
    const s = computeIncomeSplit(inputs([
      salary('2026-11-27', 1000),
      tx('2026-11-28', 'transfer', 50, { from_account_id: 'bank1', to_account_id: 'tab' }),
      tx('2026-11-28', 'transfer', 60, { from_account_id: 'bank1', asset_id: 'kwsp' }),
      tx('2026-11-28', 'transfer', 70, { from_account_id: 'bank1', to_account_id: 'bank2' }),
      tx('2026-11-28', 'transfer', 80, { from_account_id: 'bank1', to_account_id: 'wallet' }),
      tx('2026-11-28', 'tabung_withdraw', 500, { from_account_id: 'tab', to_account_id: 'bank1' }),
      tx('2026-11-28', 'transfer', 90, { from_account_id: 'tab', to_account_id: 'tab' }),
    ]), '2026-12-01', '2026-12-13');
    expect(s.buckets!.saved.amount).toBe(110);
    expect(s.rows.map((r) => r.label)).toEqual(['KWSP top-up', 'Tabung · ASNB']);
  });

  it('overspent: the base is the outflow, still 100.0, no unspent', () => {
    const s = computeIncomeSplit(inputs([
      salary('2026-11-27', 1000),
      tx('2026-11-28', 'expense', 900, { category: 'food' }),
      tx('2026-11-28', 'expense', 300, { category: 'shopping' }),
    ]), '2026-12-01', '2026-12-13');
    expect(s.state).toBe('overspent');
    expect(s.outflow).toBe(1200);
    expect(s.buckets!.needs.pct).toBe(75);
    expect(s.buckets!.wants.pct).toBe(25);
    expect(s.buckets!.unspent.amount).toBe(0);
  });

  it('no income → empty', () => {
    const s = computeIncomeSplit(inputs([tx('2026-11-28', 'expense', 10, { category: 'food' })]), '2026-12-01', '2026-12-13');
    expect(s.state).toBe('empty');
    expect(s.buckets).toBeNull();
  });

  it('keeps the groups and targets in force for past months', () => {
    const s = computeIncomeSplit(inputs([salary('2026-08-01', 100), tx('2026-08-02', 'expense', 10, { category: 'food' })], {
      settings: { mode: 'calendar', payDay: 25 },
      history: [
        { effective_month: '-infinity', needs: 60, wants: 30, invest: 10, groups: { food: 'wants' } },
        { effective_month: '2026-11-01', needs: 50, wants: 30, invest: 20, groups: { food: 'needs' } },
      ],
    }), '2026-08-01', '2026-12-13');
    expect(s.targets.needs).toBe(60);
    expect(s.rows[0].group).toBe('wants');
  });

  it('largest remainder always lands on 1000 tenths', () => {
    expect(splitTenths([1, 1, 1], 3)).toEqual([334, 333, 333]);
    expect(splitTenths([0, 0, 0, 5], 5)).toEqual([0, 0, 0, 1000]);
  });
});
