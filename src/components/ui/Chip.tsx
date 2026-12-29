import { Pressable } from 'react-native';

import { haptics } from '@/lib/haptics';
import { MIN_TOUCH, spacing, useTheme } from '@/theme';

import { Icon, type IconName } from './Icon';
import { Text } from './Text';

export interface ChipProps {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  icon?: IconName;
  color?: string;
}

export function Chip({ label, selected, onPress, icon, color }: ChipProps) {
  const { colors } = useTheme();
  const accent = color ?? colors.tint;
  // White always reads on a user-picked category color; the black/white primary uses its own foreground.
  const onAccent = color ? '#FFFFFF' : colors.tintOnFilled;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      hitSlop={{ top: 4, bottom: 4 }}
      onPress={() => {
        haptics.selection();
        onPress?.();
      }}
      style={{
        minHeight: MIN_TOUCH - 8,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.xs,
        paddingHorizontal: spacing.md,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: selected ? accent : colors.separator,
        backgroundColor: selected ? accent : colors.grouped,
      }}
    >
      {icon ? <Icon name={icon} size={14} color={selected ? onAccent : accent} /> : null}
      <Text variant="subhead" style={{ color: selected ? onAccent : colors.label, fontWeight: '500' }}>
        {label}
      </Text>
    </Pressable>
  );
}
