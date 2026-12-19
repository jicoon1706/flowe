import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { CircleAlert } from 'lucide-react-native';
import { colors } from '@/theme/tokens';
import { expenseCategories } from '@/constants/categories';
import { useAuth } from '@/context/AuthContext';
import { useCategoryGroups } from '@/src/hooks/useCategoryGroups';
import { useCustomCategories } from '@/src/hooks/useCustomCategories';
import { DEFAULT_SPLIT_TARGETS, SPLIT_HISTORY_NOTE, targetsProblem } from '@/src/lib/incomeSplit';
import { groupCategories } from '@/src/lib/incomeSplitView';
import type { SplitGroup, SplitPeriodMode, SplitTargets } from '@/src/types';
import { SegmentedToggle } from '../ui/SegmentedToggle';
import { Button } from '../ui/Button';
import { Pressable } from '../ui/Pressable';
import { Sheet } from '../ui/Sheet';
import { Skeleton } from '../ui/Skeleton';
import { Text } from '../ui/Text';
import { TextInput } from '../ui/TextInput';
import { useToast } from '../ui/ToastProvider';
import { SheetHeader } from '../cashflow/AssetFormParts';

const PILLS: { value: SplitGroup; label: string }[] = [
  { value: 'needs', label: 'Needs' },
  { value: 'wants', label: 'Wants' },
  { value: 'savings', label: 'Savings' },
];
const MODES = [{ value: 'pay_cycle' as const, label: 'Pay cycle' }, { value: 'calendar' as const, label: 'Calendar month' }];
const TARGETS: { key: keyof SplitTargets; label: string }[] = [
  { key: 'needs', label: 'Needs' },
  { key: 'wants', label: 'Wants' },
  { key: 'invest', label: 'Savings' },
];

/**
 * Edit groups (mo-edit-groups, t-mo-edit-groups): every expense category as
 * Needs | Wants | Savings, the three targets, and Group by (pay cycle with the
 * usual pay day, or calendar month). Targets that don't add up to
 * 100 show the error chip and keep Save groups disabled; the server checks too.
 */
