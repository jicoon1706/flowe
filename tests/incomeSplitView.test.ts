// Income split · bar, links and the bucket pickers' category list.
import { groupCategories, groupNote, rowHref, rowName, splitBar } from '../src/lib/incomeSplitView';
import type { IncomeSplit, IncomeSplitRow } from '../src/types/database.types';

const ok: IncomeSplit = {
  month: '2026-12-01',
  period: { month: '2026-12-01', start: '2026-11-27', end: '2026-12-28', mode: 'pay_cycle', projected: false, inProgress: true },
  state: 'ok', income: 4450, outflow: 2986.7, targets: { needs: 50, wants: 30, invest: 20 },
  buckets: {
    needs: { amount: 2073.91, pct: 46.6 }, wants: { amount: 412.79, pct: 9.3 },
    invest: { amount: 1963.3, pct: 44.1 }, saved: { amount: 500, pct: 11.2 }, unspent: { amount: 1463.3, pct: 32.9 },
  },
  rows: [], suggestions: [],
};

describe('splitBar', () => {
  it('draws Needs, Wants, Savings moved and Savings (unspent), adding up to 100', () => {
    const bar = splitBar(ok)!;
    expect(bar.segments).toEqual([
      { part: 'needs', width: 46.6 }, { part: 'wants', width: 9.3 }, { part: 'invest', width: 11.2 }, { part: 'unspent', width: 32.9 },
    ]);
    expect(bar.segments.reduce((s, x) => s + x.width * 10, 0)).toBe(1000);
    expect(bar.incomeAt).toBeNull();
    expect(bar.label).toBe('Income split: Needs 46.6%, Wants 9.3%, Investments & savings 44.1% (32.9% unspent)');
  });

  it('overspent: parts of the outflow, with a line where income ran out', () => {
    const over: IncomeSplit = {
      ...ok, state: 'overspent', outflow: 5028.5,
      buckets: {
        needs: { amount: 3204, pct: 63.7 }, wants: { amount: 1824.5, pct: 36.3 },
        invest: { amount: 0, pct: 0 }, saved: { amount: 0, pct: 0 }, unspent: { amount: 0, pct: 0 },
      },
    };
    const bar = splitBar(over)!;
    expect(bar.segments).toEqual([{ part: 'needs', width: 63.7 }, { part: 'wants', width: 36.3 }]);
    expect(bar.incomeAt).toBe(88.5);
    expect(bar.label).toBe('Income split: Needs 63.7%, Wants 36.3%, Investments & savings 0.0%');
  });

  it('has nothing to draw for an empty period', () => {
    expect(splitBar({ ...ok, state: 'empty', income: 0, buckets: null })).toBeNull();
  });
});

describe('rows', () => {
  const cat: IncomeSplitRow = { kind: 'category', key: 'food', category: 'food', label: null, group: 'needs', amount: 706.22, pct: 15.9 };
  const tabung: IncomeSplitRow = { kind: 'tabung', key: 'tabung:abc', category: null, label: 'Tabung · Emergency Fund', group: 'invest', amount: 200, pct: 4.5 };
  const asset: IncomeSplitRow = { kind: 'asset', key: 'asset:xyz', category: null, label: 'ASB top-up', group: 'invest', amount: 300, pct: 6.7 };

  it('names rows', () => {
    expect(rowName(cat, () => 'Food & Drink')).toBe('Food & Drink');
    expect(rowName(tabung, () => '')).toBe('Tabung · Emergency Fund');
  });

  it('links each row to its transactions for the month', () => {
    expect(rowHref(cat, '2026-11')).toBe('/transactions?category=food&month=2026-11');
    expect(rowHref(tabung, '2026-11')).toBe('/transactions?types=tabung_topup&account=abc&month=2026-11');
    expect(rowHref(asset, '2026-11')).toBe('/transactions?types=transfer&search=ASB&month=2026-11');
  });

  it('writes the group card notes', () => {
    expect(groupNote(46.6, 50)).toBe('46.6% of income · guide 50%');
    expect(groupNote(63.7, 50, true)).toBe('63.7% of spending · guide 50%');
  });
});

describe('groupCategories', () => {
  it('lists built-ins, custom, seeded and seen categories; no group → Wants; never unassigned', () => {
    const list = groupCategories(
      [{ id: 'food', name: 'Food & Drink' }, { id: 'transport', name: 'Transport' }, { id: 'shopping', name: 'Shopping' }, { id: 'health', name: 'Health' }],
      [{ name: 'Kopi' }, { name: 'Investments' }],
      { food: 'needs', transport: 'needs', shopping: 'wants', Groceries: 'needs', Leisure: 'wants', health: 'skip', Investments: 'savings' },
      ['Tools', 'food'],
    );
    expect(list.map((c) => `${c.label}:${c.group}`)).toEqual([
      'Food & Drink:needs', 'Transport:needs', 'Groceries:needs',
      'Shopping:wants', 'Health:wants', 'Kopi (custom):wants', 'Leisure:wants', 'Tools:wants',
      'Investments (custom):savings',
    ]);
  });
});
