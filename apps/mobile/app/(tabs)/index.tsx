import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { Text, View } from "react-native";
import { useAuth } from "../../src/auth/AuthProvider";
import { ActionButton, Brand, Page, PageHeading, Surface } from "../../src/components/ui";
import { EmptyState, ErrorState, LoadingState } from "../../src/components/data-ui";
import { getAccountSettings, getConversations, getWorkspaces, queryKeys } from "../../src/api/services";
import { useTheme } from "../../src/theme/ThemeProvider";

export default function HomeScreen() {
  const { user } = useAuth();
  const { colors } = useTheme();
  const account = useQuery({ queryKey: queryKeys.account, queryFn: getAccountSettings });
  const workspaces = useQuery({ queryKey: queryKeys.workspaces, queryFn: getWorkspaces });
  const conversations = useQuery({ queryKey: queryKeys.conversations, queryFn: getConversations });
  const greeting = user?.displayName?.trim() || user?.email.split("@")[0] || "developer";

  return (
    <Page>
      <Brand compact />
      <PageHeading eyebrow="YOUR CODEMIND" title={`Welcome, ${greeting}`} detail="Your projects, code, and NEXUS conversations in one place." />
      {account.isError ? <ErrorState message={account.error.message} /> : null}
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Surface style={{ flex: 1, padding: 14 }}>
          <Ionicons name="folder-open-outline" size={20} color={colors.primary} />
          <Text style={{ color: colors.text, fontSize: 21, fontWeight: "800" }}>{workspaces.data?.length ?? "—"}</Text>
          <Text style={{ color: colors.muted, fontSize: 12 }}>Workspaces</Text>
        </Surface>
        <Surface style={{ flex: 1, padding: 14 }}>
          <Ionicons name="chatbubbles-outline" size={20} color={colors.primary} />
          <Text style={{ color: colors.text, fontSize: 21, fontWeight: "800" }}>{conversations.data?.length ?? "—"}</Text>
          <Text style={{ color: colors.muted, fontSize: 12 }}>AI conversations</Text>
        </Surface>
      </View>
      {(workspaces.isLoading || conversations.isLoading) ? <LoadingState label="Loading your projects…" /> : null}
      {workspaces.isError ? <ErrorState message={workspaces.error.message} /> : null}
      {conversations.isError ? <ErrorState message={conversations.error.message} /> : null}
      <View style={{ gap: 10 }}>
        <Text style={{ color: colors.text, fontSize: 17, fontWeight: "700" }}>Recent workspaces</Text>
        {workspaces.data?.slice(0, 3).map((workspace) => (
          <Surface key={workspace.id} style={{ padding: 14 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Ionicons name={workspace.repositoryId ? "logo-github" : "folder-outline"} size={18} color={colors.primary} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text numberOfLines={1} style={{ color: colors.text, fontWeight: "700" }}>{workspace.name}</Text>
                <Text style={{ color: colors.muted, fontSize: 12 }}>{workspace.repository?.fullName ?? "Standalone workspace"}</Text>
              </View>
            </View>
          </Surface>
        ))}
        {workspaces.data?.length === 0 ? <EmptyState title="No workspaces yet" detail="Create your first standalone workspace from Projects." /> : null}
        <ActionButton title="Open Projects" icon="arrow-forward-outline" secondary onPress={() => router.push("/(tabs)/projects")} />
      </View>
      <View style={{ gap: 10 }}>
        <Text style={{ color: colors.text, fontSize: 17, fontWeight: "700" }}>Recent NEXUS conversations</Text>
        {conversations.data?.slice(0, 3).map((conversation) => (
          <Surface key={conversation.id} style={{ padding: 14 }}>
            <Text numberOfLines={1} style={{ color: colors.text, fontWeight: "700" }}>{conversation.title}</Text>
            <Text style={{ color: colors.muted, fontSize: 12 }}>{conversation.updatedAt ? new Date(conversation.updatedAt).toLocaleDateString() : ""}</Text>
          </Surface>
        ))}
        {conversations.data?.length === 0 ? <EmptyState title="Start a conversation" detail="Ask NEXUS about code, errors, or your connected projects." /> : null}
        <ActionButton title="Ask NEXUS AI" icon="sparkles-outline" onPress={() => router.push("/(tabs)/nexus")} />
      </View>
      <Surface>
        <Text style={{ color: colors.text, fontSize: 15, fontWeight: "700" }}>Account</Text>
        <Text style={{ color: colors.muted, fontSize: 13 }}>{account.data?.profile.displayName || account.data?.profile.email || user?.email}</Text>
        <Text style={{ color: colors.muted, fontSize: 12 }}>
          {account.data?.profile.emailVerifiedAt ? "Verified account" : "Email verification status unavailable"}
        </Text>
      </Surface>
    </Page>
  );
}
