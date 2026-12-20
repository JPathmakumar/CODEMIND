import { router } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { ApiError } from "../src/api/client";
import { useAuth } from "../src/auth/AuthProvider";
import { ActionButton, Brand, Notice, Page, PageHeading, TextField } from "../src/components/ui";
import { useTheme } from "../src/theme/ThemeProvider";

export default function LoginScreen() {
  const { login, resendVerification } = useAuth();
  const { colors } = useTheme();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await login(email.trim().toLowerCase(), password);
      router.replace("/(tabs)");
    } catch (reason) {
      const apiError = reason instanceof ApiError ? reason : null;
      setError(reason instanceof Error ? reason.message : "Unable to sign in.");
      if (apiError?.code === "EMAIL_NOT_VERIFIED") setMessage("Verify your email address before signing in.");
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setBusy(true);
    setError("");
    try {
      setMessage(await resendVerification(email.trim().toLowerCase()));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not resend the verification email.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page>
      <Brand />
      <PageHeading title="Welcome back" detail="Sign in with your CODEMIND account." />
      {error ? <Notice tone="error">{error}</Notice> : null}
      {message ? <Notice>{message}</Notice> : null}
      <TextField
        label="Email"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        textContentType="emailAddress"
        returnKeyType="next"
      />
      <TextField
        label="Password"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="current-password"
        textContentType="password"
        returnKeyType="done"
        onSubmitEditing={() => void submit()}
      />
      <ActionButton title={busy ? "Signing in…" : "Sign in"} disabled={busy || !email || !password} onPress={() => void submit()} />
      {busy ? <ActivityIndicator color={colors.primary} /> : null}
      {message && email ? (
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => void resend()}>
          <Text style={{ color: colors.primary, fontSize: 14, fontWeight: "600", textAlign: "center" }}>Resend verification email</Text>
        </Pressable>
      ) : null}
      <Text
        accessibilityRole="link"
        onPress={() => router.push("/forgot-password")}
        style={{ color: colors.primary, fontSize: 14, fontWeight: "600", textAlign: "center" }}
      >
        Forgot password?
      </Text>
      <View style={{ flexDirection: "row", justifyContent: "center", gap: 5, paddingTop: 8 }}>
        <Text style={{ color: colors.muted }}>New to CODEMIND?</Text>
        <Text accessibilityRole="link" onPress={() => router.push("/signup")} style={{ color: colors.primary, fontWeight: "700" }}>Create account</Text>
      </View>
    </Page>
  );
}
