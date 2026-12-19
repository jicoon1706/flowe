import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { CircleAlert, SquarePen, Sparkle, X } from 'lucide-react-native';
import { colors, radius } from '@/theme/tokens';
import { expenseCategories } from '@/constants/categories';
import { EditGroupsSheet } from '@/components/split/EditGroupsSheet';
import { PartDot, SplitBar, partFill } from '@/components/split/SplitBar';
import { SplitHistoryStrip } from '@/components/split/SplitHistoryStrip';
import { SplitMonthStepper, SplitPastMonthChip } from '@/components/split/SplitMonthStepper';
import { Button } from '@/components/ui/Button';
import { GlassIconButton } from '@/components/ui/GlassIconButton';
import { HeroScreen } from '@/components/ui/HeroScreen';
import { MonthPickerSheet } from '@/components/ui/MonthPickerSheet';
import { Money } from '@/components/ui/Money';
import { Pressable } from '@/components/ui/Pressable';
import { Skeleton } from '@/components/ui/Skeleton';
import { Text } from '@/components/ui/Text';
import { TopBar } from '@/components/ui/TopBar';
import { useLock } from '@/context/LockContext';
import { useAccounts } from '@/src/hooks/useAccounts';
import { useBreakpoint } from '@/src/hooks/useBreakpoint';
import { useIncomeSplit } from '@/src/hooks/useIncomeSplit';
import { useSplitBounds } from '@/src/hooks/useSplitBounds';
import { addMonths, historyMonths, monthFromKey, monthKey, monthName, pickerMonths, resolveMonth, sameMonth, stepState } from '@/src/lib/splitMonth';
import { guideLabel, incomeUsedPct, overspentBy, pct1, pctShort, SPLIT_DISCLAIMER, SPLIT_GROUP_LABEL, SPLIT_GROUP_SHORT, splitGuideHelp, suggestionCopy } from '@/src/lib/incomeSplit';
import { periodRangeLabel } from '@/src/lib/splitPeriod';
import { HelpTip } from '@/components/split/HelpTip';
import { groupNote, rowName, splitBar } from '@/src/lib/incomeSplitView';
import { formatRM } from '@/src/lib/money';
import type { IncomeSplit, IncomeSplitRow } from '@/src/types';

type Group = 'needs' | 'wants' | 'invest';

const label = (c: string) => expenseCategories.find((x) => x.id === c)?.name ?? c;

/**
 * cashflow/split (spec §5.4.5; mo-split / t-mo-split, -bucket, -over, -empty): the
 * period's income split. Hero with the 100% bar, three bucket cards (tap one
 * to filter), All categories, Suggestions; Edit groups in the top bar. A
 * "month" is a pay cycle by default (lib/splitPeriod), its dates under the name.
 *
 * Month (INCOME-SPLIT-HISTORY.md): `?month=YYYY-MM` is the one source of truth.
 * The stepper, picker, history strip and "Back to this month" replace it in
 * place (setParams), so deep links open the right month and Back leaves the
 * screen instead of stepping through months. Months run from the first
 * transaction to the current one; anything else is clamped.
 */
