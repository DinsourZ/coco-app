import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { AiTurnUsage } from '@coco/protocol';
import { colors, spacing } from '../theme/tokens';

export function AiUsageReadout({ usage }: { usage?: AiTurnUsage | null }) {
  if (!usage) return <Text style={styles.caption}>Provider Token usage unavailable.</Text>;
  const known = usage.total_tokens !== null;
  return <View style={styles.root} accessibilityLabel="Provider-reported Token usage">
    <Text style={styles.count}>{known ? `${usage.overflow ? 'At least ' : ''}${usage.total_tokens!.toLocaleString()} reported tokens` : 'Token count unknown'}
      {known && !usage.overflow ? ` (${usage.prompt_tokens!.toLocaleString()} input · ${usage.completion_tokens!.toLocaleString()} output)` : ''}</Text>
    <Text style={styles.caption}>{usage.reported_calls}/{usage.provider_calls} responses with usage · {usage.coverage}
      {usage.overflow ? ' · counter limit reached' : ''}</Text>
    <Text style={styles.caption}>Profiles: {usage.profiles.map(profile => profile.profile_id ?? 'Unknown').join(', ')}</Text>
    <Text style={styles.caption}>Provider-reported counts may omit failed or unreported requests. Call allowance and billing are separate.</Text>
  </View>;
}

const styles = StyleSheet.create({
  root: { gap: spacing.xs, paddingTop: spacing.sm },
  count: { color: colors.textSecondary, fontSize: 12 },
  caption: { color: colors.textMuted, fontSize: 11 },
});
