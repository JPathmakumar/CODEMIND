import { Ionicons } from "@expo/vector-icons";
import type { ComponentProps, ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTheme } from "../theme/ThemeProvider";

export function Page({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <SafeAreaView edges={["top"]} style={[styles.safeArea, { backgroundColor: colors.background }]}>
      <ScrollView
        contentContainerStyle={styles.pageContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={styles.brand}>
      <View style={[styles.brandMark, { backgroundColor: colors.primarySurface }]}>
        <Ionicons name="code-slash" size={compact ? 17 : 20} color={colors.primary} />
      </View>
      <Text style={[styles.brandName, { color: colors.text }, compact && styles.brandNameCompact]}>CODEMIND</Text>
    </View>
  );
}

export function PageHeading({ eyebrow, title, detail }: { eyebrow?: string; title: string; detail?: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.heading}>
      {eyebrow ? <Text style={[styles.eyebrow, { color: colors.primary }]}>{eyebrow}</Text> : null}
      <Text style={[styles.title, { color: colors.text }]}>{title}</Text>
      {detail ? <Text style={[styles.detail, { color: colors.muted }]}>{detail}</Text> : null}
    </View>
  );
}

export function Surface({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  return <View style={[styles.surface, { backgroundColor: colors.surface, borderColor: colors.border }, style]}>{children}</View>;
}

export function Notice({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "error" | "success" }) {
  const { colors } = useTheme();
  const color = tone === "error" ? colors.danger : tone === "success" ? colors.success : colors.primary;
  return (
    <View accessibilityLiveRegion="polite" style={[styles.notice, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <View style={[styles.noticeDot, { backgroundColor: color }]} />
      <Text style={[styles.noticeText, { color: colors.text }]}>{children}</Text>
    </View>
  );
}

export function ActionButton({
  title,
  onPress,
  secondary = false,
  disabled = false,
  icon,
  accessibilityLabel,
}: {
  title: string;
  onPress: () => void;
  secondary?: boolean;
  disabled?: boolean;
  icon?: ComponentProps<typeof Ionicons>["name"];
  accessibilityLabel?: string;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: secondary ? colors.surface : colors.primary,
          borderColor: secondary ? colors.border : colors.primary,
          opacity: disabled ? 0.55 : pressed ? 0.82 : 1,
        },
      ]}
    >
      {icon ? <Ionicons name={icon} size={17} color={secondary ? colors.text : colors.primaryText} /> : null}
      <Text style={[styles.buttonText, { color: secondary ? colors.text : colors.primaryText }]}>{title}</Text>
    </Pressable>
  );
}

export function TextField({
  label,
  helperText,
  ...props
}: TextInputProps & { label: string; helperText?: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: colors.text }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
        {...props}
      />
      {helperText ? <Text style={{ color: colors.muted, fontSize: 12 }}>{helperText}</Text> : null}
    </View>
  );
}

export function MutedText({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return <Text style={[styles.mutedText, { color: colors.muted }]}>{children}</Text>;
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  pageContent: { flexGrow: 1, paddingHorizontal: 22, paddingTop: 16, paddingBottom: 28, gap: 20 },
  brand: { flexDirection: "row", alignItems: "center", gap: 10 },
  brandMark: { width: 36, height: 36, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  brandName: { fontSize: 14, fontWeight: "800", letterSpacing: 1.4 },
  brandNameCompact: { fontSize: 12, letterSpacing: 1.1 },
  heading: { gap: 8 },
  eyebrow: { fontSize: 11, fontWeight: "700", letterSpacing: 1.5, textTransform: "uppercase" },
  title: { fontSize: 29, lineHeight: 35, fontWeight: "700" },
  detail: { fontSize: 15, lineHeight: 22 },
  surface: { borderWidth: 1, borderRadius: 18, padding: 18, gap: 12 },
  notice: { borderWidth: 1, borderRadius: 13, padding: 13, flexDirection: "row", alignItems: "flex-start", gap: 10 },
  noticeDot: { width: 7, height: 7, borderRadius: 4, marginTop: 6 },
  noticeText: { flex: 1, fontSize: 13, lineHeight: 19 },
  button: { minHeight: 50, borderWidth: 1, borderRadius: 14, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 9 },
  buttonText: { fontSize: 15, fontWeight: "700" },
  field: { gap: 7 },
  label: { fontSize: 13, fontWeight: "600" },
  input: { minHeight: 50, borderWidth: 1, borderRadius: 13, paddingHorizontal: 14, fontSize: 15 },
  mutedText: { fontSize: 13, lineHeight: 19 },
});