export function EditGroupsSheet({ visible, onClose, onSaved, pillWidth }: { visible: boolean; onClose: () => void; onSaved: () => void; pillWidth?: number }) {
  const toast = useToast();
  const { user } = useAuth();
  const { categories, fetchCategories } = useCustomCategories();
  const { groups, targets, period, seen, loading, error, saving, refresh, save, savePeriod } = useCategoryGroups(visible);
  const [mode, setMode] = useState<SplitPeriodMode | null>(null);
  const [payDayText, setPayDayText] = useState<string | null>(null);
  const [picked, setPicked] = useState<Record<string, SplitGroup>>({});
  const [typed, setTyped] = useState<Partial<Record<keyof SplitTargets, string>>>({});
  const [lastEdited, setLastEdited] = useState<keyof SplitTargets | null>(null);

  useEffect(() => {
    if (!visible) return;
    if (user) fetchCategories(user.id);
    setPicked({});
    setTyped({});
    setLastEdited(null);
    setMode(null);
    setPayDayText(null);
  }, [visible, fetchCategories, user]);

  const custom = useMemo(() => categories.filter((c) => c.transaction_type === 'expense' && c.is_active), [categories]);
  const list = useMemo(() => groupCategories(expenseCategories, custom, groups, seen), [custom, groups, seen]);
  const modeNow = mode ?? period?.mode ?? 'pay_cycle';
  const payDayValue = payDayText ?? String(period?.payDay ?? 25);
  const payDay = Number(payDayValue);
  const payDayProblem = modeNow === 'pay_cycle' && (!Number.isInteger(payDay) || payDay < 1 || payDay > 31) ? 'Pay day is a day of the month, 1 to 31.' : null;
  const periodChanged = !!period && (modeNow !== period.mode || (modeNow === 'pay_cycle' && payDay !== period.payDay));
  const base = targets ?? DEFAULT_SPLIT_TARGETS;
  const value = (k: keyof SplitTargets) => typed[k] ?? String(base[k]);
  const next: SplitTargets = { needs: Number(value('needs') || 0), wants: Number(value('wants') || 0), invest: Number(value('invest') || 0) };
  const problem = loading ? null : targetsProblem(next) ?? payDayProblem;

  const submit = async () => {
    if (problem || loading) return;
    const res = await save(list.map((c) => ({ category: c.category, group: picked[c.category] ?? c.group })), next);
    if (!res.ok) { toast.failure('Couldn’t save groups', { label: 'Retry', onPress: submit }); return; }
    if (periodChanged) {
      const p = await savePeriod({ mode: modeNow, payDay: modeNow === 'pay_cycle' ? payDay : period!.payDay });
      if (!p.ok) { toast.failure('Groups saved, but not Group by / pay day', { label: 'Retry', onPress: submit }); onSaved(); return; }
    }
    toast.success('Groups saved');
    onSaved();
    onClose();
  };

  return (
    <Sheet visible={visible} onClose={onClose} scroll dismissible={!saving}>
      <SheetHeader title="Edit groups" onClose={onClose} />
      {error && !loading ? (
        <Pressable accessibilityRole="button" onPress={refresh}><Text variant="body-md" tone="meta">Couldn’t load your groups · Try again</Text></Pressable>
      ) : (
        <View style={{ gap: 6 }}>
          <Text variant="label-sm" weight={600} tone="muted" style={{ paddingVertical: 4 }}>Categories</Text>
          {loading
            ? [0, 1, 2, 3].map((i) => <Skeleton key={i} width="100%" height={44} />)
            : list.map((c) => {
                const current = picked[c.category] ?? c.group;
                return (
                  <View key={c.category} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52 }}>
                    <Text variant="label-lg" weight={400} numberOfLines={1} style={{ flex: 1, minWidth: 0 }}>{c.label}</Text>
                    <View accessibilityRole="radiogroup" accessibilityLabel={c.label} style={{ width: pillWidth ?? 240, flexDirection: 'row', gap: 2, padding: 3, borderRadius: 9999, backgroundColor: colors['surface-container'] }}>
                      {PILLS.map((p) => {
                        const on = current === p.value;
                        return (
                          <Pressable
                            key={p.value}
                            accessibilityRole="radio"
                            accessibilityState={{ checked: on }}
                            onPress={() => setPicked((x) => ({ ...x, [c.category]: p.value }))}
                            style={{ flex: 1, height: 44, borderRadius: 9999, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? colors.secondary : 'transparent' }}
                          >
                            <Text variant="body-md" size={13} weight={600} tone={on ? 'inverse' : 'default'}>{p.label}</Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                );
              })}
          <Text variant="body-md" size={13} tone="muted" style={{ marginTop: 8 }}>Investments &amp; savings also fills automatically from Tabung and asset top-ups (KWSP included) and income you haven’t spent.</Text>
          <Text variant="label-sm" weight={600} tone="muted" style={{ paddingTop: 12, paddingBottom: 4 }}>Targets (% of income)</Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {TARGETS.map((t) => (
              <View key={t.key} style={{ flex: 1 }}>
                <TextInput
                  label={t.label}
                  keyboardType="number-pad"
                  suffix="%"
                  value={value(t.key)}
                  highlight={!!problem && lastEdited === t.key}
                  onChangeText={(v) => { setTyped((x) => ({ ...x, [t.key]: v.replace(/\D/g, '').slice(0, 3) })); setLastEdited(t.key); }}
                />
              </View>
            ))}
          </View>
          {problem ? (
            <View accessibilityRole="alert" style={{ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', minHeight: 32, paddingVertical: 6, paddingHorizontal: 12, borderRadius: 9999, backgroundColor: colors['surface-container-high'], marginTop: 6 }}>
              <CircleAlert size={14} color={colors['on-surface']} strokeWidth={1.75} />
              <Text variant="body-md" size={13} weight={500}>{problem}</Text>
            </View>
          ) : null}
          <Text variant="label-sm" weight={400} tone="muted" style={{ marginTop: 12 }}>{SPLIT_HISTORY_NOTE}</Text>
          <Text variant="label-sm" weight={600} tone="muted" style={{ paddingTop: 12, paddingBottom: 4 }}>Group by</Text>
          <SegmentedToggle options={MODES} value={modeNow} onChange={(v) => setMode(v)} />
          {modeNow === 'pay_cycle' ? (
            <View style={{ gap: 6, marginTop: 8 }}>
              <TextInput label="Usual pay day" keyboardType="number-pad" value={payDayValue} highlight={!!payDayProblem} onChangeText={(v) => setPayDayText(v.replace(/\D/g, '').slice(0, 2))} />
              <Text variant="label-sm" weight={400} tone="muted">A period starts the day your salary lands and is named after the month it pays for (salary on 27 Nov → Dec). Until it lands, it starts on this day.</Text>
            </View>
          ) : null}
          <Button label="Save groups" disabled={!!problem || loading || !!error} loading={saving} loadingLabel="Saving…" onPress={submit} style={{ marginTop: 12 }} />
        </View>
      )}
    </Sheet>
  );
}
