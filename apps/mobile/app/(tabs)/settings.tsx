import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Constants from "expo-constants";
import { router } from "expo-router";
import type { Href } from "expo-router";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { Alert, Pressable, Share, Text, View } from "react-native";
import {
  changePassword,
  exportAccountData,
  getAccountSettings,
  getAvailableAiModels,
  listSessions,
  queryKeys,
  saveAiSelection,
  saveProfile,
  setGeminiApiKey,
  signOutOtherSessions,
  testAiProvider,
  updatePreferences,
} from "../../src/api/services";
import { useAuth } from "../../src/auth/AuthProvider";
import { ActionButton, Brand, Notice, Page, PageHeading, Surface, TextField } from "../../src/components/ui";
import { EmptyState, ErrorState, LoadingState } from "../../src/components/data-ui";
import { type ThemeMode, useTheme } from "../../src/theme/ThemeProvider";

const themeModes: { value: ThemeMode; label: string; icon: ComponentProps<typeof Ionicons>["name"] }[] = [
  { value: "system", label: "System", icon: "phone-portrait-outline" },
  { value: "light", label: "Light", icon: "sunny-outline" },
  { value: "dark", label: "Dark", icon: "moon-outline" },
];

export default function SettingsScreen() {
  const { changeEmail, logout, user } = useAuth();
  const { colors, mode, setMode, storageError } = useTheme();
  const queryClient = useQueryClient();
  const account = useQuery({ queryKey: queryKeys.account, queryFn: getAccountSettings });
  const sessions = useQuery({ queryKey: ["active-sessions"], queryFn: listSessions });
  const [profileDraft, setProfileDraft] = useState<{
    displayName?: string;
    username?: string;
    avatarUrl?: string;
    bio?: string;
  }>({});
  const [currentPassword, setCurrentPassword] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [emailPassword, setEmailPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [editorDraft, setEditorDraft] = useState<{ fontSize?: string; tabSize?: string; wordWrap?: "on" | "off" }>({});
  const [aiDraft, setAiDraft] = useState<{ provider?: "ollama" | "gemini"; model?: string }>({});
  const [geminiKey, setGeminiKey] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const serverProfile = account.data?.profile;
  const displayName = profileDraft.displayName ?? serverProfile?.displayName ?? "";
  const username = profileDraft.username ?? serverProfile?.username ?? "";
  const avatarUrl = profileDraft.avatarUrl ?? serverProfile?.avatarUrl ?? "";
  const bio = profileDraft.bio ?? serverProfile?.bio ?? "";
  const provider = aiDraft.provider ?? account.data?.ai.provider ?? "ollama";
  const model = aiDraft.model ?? (aiDraft.provider ? "" : account.data?.ai.model ?? "");
  const editorPreferences = account.data?.preferences.editor && typeof account.data.preferences.editor === "object"
    ? account.data.preferences.editor as Record<string, unknown>
    : {};
  const fontSize = editorDraft.fontSize ?? String(typeof editorPreferences.fontSize === "number" ? editorPreferences.fontSize : 13);
  const tabSize = editorDraft.tabSize ?? String(typeof editorPreferences.tabSize === "number" ? editorPreferences.tabSize : 2);
  const wordWrap = editorDraft.wordWrap ?? (editorPreferences.wordWrap === "off" ? "off" : "on");
  const remoteThemeApplied = useRef(false);
  const remoteTheme = account.data?.preferences.theme;

  useEffect(() => {
    if (remoteThemeApplied.current || (remoteTheme !== "system" && remoteTheme !== "light" && remoteTheme !== "dark")) return;
    remoteThemeApplied.current = true;
    if (remoteTheme !== mode) void setMode(remoteTheme).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Unable to apply the account appearance preference."));
  }, [remoteTheme, mode, setMode]);

  const models = useQuery({
    queryKey: ["ai-models", provider],
    queryFn: () => getAvailableAiModels(provider),
    enabled: Boolean(account.data),
  });
  const activeSessions = sessions.data?.sessions;
  const otherSessionCount = activeSessions?.filter((session) => !session.current).length ?? 0;
  const setDisplayName = (value: string) => setProfileDraft((current) => ({ ...current, displayName: value }));
  const setUsername = (value: string) => setProfileDraft((current) => ({ ...current, username: value }));
  const setAvatarUrl = (value: string) => setProfileDraft((current) => ({ ...current, avatarUrl: value }));
  const setBio = (value: string) => setProfileDraft((current) => ({ ...current, bio: value }));
  const setFontSize = (value: string) => setEditorDraft((current) => ({ ...current, fontSize: value }));
  const setTabSize = (value: string) => setEditorDraft((current) => ({ ...current, tabSize: value }));
  const setWordWrap = (value: "on" | "off") => setEditorDraft((current) => ({ ...current, wordWrap: value }));
  const setProvider = (value: "ollama" | "gemini") => setAiDraft((current) => ({ ...current, provider: value }));
  const setModel = (value: string) => setAiDraft((current) => ({ ...current, model: value }));

  const saveProfileMutation = useMutation({
    mutationFn: () => saveProfile({
      displayName: displayName.trim() || null,
      username: username.trim() || null,
      avatarUrl: avatarUrl.trim() || null,
      bio: bio.trim() || null,
    }),
    onSuccess: async () => {
      setNotice("Profile saved.");
      setError("");
      setProfileDraft({});
      await queryClient.invalidateQueries({ queryKey: queryKeys.account });
    },
    onError: (reason) => setError(reason instanceof Error ? reason.message : "Unable to save your profile."),
  });

  async function saveTheme(next: ThemeMode) {
    setError("");
    setNotice("");
    try {
      await setMode(next);
      await updatePreferences({ theme: next });
      setNotice("Appearance preference saved.");
      await queryClient.invalidateQueries({ queryKey: queryKeys.account });
    } catch (reason) {
      setError(reason instanceof Error ? `Theme was applied locally but could not be saved to your account: ${reason.message}` : "Unable to save the appearance preference.");
    }
  }

  async function saveEditorPreferences() {
    const parsedFontSize = Number(fontSize);
    const parsedTabSize = Number(tabSize);
    if (!Number.isInteger(parsedFontSize) || parsedFontSize < 10 || parsedFontSize > 32 ||
      !Number.isInteger(parsedTabSize) || parsedTabSize < 1 || parsedTabSize > 8) {
      setError("Editor font size must be 10–32 and tab size must be 1–8.");
      return;
    }
    setBusy("editor");
    setError("");
    try {
      await updatePreferences({ editor: { fontSize: parsedFontSize, tabSize: parsedTabSize, wordWrap } });
      setNotice("Developer preferences saved.");
      await queryClient.invalidateQueries({ queryKey: queryKeys.account });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to save developer preferences.");
    } finally {
      setBusy("");
    }
  }

  async function saveAi() {
    if (!model) {
      setError("Choose an available AI model first.");
      return;
    }
    setBusy("ai");
    setError("");
    try {
      await saveAiSelection(provider, model);
      setNotice("AI provider and model saved.");
      await queryClient.invalidateQueries({ queryKey: queryKeys.account });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to save the AI configuration.");
    } finally {
      setBusy("");
    }
  }

  async function saveGeminiKey() {
    if (!geminiKey.trim()) return;
    setBusy("gemini-key");
    setError("");
    try {
      await setGeminiApiKey(geminiKey.trim());
      setGeminiKey("");
      setNotice("Gemini credential was verified and stored securely on the server.");
      await queryClient.invalidateQueries({ queryKey: queryKeys.account });
      await queryClient.invalidateQueries({ queryKey: ["ai-models", "gemini"] });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to save the Gemini key.");
    } finally {
      setBusy("");
    }
  }

  async function updatePassword() {
    if (newPassword.length < 12) {
      setError("Choose a password with at least 12 characters.");
      return;
    }
    setBusy("password");
    setError("");
    try {
      const result = await changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setNotice(result.message);
      await queryClient.invalidateQueries({ queryKey: ["active-sessions"] });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to update your password.");
    } finally {
      setBusy("");
    }
  }

  async function requestEmailChange() {
    setBusy("email");
    setError("");
    setNotice("");
    try {
      setNotice(await changeEmail(newEmail.trim().toLowerCase(), emailPassword));
      setNewEmail("");
      setEmailPassword("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to request an email change.");
    } finally {
      setBusy("");
    }
  }

  function confirmOtherSessions() {
    Alert.alert("Sign out other sessions?", "Other active CODEMIND sessions will be revoked. This device stays signed in.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Sign out others",
        style: "destructive",
        onPress: () => void signOutOtherSessions().then(async (result) => {
          setNotice(`${result.revoked} other session${result.revoked === 1 ? "" : "s"} signed out.`);
          await queryClient.invalidateQueries({ queryKey: ["active-sessions"] });
        }).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Unable to sign out other sessions.")),
      },
    ]);
  }

  async function exportData() {
    setBusy("export");
    setError("");
    try {
      const data = await exportAccountData();
      await Share.share({ title: "CODEMIND account export", message: JSON.stringify(data, null, 2) });
      setNotice("Your account export was prepared for sharing.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to export account data.");
    } finally {
      setBusy("");
    }
  }

  async function signOut() {
    setBusy("logout");
    setError("");
    try {
      await logout();
      await queryClient.clear();
      router.replace("/");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to sign out.");
    } finally {
      setBusy("");
    }
  }

  if (account.isLoading) return <Page><LoadingState label="Loading account settings…" /></Page>;
  if (account.isError) return <Page><PageHeading title="Settings" /><ErrorState message={account.error.message} /></Page>;
  if (!account.data) return <Page><PageHeading title="Settings" /><ErrorState message="Account settings were not returned." /></Page>;
  const settings = account.data;

  return (
    <Page>
      <Brand compact />
      <PageHeading eyebrow="ACCOUNT" title="Settings" detail="Manage your profile, security, AI, and mobile preferences." />
      {user?.role === "SUPER_ADMIN" || user?.teamRole === "OWNER" || user?.teamRole === "ADMIN" ? <ActionButton title="Open admin control center" icon="shield-checkmark-outline" secondary onPress={() => router.push("/admin" as Href)} /> : null}
      {error ? <ErrorState message={error} /> : null}
      {notice ? <Notice tone="success">{notice}</Notice> : null}
      <Surface>
        <Text style={{ color: colors.text, fontSize: 16, fontWeight: "700" }}>Account overview</Text>
        <View style={{ alignItems: "center", flexDirection: "row", gap: 12 }}>
          <View style={{ alignItems: "center", backgroundColor: colors.primarySurface, borderRadius: 22, height: 50, justifyContent: "center", width: 50 }}>
            {settings.profile.avatarUrl
              ? <Text style={{ color: colors.primary, fontSize: 18, fontWeight: "800" }}>{(settings.profile.displayName || settings.profile.email).slice(0, 1).toUpperCase()}</Text>
              : <Ionicons name="person-outline" size={22} color={colors.primary} />}
          </View>
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={{ color: colors.text, fontSize: 14, fontWeight: "700" }}>{settings.profile.displayName || settings.profile.username || "CODEMIND developer"}</Text>
            <Text style={{ color: colors.muted, fontSize: 12 }}>{settings.profile.email}</Text>
            <Text style={{ color: settings.profile.emailVerifiedAt ? colors.success : colors.danger, fontSize: 11 }}>
              {settings.profile.emailVerifiedAt ? "Email verified" : "Email not verified"}
            </Text>
          </View>
        </View>
        <Text style={{ color: colors.muted, fontSize: 12 }}>Member since {new Date(settings.profile.createdAt).toLocaleDateString()}</Text>
        <Text style={{ color: colors.muted, fontSize: 12 }}>GitHub: {settings.connections.github?.username ?? "Not connected"} · Account: active</Text>
      </Surface>

      <Surface>
        <Text style={{ color: colors.text, fontSize: 16, fontWeight: "700" }}>Email address</Text>
        <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 18 }}>Your current address stays active until you verify the new one. The verification email includes a link for CODEMIND Mobile.</Text>
        {!settings.security.hasPassword ? <Notice>Set a password under Security before requesting an email change.</Notice> : null}
        <TextField label="New email address" value={newEmail} onChangeText={setNewEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" />
        {settings.security.hasPassword ? <TextField label="Current password" value={emailPassword} onChangeText={setEmailPassword} secureTextEntry autoComplete="current-password" /> : null}
        <ActionButton title={busy === "email" ? "Sending…" : "Request email change"} icon="mail-outline" secondary disabled={busy !== "" || !settings.security.hasPassword || !newEmail || !emailPassword} onPress={() => void requestEmailChange()} />
      </Surface>

      <Surface>
        <Text style={{ color: colors.text, fontSize: 16, fontWeight: "700" }}>Personal profile</Text>
        <TextField label="Display name" value={displayName} onChangeText={setDisplayName} maxLength={80} />
        <TextField label="Username" value={username} onChangeText={setUsername} autoCapitalize="none" maxLength={30} helperText="3–30 letters, numbers, or underscores." />
        <TextField label="Avatar image URL" value={avatarUrl} onChangeText={setAvatarUrl} autoCapitalize="none" keyboardType="url" helperText="Optional HTTPS image URL." />
        <TextField label="Bio" value={bio} onChangeText={setBio} multiline maxLength={500} />
        <ActionButton title={saveProfileMutation.isPending ? "Saving…" : "Save profile"} icon="save-outline" disabled={saveProfileMutation.isPending} onPress={() => saveProfileMutation.mutate()} />
        {saveProfileMutation.isError ? <ErrorState message={saveProfileMutation.error.message} /> : null}
      </Surface>

      <Surface>
        <Text style={{ color: colors.text, fontSize: 16, fontWeight: "700" }}>Appearance</Text>
        <Text style={{ color: colors.muted, fontSize: 12 }}>Applied immediately on this device and saved to your account.</Text>
        <View style={{ gap: 8 }}>
          {themeModes.map((item) => {
            const selected = mode === item.value;
            return (
              <Pressable key={item.value} accessibilityRole="radio" accessibilityState={{ checked: selected }} onPress={() => void saveTheme(item.value)} style={{ alignItems: "center", backgroundColor: selected ? colors.primarySurface : colors.surface, borderColor: selected ? colors.primary : colors.border, borderRadius: 12, borderWidth: 1, flexDirection: "row", gap: 9, minHeight: 45, paddingHorizontal: 12 }}>
                <Ionicons name={item.icon} size={17} color={selected ? colors.primary : colors.muted} />
                <Text style={{ color: colors.text, flex: 1, fontSize: 13 }}>{item.label}</Text>
                {selected ? <Ionicons name="checkmark-circle" size={17} color={colors.primary} /> : null}
              </Pressable>
            );
          })}
        </View>
        {storageError ? <ErrorState message={storageError} /> : null}
      </Surface>

      <Surface>
        <Text style={{ color: colors.text, fontSize: 16, fontWeight: "700" }}>Developer preferences</Text>
        <TextField label="Editor font size" value={fontSize} onChangeText={setFontSize} keyboardType="number-pad" />
        <TextField label="Tab size" value={tabSize} onChangeText={setTabSize} keyboardType="number-pad" />
        <View style={{ flexDirection: "row", gap: 8 }}>
          {(["on", "off"] as const).map((value) => (
            <View key={value} style={{ flex: 1 }}>
              <ActionButton title={`Word wrap ${value}`} secondary={wordWrap !== value} onPress={() => setWordWrap(value)} />
            </View>
          ))}
        </View>
        <ActionButton title={busy === "editor" ? "Saving…" : "Save editor preferences"} icon="save-outline" disabled={busy !== ""} onPress={() => void saveEditorPreferences()} />
      </Surface>

      <Surface>
        <Text style={{ color: colors.text, fontSize: 16, fontWeight: "700" }}>AI configuration</Text>
        <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 18 }}>Choose a server-configured Ollama model or your securely stored Gemini credential. API keys are never returned to this app.</Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {(["ollama", "gemini"] as const).map((value) => (
            <View key={value} style={{ flex: 1 }}>
              <ActionButton title={value === "ollama" ? "Ollama · local" : "Gemini · cloud"} secondary={provider !== value} onPress={() => { setProvider(value); setModel(""); }} />
            </View>
          ))}
        </View>
        {provider === "ollama" ? (
          <Notice>Local provider endpoint: {settings.ai.ollamaEndpoint}</Notice>
        ) : (
          <>
            <Text style={{ color: colors.muted, fontSize: 12 }}>{settings.ai.geminiConfigured ? `A key is configured (${settings.ai.geminiCredentialSource ?? "server"} managed).` : "No Gemini key is configured."}</Text>
            <TextField label="Gemini API key" value={geminiKey} onChangeText={setGeminiKey} secureTextEntry autoCapitalize="none" autoCorrect={false} helperText="Sent only to the CODEMIND API over HTTPS; the key is encrypted server-side." />
            <ActionButton title={busy === "gemini-key" ? "Verifying and saving…" : "Save Gemini key securely"} secondary disabled={busy !== "" || !geminiKey.trim()} onPress={() => void saveGeminiKey()} />
          </>
        )}
        {models.isLoading ? <LoadingState label="Checking available models…" /> : null}
        {models.isError ? <ErrorState message={models.error.message} /> : null}
        {models.data?.map((availableModel) => (
          <Pressable key={availableModel} accessibilityRole="radio" accessibilityState={{ checked: model === availableModel }} onPress={() => setModel(availableModel)} style={{ alignItems: "center", borderColor: model === availableModel ? colors.primary : colors.border, borderRadius: 10, borderWidth: 1, flexDirection: "row", minHeight: 42, paddingHorizontal: 11 }}>
            <Text style={{ color: colors.text, flex: 1, fontSize: 12 }}>{availableModel}</Text>
            {model === availableModel ? <Ionicons name="checkmark-circle" size={17} color={colors.primary} /> : null}
          </Pressable>
        ))}
        {models.data?.length === 0 ? <EmptyState title="No models available" detail={provider === "ollama" ? "Install or configure a model on the API server." : "Check the Gemini credential and available model access."} /> : null}
        <ActionButton title={busy === "ai" ? "Saving…" : "Save AI selection"} icon="save-outline" disabled={busy !== "" || !model} onPress={() => void saveAi()} />
        <ActionButton title="Test selected AI provider" icon="pulse-outline" secondary disabled={busy !== ""} onPress={() => void testAiProvider().then((result) => setNotice(result.message)).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "AI provider test failed."))} />
      </Surface>

      <Surface>
        <Text style={{ color: colors.text, fontSize: 16, fontWeight: "700" }}>Security</Text>
        <Text style={{ color: colors.muted, fontSize: 12 }}>Two-factor authentication: {settings.capabilities.twoFactorAuthentication ? "available" : "not supported by this account"}.</Text>
        {settings.security.hasPassword ? <TextField label="Current password" value={currentPassword} onChangeText={setCurrentPassword} secureTextEntry autoComplete="current-password" /> : null}
        <TextField label="New password" value={newPassword} onChangeText={setNewPassword} secureTextEntry autoComplete="new-password" helperText="At least 12 characters." />
        <ActionButton title={busy === "password" ? "Updating…" : "Change password"} icon="key-outline" secondary disabled={busy !== "" || !newPassword || (settings.security.hasPassword && !currentPassword)} onPress={() => void updatePassword()} />
        {sessions.isLoading ? <LoadingState label="Loading active sessions…" /> : null}
        {sessions.isError ? <ErrorState message={sessions.error.message} /> : null}
        {(activeSessions ?? []).map((session) => (
          <View key={session.id} style={{ borderTopColor: colors.border, borderTopWidth: 1, gap: 3, paddingTop: 8 }}>
            <Text style={{ color: colors.text, fontSize: 12, fontWeight: "600" }}>{session.current ? "This device" : "Active session"}</Text>
            <Text style={{ color: colors.muted, fontSize: 11 }}>Signed in {new Date(session.createdAt).toLocaleString()} · expires {new Date(session.expiresAt).toLocaleDateString()}</Text>
          </View>
        ))}
        {otherSessionCount > 0 ? <ActionButton title={`Sign out ${otherSessionCount} other session${otherSessionCount === 1 ? "" : "s"}`} icon="log-out-outline" secondary onPress={confirmOtherSessions} /> : null}
      </Surface>

      <Surface>
        <Text style={{ color: colors.text, fontSize: 16, fontWeight: "700" }}>Notifications</Text>
        {settings.capabilities.notificationPreferences
          ? <Text style={{ color: colors.muted, fontSize: 12 }}>Notification preferences are available through this CODEMIND account.</Text>
          : <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 18 }}>This account does not currently expose notification preference controls. No unsupported settings are shown.</Text>}
      </Surface>

      <Surface>
        <Text style={{ color: colors.text, fontSize: 16, fontWeight: "700" }}>Privacy and data</Text>
        <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 18 }}>Export the profile, repositories, workspace files (excluding credentials), conversations, and supported account preferences currently available from the API.</Text>
        <ActionButton title={busy === "export" ? "Preparing export…" : "Export account data"} icon="download-outline" secondary disabled={busy !== ""} onPress={() => void exportData()} />
      </Surface>

      <Surface>
        <Text style={{ color: colors.text, fontSize: 16, fontWeight: "700" }}>About CODEMIND</Text>
        <Text style={{ color: colors.muted, fontSize: 12 }}>Mobile version {Constants.expoConfig?.version ?? "1.0.0"}</Text>
        <Text style={{ color: colors.muted, fontSize: 12 }}>Billing: {settings.capabilities.billing ? "available" : "not offered through this product"} · Mobile app settings are stored with your authenticated CODEMIND account.</Text>
      </Surface>
      <ActionButton title={busy === "logout" ? "Signing out…" : "Sign out"} icon="log-out-outline" secondary disabled={busy !== ""} onPress={() => void signOut()} />
    </Page>
  );
}