export default function IncomeSplitScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ month?: string }>();
  const { locked } = useLock();
  const { isTablet } = useBreakpoint();
  const { bounds, ready } = useSplitBounds();
  const month = resolveMonth(monthFromKey(params.month), bounds, ready);
  const key = monthKey(month);
  const steps = stepState(month, ready ? bounds : { earliest: month, latest: bounds.latest });
  const isCurrent = sameMonth(month, bounds.latest);
  const [picker, setPicker] = useState(false);
  const [editing, setEditing] = useState(false);
  // The group filter belongs to the month it was picked in.
  const [filter, setFilter] = useState<{ key: string; group: Group } | null>(null);
  const selected = filter?.key === key ? filter.group : null;
  const setSelected = (g: Group | null) => setFilter(g ? { key, group: g } : null);
  const neighbours = [steps.prev ? addMonths(month, -1) : null, steps.next ? addMonths(month, 1) : null].filter((m): m is Date => m !== null);
  const { data: fresh, previous, loading, error, refresh } = useIncomeSplit(month, neighbours);
  // While the next month loads, the last one stays up, dimmed (no blank flash).
  const data = fresh ?? previous;
  const stale = loading && !!data;
  const monthLong = monthName(month);
  const bar = data ? splitBar(data) : null;
  const over = data ? overspentBy(data) : 0;
  const setMonth = (m: Date) => router.setParams({ month: monthKey(m) });
  const strip = ready ? historyMonths(bounds) : [];
  const emptyLine = `No income recorded${data && data.outflow > 0 ? `, ${formatRM(data.outflow)} went out` : ''}.`;
  const periodLine = data ? (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: isTablet ? 'flex-start' : 'center' }}>
      <Text variant="label-sm" weight={400} tone="soft" tabular>{periodRangeLabel(data.period)}</Text>
      {data.period.inProgress ? (
        <View style={{ height: 22, paddingHorizontal: 8, borderRadius: 9999, backgroundColor: colors.glass, justifyContent: 'center' }}>
          <Text variant="caption" weight={600} tone="inverse">In progress</Text>
        </View>
      ) : null}
    </View>
  ) : null;

  // A param outside the bounds (future, or before the first transaction) is rewritten to the month shown.
  useEffect(() => {
    if (ready && params.month && params.month !== key) router.setParams({ month: key });
  }, [ready, params.month, key, router]);

  return (
    <HeroScreen
      tabletLayout="panel"
      panelColumn={100000}
      sheetPadding={{ horizontal: isTablet ? 24 : 16 }}
      hero={
        <View>
          <TopBar
            title="Income split"
            onBack={() => router.back()}
            right={!isTablet ? (
              <GlassIconButton icon={SquarePen} accessibilityLabel="Edit groups" onPress={() => setEditing(true)} />
            ) : (
              <Pressable
                accessibilityRole="button"
                onPress={() => setEditing(true)}
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, paddingLeft: 12, paddingRight: 16, borderRadius: 9999, backgroundColor: colors.glass, opacity: pressed ? 0.8 : 1 })}
              >
                <SquarePen size={20} color={colors['on-primary']} strokeWidth={1.75} />
                <Text variant="body-md" weight={600} tone="inverse">Edit groups</Text>
              </Pressable>
            )}
          />
          {!isTablet ? (
            <View style={{ marginTop: 6, gap: 8, alignItems: 'center', paddingHorizontal: 4 }}>
              <SplitMonthStepper month={month} bounds={ready ? bounds : { earliest: month, latest: bounds.latest }} onChange={setMonth} onPick={() => setPicker(true)} />
              {!isCurrent ? <SplitPastMonthChip month={month} onBack={() => setMonth(bounds.latest)} /> : null}
              <Text variant="body-md" tone="soft" style={{ marginTop: 2 }}>Income · {monthLong}</Text>
              {periodLine}
              {data ? <View style={{ opacity: stale ? 0.5 : 1 }}><Money amount={data.income} variant="numeric-lg" size={48} on="gradient" smallCurrency masked={locked} /></View> : loading ? <Skeleton width={200} height={48} tone="glass" /> : null}
              {data && over > 0 ? (
                <View accessibilityRole="text" style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 32, paddingHorizontal: 12, borderRadius: 9999, backgroundColor: colors.glass }}>
                  <CircleAlert size={14} color={colors['on-primary']} strokeWidth={1.75} />
                  <Text variant="label-sm" tone="inverse">Overspent {formatRM(over)} · {pctShort(incomeUsedPct(data))} of income used</Text>
                </View>
              ) : null}
              {data?.state === 'empty' ? (
                <>
                  <View style={{ alignSelf: 'stretch', height: 24, borderRadius: 9999, borderWidth: 2, borderStyle: 'dashed', borderColor: colors['on-primary-muted'], marginTop: 4 }} />
                  <Text variant="body-md" tone="soft">{emptyLine}</Text>
                </>
              ) : bar ? (
                <>
                  {bar.incomeAt !== null ? <View style={{ height: 14 }} /> : null}
                  <View style={{ alignSelf: 'stretch', backgroundColor: colors.surface, borderRadius: 9999, padding: 4 }}>
                    <SplitBar model={bar} height={14} />
                  </View>
                  {data ? (
                    <View style={{ alignItems: 'center', gap: 6 }}>
                      <Text variant="body-md" size={13} tone="soft">{guideLabel(data.targets)}</Text>
                      <HelpTip text={splitGuideHelp(data.period.mode)} onGradient />
                    </View>
                  ) : null}
                </>
              ) : null}
            </View>
          ) : (
          <View style={{ marginTop: 16, gap: 12 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap' }}>
              <View style={{ gap: 10, alignItems: 'flex-start' }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <SplitMonthStepper month={month} bounds={ready ? bounds : { earliest: month, latest: bounds.latest }} onChange={setMonth} onPick={() => setPicker(true)} />
                  {!isCurrent ? <SplitPastMonthChip month={month} onBack={() => setMonth(bounds.latest)} /> : null}
                </View>
                <Text variant="body-lg" tone="soft">Income · {monthLong}</Text>
                {periodLine}
                {data ? <View style={{ opacity: stale ? 0.5 : 1 }}><Money amount={data.income} variant="numeric-lg" on="gradient" smallCurrency masked={locked} /></View> : loading ? <Skeleton width={240} height={56} tone="glass" /> : null}
              </View>
              {data && data.state !== 'empty' ? (
                <View style={{ alignItems: 'flex-end', gap: 8 }}>
                  {over > 0 ? (
                    <View accessibilityRole="text" style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 32, paddingHorizontal: 12, borderRadius: 9999, backgroundColor: colors.glass }}>
                      <CircleAlert size={14} color={colors['on-primary']} strokeWidth={1.75} />
                      <Text variant="body-md" size={13} weight={500} tone="inverse">Overspent {formatRM(over)} · {pctShort(incomeUsedPct(data))} of income used</Text>
                    </View>
                  ) : null}
                  <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                    <Text variant="body-md" size={13} tone="soft">{guideLabel(data.targets)}</Text>
                    <HelpTip text={splitGuideHelp(data.period.mode)} onGradient />
                  </View>
                </View>
              ) : null}
            </View>
            {data?.state === 'empty' ? (
              <>
                <View style={{ paddingTop: 16 }}>
                  <View style={{ height: 28, borderRadius: 9999, borderWidth: 2, borderStyle: 'dashed', borderColor: colors['on-primary-muted'] }} />
                </View>
                <Text variant="body-md" tone="soft">{emptyLine}</Text>
              </>
            ) : bar ? (
              <View style={{ paddingTop: bar.incomeAt !== null ? 26 : 16 }}>
                <View style={{ backgroundColor: colors.surface, borderRadius: 9999, padding: 4 }}>
                  <SplitBar model={bar} height={18} />
                </View>
              </View>
            ) : null}
          </View>
          )}
        </View>
      }
      overlay={
        <>
          <MonthPickerSheet visible={picker} onClose={() => setPicker(false)} value={month} onChange={setMonth} months={ready ? pickerMonths(bounds) : undefined} />
          <EditGroupsSheet visible={editing} onClose={() => setEditing(false)} onSaved={refresh} pillWidth={isTablet ? 240 : 198} />
        </>
      }
    >
      <View style={{ gap: 16 }}>
        {strip.length > 1 ? <SplitHistoryStrip months={strip} selected={month} onSelect={setMonth} masked={locked} phone={!isTablet} /> : null}
        {loading && !data ? (
          <View style={{ gap: 12 }}>
            <View style={{ flexDirection: 'row', gap: 12 }}>{[0, 1, 2].map((i) => <View key={i} style={{ flex: 1 }}><Skeleton width="100%" height={112} /></View>)}</View>
            <Skeleton width="100%" height={240} />
          </View>
        ) : error && !data ? (
          <Pressable accessibilityRole="button" onPress={refresh}><Text variant="body-md" tone="meta">Couldn’t load this period · Try again</Text></Pressable>
        ) : data?.state === 'empty' ? (
          <View style={{ opacity: stale ? 0.5 : 1 }}>
            <EmptyBody month={month} phone={!isTablet} past={!isCurrent} onAdd={() => router.push({ pathname: '/add-transaction', params: { type: 'income', nonce: String(Date.now()) } })} />
          </View>
        ) : data ? (
          <View style={{ opacity: stale ? 0.5 : 1 }}>
            <SplitBody split={data} month={month} selected={selected} onSelect={setSelected} masked={locked} phone={!isTablet} past={!isCurrent} />
          </View>
        ) : null}
      </View>
    </HeroScreen>
  );
}

