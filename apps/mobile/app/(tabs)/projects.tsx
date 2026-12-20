import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { Alert, Modal, Pressable, Text, TextInput, View } from "react-native";
import { archiveWorkspace, createWorkspace, getRepositories, getWorkspaces, queryKeys } from "../../src/api/services";
import { ActionButton, Notice, Page, PageHeading, Surface } from "../../src/components/ui";
import { EmptyState, ErrorState, LoadingState } from "../../src/components/data-ui";
import { useWorkspaceSelection } from "../../src/state/workspace-store";
import { useTheme } from "../../src/theme/ThemeProvider";

export default function ProjectsScreen() {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const selectWorkspace = useWorkspaceSelection((state) => state.selectWorkspace);
  const workspaces = useQuery({ queryKey: queryKeys.workspaces, queryFn: getWorkspaces });
  const repositories = useQuery({ queryKey: queryKeys.repositories, queryFn: getRepositories });
  const [dialogOpen, setDialogOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const create = useMutation({
    mutationFn: createWorkspace,
    onSuccess: async (workspace) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.workspaces });
      setDialogOpen(false);
      setName("");
      selectWorkspace(workspace.id);
      router.push("/(tabs)/ide");
    },
    onError: (reason) => setError(reason instanceof Error ? reason.message : "Unable to create a workspace."),
  });
  const archive = useMutation({
    mutationFn: archiveWorkspace,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.workspaces }),
    onError: (reason) => setError(reason instanceof Error ? reason.message : "Unable to archive this workspace."),
  });

  function openWorkspace(id: string) {
    selectWorkspace(id);
    router.push("/(tabs)/ide");
  }

  function confirmArchive(id: string, label: string) {
    Alert.alert("Archive workspace?", `${label} will be hidden from the workspace list. Its files are retained and can be restored in the web IDE.`, [
      { text: "Cancel", style: "cancel" },
      { text: "Archive", style: "destructive", onPress: () => archive.mutate(id) },
    ]);
  }

  return (
    <Page>
      <PageHeading eyebrow="PROJECTS" title="Your projects" detail="Create standalone workspaces or continue with your connected GitHub repositories." />
      {error ? <Notice tone="error">{error}</Notice> : null}
      <ActionButton title="New standalone workspace" icon="add-outline" onPress={() => { setError(""); setDialogOpen(true); }} />
      {workspaces.isLoading ? <LoadingState label="Loading your workspaces…" /> : null}
      {workspaces.isError ? <ErrorState message={workspaces.error.message} /> : null}
      <View style={{ gap: 10 }}>
        <Text style={{ color: colors.text, fontSize: 17, fontWeight: "700" }}>Workspaces</Text>
        {workspaces.data?.map((workspace) => (
          <Surface key={workspace.id} style={{ padding: 14 }}>
            <View style={{ alignItems: "center", flexDirection: "row", gap: 11 }}>
              <View style={{ alignItems: "center", backgroundColor: colors.primarySurface, borderRadius: 12, height: 40, justifyContent: "center", width: 40 }}>
                <Ionicons name={workspace.repositoryId ? "logo-github" : "folder-open-outline"} size={19} color={colors.primary} />
              </View>
              <Pressable accessibilityRole="button" onPress={() => openWorkspace(workspace.id)} style={{ flex: 1, gap: 4 }}>
                <Text numberOfLines={1} style={{ color: colors.text, fontSize: 14, fontWeight: "700" }}>{workspace.name}</Text>
                <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12 }}>{workspace.repository?.fullName ?? "Standalone · files stored with your CODEMIND workspace"}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={`Archive ${workspace.name}`} onPress={() => confirmArchive(workspace.id, workspace.name)} hitSlop={8}>
                <Ionicons name="archive-outline" size={18} color={colors.muted} />
              </Pressable>
            </View>
          </Surface>
        ))}
        {workspaces.data?.length === 0 ? <EmptyState title="No workspaces yet" detail="Create a standalone workspace. GitHub is optional." /> : null}
      </View>
      {repositories.isLoading ? <LoadingState label="Loading repositories…" /> : null}
      {repositories.isError ? <ErrorState message={repositories.error.message} /> : null}
      <View style={{ gap: 10 }}>
        <Text style={{ color: colors.text, fontSize: 17, fontWeight: "700" }}>Connected repositories</Text>
        {repositories.data?.map((repository) => (
          <Surface key={repository.id} style={{ padding: 14 }}>
            <Pressable accessibilityRole="button" onPress={() => router.push("/(tabs)/github")} style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Ionicons name="logo-github" size={19} color={colors.text} />
              <View style={{ flex: 1, gap: 3 }}>
                <Text numberOfLines={1} style={{ color: colors.text, fontSize: 14, fontWeight: "700" }}>{repository.fullName}</Text>
                <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12 }}>{repository.description || repository.defaultBranch}</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={colors.muted} />
            </Pressable>
          </Surface>
        ))}
        {repositories.data?.length === 0 ? <EmptyState title="No repositories imported" detail="Connect GitHub from the GitHub tab, or continue with standalone workspaces." /> : null}
      </View>
      <Modal visible={dialogOpen} transparent animationType="fade" onRequestClose={() => setDialogOpen(false)}>
        <View style={{ alignItems: "center", backgroundColor: "#0008", flex: 1, justifyContent: "center", padding: 22 }}>
          <Surface style={{ width: "100%" }}>
            <Text style={{ color: colors.text, fontSize: 17, fontWeight: "700" }}>Create a workspace</Text>
            <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19 }}>A private standalone project, ready to edit without GitHub.</Text>
            <TextInput
              accessibilityLabel="Workspace name"
              autoFocus
              value={name}
              onChangeText={setName}
              placeholder="My project"
              placeholderTextColor={colors.muted}
              style={{ borderColor: colors.border, borderRadius: 12, borderWidth: 1, color: colors.text, minHeight: 48, paddingHorizontal: 12 }}
            />
            {create.isError ? <ErrorState message={create.error.message} /> : null}
            <ActionButton title={create.isPending ? "Creating…" : "Create workspace"} disabled={create.isPending || !name.trim()} onPress={() => create.mutate(name.trim())} />
            <ActionButton title="Cancel" secondary disabled={create.isPending} onPress={() => setDialogOpen(false)} />
          </Surface>
        </View>
      </Modal>
    </Page>
  );
}
