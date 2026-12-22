import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ActivityIndicator } from "react-native";
import { useAuth } from "../src/auth/AuthProvider";
import { ActionButton, Brand, Notice, Page, PageHeading, TextField } from "../src/components/ui";
import { useTheme } from "../src/theme/ThemeProvider";

export default function TeamAcceptScreen() {
  const params = useLocalSearchParams<{ invitationId?: string }>();
  const invitationId = typeof params.invitationId === "string" ? params.invitationId : "";
  const { acceptTeamInvitation } = useAuth();
  const { colors } = useTheme();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true); setError("");
    try {
      await acceptTeamInvitation(invitationId, email.trim().toLowerCase(), password, code);
      router.replace("/(tabs)");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to activate this team invitation."); }
    finally { setBusy(false); }
  }

  return (
    <Page>
      <Brand />
      <PageHeading eyebrow="OFFICIAL TEAM INVITATION" title="Set up your team account" detail="Enter the invited email and the six-digit setup code shared with you privately. Existing account passwords are verified, never replaced." />
      {!invitationId ? <Notice tone="error">This invitation link is incomplete. Ask the CODEMIND team owner for a new invitation.</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      <TextField label="Invited email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="emailAddress" />
      <TextField label="Account password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" helperText="Choose a password for a new account, or enter your current password for an existing account." />
      <TextField label="Six-digit setup code" value={code} onChangeText={(value) => setCode(value.replace(/\D/g, "").slice(0, 6))} keyboardType="number-pad" maxLength={6} secureTextEntry autoComplete="one-time-code" />
      <ActionButton title={busy ? "Activating…" : "Activate team account"} disabled={busy || !invitationId || !email || !password || code.length !== 6} onPress={() => void submit()} />
      {busy ? <ActivityIndicator color={colors.primary} /> : null}
    </Page>
  );
}
