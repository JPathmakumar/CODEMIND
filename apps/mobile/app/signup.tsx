import { router } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { useAuth } from "../src/auth/AuthProvider";
import { ActionButton, Brand, Notice, Page, PageHeading, TextField } from "../src/components/ui";
import { useTheme } from "../src/theme/ThemeProvider";

export default function SignupScreen() {
  const { register } = useAuth();
  const { colors } = useTheme();
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setError("");
    setMessage("");
    if (password.length < 12) {
      setError("Use a password with at least 12 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }

    setBusy(true);
    try {
      setMessage(await register(displayName.trim(), email.trim().toLowerCase(), password));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to create your account.");
    } finally {
      setBusy(false);
    }
  }

  if (message) {
    return (
      <Page>
        <Brand />
        <PageHeading title="Check your email" detail="CODEMIND requires email verification before your first sign-in." />
        <Notice tone="success">{message}</Notice>
        <Notice>Open the verification link in your email. If CODEMIND Mobile is installed, verification can finish in the app; otherwise use the web link and return here to sign in.</Notice>
        <ActionButton title="Continue to sign in" onPress={() => router.replace("/login")} />
      </Page>
    );
  }

  return (
    <Page>
      <Brand />
      <PageHeading title="Create your account" detail="Use the same CODEMIND account across the web platform and mobile app." />
      {error ? <Notice tone="error">{error}</Notice> : null}
      <TextField
        label="Name"
        value={displayName}
        onChangeText={setDisplayName}
        autoComplete="name"
        textContentType="name"
        maxLength={80}
      />
      <TextField
        label="Email"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        textContentType="emailAddress"
      />
      <TextField
        label="Password"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        helperText="At least 12 characters"
      />
      <TextField
        label="Confirm password"
        value={confirmPassword}
        onChangeText={setConfirmPassword}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        onSubmitEditing={() => void submit()}
      />
      <ActionButton title={busy ? "Creating account…" : "Create account"} disabled={busy || !displayName.trim() || !email || !password || !confirmPassword} onPress={() => void submit()} />
      {busy ? <ActivityIndicator color={colors.primary} /> : null}
      <View style={{ flexDirection: "row", justifyContent: "center", gap: 5, paddingTop: 8 }}>
        <Text style={{ color: colors.muted }}>Already have an account?</Text>
        <Text accessibilityRole="link" onPress={() => router.push("/login")} style={{ color: colors.primary, fontWeight: "700" }}>Sign in</Text>
      </View>
    </Page>
  );
}
