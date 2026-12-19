import { useState } from 'react';
import { View } from 'react-native';
import { colors, radius } from '@/theme/tokens';
import { Pressable } from '../ui/Pressable';
import { Text } from '../ui/Text';

/**
 * A "?" beside the guide: tap to show what the percentages mean, tap again to
 * hide. Screen readers get the text as the button's hint without opening it.
 */
export function HelpTip({ text, onGradient = false }: { text: string; onGradient?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={{ alignItems: 'center', gap: 6 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="What do these percentages mean?"
        accessibilityHint={text}
        accessibilityState={{ expanded: open }}
        hitSlop={10}
        onPress={() => setOpen((o) => !o)}
        style={{ width: 24, height: 24, borderRadius: 9999, alignItems: 'center', justifyContent: 'center', backgroundColor: onGradient ? colors.glass : colors['surface-container'] }}
      >
        <Text variant="caption" weight={600} tone={onGradient ? 'inverse' : undefined}>?</Text>
      </Pressable>
      {open ? (
        <View style={{ maxWidth: 280, borderRadius: radius.md, backgroundColor: colors.secondary, paddingHorizontal: 12, paddingVertical: 8 }}>
          <Text variant="label-sm" weight={400} tone="inverse">{text}</Text>
        </View>
      ) : null}
    </View>
  );
}
