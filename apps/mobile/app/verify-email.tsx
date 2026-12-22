import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator } from "react-native";
import { useAuth } from "../src/auth/AuthProvider";
import { ActionButton, Brand, Notice, Page, PageHeading } from "../src/components/ui";
import { useTheme } from "../src/theme/ThemeProvider";

export default function VerifyEmailScreen() {
  const params = useLocalSearchParams<{ token?: string }>();
  const token = typeof params.token === "string" ? params.token : "";
  const { verifyEmail } = useAuth();
  const { colors } = useTheme();
  const [error, setError] = useState(token ? "" : "This verification link is incomplete. Request another email from sign in.");
  const [busy, setBusy] = useState(Boolean(token));

  useEffect(() => {
    let active = true;
    if (!token) {
      return () => { active = false; };
    }
    void verifyEmail(token).then(() => {
      if (active) router.replace("/(tabs)");
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : "Unable to verify this email.");
    }).finally(() => {
      if (active) setBusy(false);
    });
    return () => { active = false; };
  }, [token, verifyEmail]);

  return (
    <Page>
      <Brand />
      <PageHeading title="Verify your email" detail="CODEMIND is confirming this secure email link." />
      {busy ? <ActivityIndicator color={colors.primary} /> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {error ? <ActionButton title="Return to sign in" onPress={() => router.replace("/login")} /> : null}
    </Page>
  );
}
