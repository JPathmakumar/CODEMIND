import { router } from "expo-router";
import { useState } from "react";
import { ActivityIndicator } from "react-native";
import { useAuth } from "../src/auth/AuthProvider";
import { ActionButton, Brand, Notice, Page, PageHeading, TextField } from "../src/components/ui";
import { useTheme } from "../src/theme/ThemeProvider";

export default function ForgotPasswordScreen() {
  const { forgotPassword } = useAuth();
  const { colors } = useTheme();
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      setMessage(await forgotPassword(email.trim().toLowerCase()));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to request a password reset.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page>
      <Brand />
      <PageHeading title="Reset your password" detail="We'll send a secure reset link if an account exists for this email." />
      {error ? <Notice tone="error">{error}</Notice> : null}
      {message ? <Notice tone="success">{message}</Notice> : null}
      <TextField
        label="Email"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        textContentType="emailAddress"
      />
      <ActionButton title={busy ? "Sending…" : "Send reset link"} disabled={busy || !email} onPress={() => void submit()} />
      {busy ? <ActivityIndicator color={colors.primary} /> : null}
      <ActionButton title="Back to sign in" secondary onPress={() => router.replace("/login")} />
    </Page>
  );
}