/** `past`: a month before this one — a Tabung top-up can't go back in time, so those suggestions lose their button. */
function SplitBody({ split, month, selected, onSelect, masked, phone, past }: { split: IncomeSplit; month: Date; selected: Group | null; onSelect: (g: Group | null) => void; masked: boolean; phone: boolean; past: boolean }) {
  const router = useRouter();
  const { accounts } = useAccounts();
  const b = split.buckets!;
  const over = split.state === 'overspent';
  const rows = useMemo(() => (selected ? split.rows.filter((r) => r.group === selected) : split.rows), [split.rows, selected]);
  const tabungs = accounts.filter((a) => a.type === 'tabung');
  const monthLabel = monthName(month, 'month');
  const toTabung = () => router.push((tabungs.length === 1 ? `/home/tabung/${tabungs[0].id}` : '/home/accounts') as Href);
  const openRow = (r: IncomeSplitRow) => {
    if (r.kind === 'tabung') router.push(`/home/tabung/${r.key.replace(/^tabung:/, '')}` as Href);
    else router.push({ pathname: '/transactions', params: { month: monthKey(month), ...(r.category ? { category: r.category } : {}) } });
  };

  return (
    <View style={{ gap: 12 }}>
      <View accessibilityRole="radiogroup" accessibilityLabel="Groups" style={{ flexDirection: phone ? 'column' : 'row', gap: phone ? 8 : 12 }}>
        {(['needs', 'wants', 'invest'] as const).map((g) => (
          <GroupCard
            key={g}
            part={g}
            amount={b[g].amount}
            note={groupNote(b[g].pct, split.targets[g], over)}
            extra={g === 'invest' && b.unspent.amount > 0 ? `incl. ${masked ? 'RM •••••' : formatRM(b.unspent.amount)} unspent` : undefined}
            fill={b[g].pct}
            unspentFill={g === 'invest' ? b.unspent.pct : 0}
            guide={split.targets[g]}
            overspent={over}
            pressed={selected === g}
            onPress={() => onSelect(selected === g ? null : g)}
            masked={masked}
            phone={phone}
          />
        ))}
      </View>
      <View style={{ flexDirection: phone ? 'column' : 'row', gap: phone ? 12 : 24, alignItems: phone ? 'stretch' : 'flex-start' }}>
        <View style={{ flex: phone ? undefined : 1, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 8, minHeight: 44 }}>
            <Text variant="label-lg" size={17} accessibilityRole="header">{selected ? `${SPLIT_GROUP_LABEL[selected]} · ${rows.length} ${rows.length === 1 ? 'category' : 'categories'}` : 'All categories'}</Text>
            {selected ? (
              <Pressable accessibilityRole="button" onPress={() => onSelect(null)} style={{ height: 44, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Text variant="body-md" weight={600}>Show all</Text>
                <X size={14} color={colors['on-surface']} strokeWidth={1.75} />
              </Pressable>
            ) : (
              <Text variant="label-sm" weight={400} tone="muted">Tap a row to see its transactions</Text>
            )}
          </View>
          {rows.map((r) => {
            const name = rowName(r, label);
            return (
              <Pressable
                key={r.key}
                accessibilityRole="link"
                accessibilityLabel={`${name}, ${SPLIT_GROUP_LABEL[r.group]}, ${formatRM(r.amount)}, open transactions`}
                onPress={() => openRow(r)}
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, borderBottomWidth: 1, borderBottomColor: colors['surface-container'], opacity: pressed ? 0.7 : 1 })}
              >
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text variant="label-lg" weight={400} numberOfLines={1}>{name}</Text>
                  <Text variant="label-sm" tone="muted">{SPLIT_GROUP_SHORT[r.group]}</Text>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <Money amount={r.amount} variant="label-lg" weight={600} masked={masked} />
                  <Text variant="label-sm" weight={400} tone="muted" tabular>{pct1(r.pct)}</Text>
                </View>
              </Pressable>
            );
          })}
          {rows.length === 0 ? <Text variant="body-md" tone="meta" style={{ paddingVertical: 16 }}>Nothing in this group this period.</Text> : null}
        </View>
        <View style={{ width: phone ? undefined : 280, gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8, minHeight: 44 }}>
            <Text variant="label-lg" size={17} accessibilityRole="header">Suggestions</Text>
            <Text variant="label-sm" weight={400} tone="muted">{split.suggestions.length} of 3</Text>
          </View>
          {split.suggestions.map((s) => {
            const copy = suggestionCopy(s, monthLabel, label);
            const go = copy.target === 'tabung' ? toTabung : () => router.push({ pathname: '/transactions', params: { month: monthKey(month), category: copy.category ?? '' } });
            return (
              <View key={s.kind} style={{ backgroundColor: colors['surface-container'], borderRadius: radius.md, padding: 14, gap: 10 }}>
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <View style={{ width: 32, height: 32, borderRadius: 9999, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' }}>
                    <Sparkle size={16} color={colors['on-surface']} strokeWidth={1.75} />
                  </View>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text variant="label-lg">{copy.title}</Text>
                    <Text variant="body-md" size={13} tone="muted">{copy.body}</Text>
                  </View>
                </View>
                {past && copy.target === 'tabung' ? null : <Button label={copy.action} variant="white" height={44} onPress={go} style={{ alignSelf: 'flex-start' }} />}
              </View>
            );
          })}
          <Text variant="label-sm" weight={400} tone="muted">{SPLIT_DISCLAIMER}</Text>
        </View>
      </View>
    </View>
  );
}

/** A bucket card. Savings shows its unspent part as the lighter shade at the end of its bar. */
function GroupCard({ part, amount, note, extra, fill, unspentFill = 0, guide, overspent = false, pressed, onPress, masked, phone = false }: {
  part: Group; amount: number; note: string; extra?: string; fill: number; unspentFill?: number; guide: number; overspent?: boolean; pressed?: boolean; onPress?: () => void; masked: boolean;
  /** Phone: one card a row, full width. */
  phone?: boolean;
}) {
  const name = SPLIT_GROUP_LABEL[part];
  const moved = Math.max(0, fill - unspentFill);
  const body = (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <PartDot part={part} />
        <Text variant="label-sm" weight={600} style={{ flexShrink: 1 }}>{name}</Text>
      </View>
      <Money amount={amount} variant="body-lg" size={18} weight={500} masked={masked} />
      <Text variant="caption" tone="muted">{note}</Text>
      {extra ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <PartDot part="unspent" size={8} />
          <Text variant="caption" tone="muted">{extra}</Text>
        </View>
      ) : null}
      <View style={{ flex: 1 }} />
      <View accessible accessibilityRole="image" accessibilityLabel={`${name} ${fill.toFixed(1)}% of ${overspent ? 'spending' : 'income'}${unspentFill > 0 ? `, ${unspentFill.toFixed(1)}% unspent` : ''}, guide ${guide}%`} style={{ height: 6, borderRadius: 9999, backgroundColor: colors['surface-container'] }}>
        <View style={{ width: `${Math.min(100, fill)}%`, height: 6, borderRadius: 9999, overflow: 'hidden', flexDirection: 'row' }}>
          <View style={{ width: fill > 0 ? `${(moved / fill) * 100}%` : 0, height: 6, ...partFill(part) }} />
          {unspentFill > 0 ? <View style={{ flex: 1, height: 6, ...partFill('unspent') }} /> : null}
        </View>
        <View style={{ position: 'absolute', left: `${guide}%`, top: -4, width: 2, height: 14, borderRadius: 1, backgroundColor: colors.secondary }} />
      </View>
    </>
  );
  const style = {
    ...(phone ? {} : { flex: 1 }), minWidth: 0, minHeight: phone ? 96 : 112, gap: 6, borderRadius: radius.md, backgroundColor: colors.surface,
    borderWidth: pressed ? 2 : 1, borderColor: pressed ? colors.secondary : colors['surface-container-high'], padding: pressed ? 11 : 12,
  } as const;
  if (!onPress) return <View style={style}>{body}</View>;
  return <Pressable accessibilityRole="radio" accessibilityState={{ checked: !!pressed }} onPress={onPress} style={style}>{body}</Pressable>;
}

