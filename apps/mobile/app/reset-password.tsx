import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ActivityIndicator } from "react-native";
import { useAuth } from "../src/auth/AuthProvider";
import { ActionButton, Brand, Notice, Page, PageHeading, TextField } from "../src/components/ui";
import { useTheme } from "../src/theme/ThemeProvider";

export default function ResetPasswordScreen() {
  const params = useLocalSearchParams<{ token?: string }>();
  const token = typeof params.token === "string" ? params.token : "";
  const { resetPassword } = useAuth();
  const { colors } = useTheme();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setError("");
    if (!token) {
      setError("This reset link is incomplete. Request a new one.");
      return;
    }
    if (password.length < 12 || password !== confirmation) {
      setError(password.length < 12 ? "Use a password with at least 12 characters." : "The passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      setMessage(await resetPassword(token, password));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to reset your password.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page>
      <Brand />
      <PageHeading title="Choose a new password" detail="Your password must be at least 12 characters." />
      {error ? <Notice tone="error">{error}</Notice> : null}
      {message ? <Notice tone="success">{message}</Notice> : null}
      <TextField label="New password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" />
      <TextField label="Confirm password" value={confirmation} onChangeText={setConfirmation} secureTextEntry autoComplete="new-password" />
      <ActionButton title={busy ? "Updating…" : "Update password"} disabled={busy || !token || !password || !confirmation} onPress={() => void submit()} />
      {busy ? <ActivityIndicator color={colors.primary} /> : null}
      {message ? <ActionButton title="Continue to sign in" onPress={() => router.replace("/login")} /> : null}
    </Page>
  );
}
