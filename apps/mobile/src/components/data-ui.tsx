import { ActivityIndicator, Text, View } from "react-native";
import { useTheme } from "../theme/ThemeProvider";

export function LoadingState({ label = "Loading…" }: { label?: string }) {
  const { colors } = useTheme();
  return (
    <View accessibilityLiveRegion="polite" style={{ alignItems: "center", flexDirection: "row", justifyContent: "center", gap: 10, paddingVertical: 18 }}>
      <ActivityIndicator color={colors.primary} />
      <Text style={{ color: colors.muted, fontSize: 13 }}>{label}</Text>
    </View>
  );
}

export function ErrorState({ message }: { message: string }) {
  const { colors } = useTheme();
  return (
    <View accessibilityLiveRegion="assertive" style={{ borderColor: colors.danger, borderRadius: 12, borderWidth: 1, padding: 13 }}>
      <Text style={{ color: colors.danger, fontSize: 13, lineHeight: 19 }}>{message}</Text>
    </View>
  );
}

export function EmptyState({ title, detail }: { title: string; detail: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ alignItems: "center", gap: 6, paddingVertical: 14 }}>
      <Text style={{ color: colors.text, fontSize: 14, fontWeight: "700" }}>{title}</Text>
      <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19, textAlign: "center" }}>{detail}</Text>
    </View>
  );
}