/** No income in the period. The current one nudges to add some; a past one just says so. */
function EmptyBody({ month, onAdd, phone, past }: { month: Date; onAdd: () => void; phone: boolean; past: boolean }) {
  const name = monthName(month, 'month');
  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: phone ? 8 : 12 }} accessibilityElementsHidden>
        {[0, 1, 2].map((i) => <View key={i} style={{ flex: 1, height: phone ? 72 : 96, borderRadius: radius.md, borderWidth: 2, borderStyle: 'dashed', borderColor: colors['on-surface-variant'] + '55' }} />)}
      </View>
      {past ? (
        <View style={{ alignItems: 'center', paddingTop: phone ? 8 : 24 }}>
          <Text variant={phone ? 'label-lg' : 'headline-md'} size={phone ? 17 : undefined} align="center">No income recorded for {name}</Text>
        </View>
      ) : (
        <>
          <View style={{ alignItems: 'center', gap: phone ? 8 : 10, paddingTop: phone ? 8 : 24, paddingHorizontal: phone ? 8 : 80 }}>
            <Text variant={phone ? 'label-lg' : 'headline-md'} size={phone ? 17 : undefined} align="center">No income recorded</Text>
            <Text variant="body-md" size={phone ? 14 : 15} tone="muted" align="center">Once {name}’s salary or other income is in, Flowe splits it into Needs, Wants and Investments &amp; savings.</Text>
            {phone ? null : <Button label="Add income" onPress={onAdd} style={{ width: 280, marginTop: 8 }} />}
          </View>
          {phone ? <Button label="Add income" onPress={onAdd} fullWidth style={{ marginTop: 4 }} /> : null}
        </>
      )}
    </View>
  );
}
