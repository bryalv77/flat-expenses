import { Switch as RNSwitch } from 'react-native';

import { haptics } from '@/lib/haptics';
import { useTheme } from '@/theme';

export interface SwitchProps {
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
  accessibilityLabel?: string;
}

/** Monochrome switch: on = primary (black/white), off = subtle track that keeps the thumb visible in both schemes. */
export function Switch({ value, onValueChange, disabled, accessibilityLabel }: SwitchProps) {
  const { colors, scheme } = useTheme();
  const off = scheme === 'dark' ? colors.tertiaryLabel : colors.separator;
  return (
    <RNSwitch
      value={value}
      disabled={disabled}
      accessibilityLabel={accessibilityLabel}
      trackColor={{ false: off, true: colors.tint }}
      thumbColor={colors.tintOnFilled}
      // @ts-expect-error web-only prop
      activeThumbColor={colors.tintOnFilled}
      ios_backgroundColor={off}
      onValueChange={(v) => {
        haptics.selection();
        onValueChange(v);
      }}
    />
  );
}
