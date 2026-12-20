import { router } from "expo-router";
import { useEffect } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { useAuth } from "../src/auth/AuthProvider";
import { ActionButton, Brand, Notice, Page, PageHeading } from "../src/components/ui";
import { useTheme } from "../src/theme/ThemeProvider";

export default function WelcomeScreen() {
  const { user, initializing, initializationError } = useAuth();
  const { colors } = useTheme();

  useEffect(() => {
    if (!initializing && user) router.replace("/(tabs)");
  }, [initializing, user]);

  if (initializing || user) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background }}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  return (
    <Page>
      <Brand />
      {initializationError ? <Notice tone="error">{initializationError}</Notice> : null}
      <View style={{ flex: 1, justifyContent: "center", gap: 24, paddingVertical: 28 }}>
        <PageHeading
          eyebrow="CODEMIND MOBILE"
          title="Your codebase, closer."
          detail="A native home for your CODEMIND account, NEXUS AI, projects, and developer tools."
        />
        <View style={{ gap: 12 }}>
          <ActionButton title="Get started" icon="arrow-forward" onPress={() => router.push("/signup")} />
          <ActionButton title="Sign in" secondary onPress={() => router.push("/login")} />
        </View>
        <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 20 }}>
          Phase 1 connects to the existing CODEMIND API and account sessions. Native project and IDE workflows are being prepared.
        </Text>
      </View>
    </Page>
  );
}
