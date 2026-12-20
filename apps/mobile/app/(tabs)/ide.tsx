import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Linking, Modal, Pressable, Text, TextInput, View } from "react-native";
import {
  createClientMessageId,
  createConversation,
  deleteWorkspaceFile,
  executeWorkspaceCommand,
  getAccountSettings,
  getWorkspaces,
  getWorkspaceFile,
  listAllWorkspaceEntries,
  queryKeys,
  renameWorkspaceFile,
  saveWorkspaceFile,
  sendConversationMessage,
  startWorkspacePreview,
  syncWorkspaceFiles,
  type WorkspaceTreeEntry,
} from "../../src/api/services";
import { ActionButton, Notice, Page, PageHeading, Surface } from "../../src/components/ui";
import { CodeBlock } from "../../src/components/CodeBlock";
import { EmptyState, ErrorState, LoadingState } from "../../src/components/data-ui";
import { useWorkspaceSelection } from "../../src/state/workspace-store";
import { useTheme } from "../../src/theme/ThemeProvider";
import { mobileApi } from "../../src/api/mobile-api";

type DialogMode = "create" | "rename" | null;
type Port = 3000 | 4173 | 5173 | 8000;
const EMPTY_ENTRIES: WorkspaceTreeEntry[] = [];
const ROOT_EXPANDED = new Set([""]);

function languageFromPath(path: string) {
  const extension = path.split(".").pop()?.toLowerCase();
  const languages: Record<string, string> = { ts: "TypeScript", tsx: "TSX", js: "JavaScript", jsx: "JSX", json: "JSON", css: "CSS", html: "HTML", py: "Python", md: "Markdown", sh: "Shell" };
  return extension ? languages[extension] ?? extension : "text";
}

export default function IdeScreen() {
  const { colors, scheme } = useTheme();
  const queryClient = useQueryClient();
  const workspaceId = useWorkspaceSelection((state) => state.workspaceId);
  const selectedFile = useWorkspaceSelection((state) => state.filePath);
  const selectWorkspace = useWorkspaceSelection((state) => state.selectWorkspace);
  const selectFile = useWorkspaceSelection((state) => state.selectFile);
  const selectConversation = useWorkspaceSelection((state) => state.selectConversation);
  const workspaces = useQuery({ queryKey: queryKeys.workspaces, queryFn: getWorkspaces });
  const account = useQuery({ queryKey: queryKeys.account, queryFn: getAccountSettings });
  const tree = useQuery({
    queryKey: queryKeys.workspaceTree(workspaceId ?? ""),
    queryFn: () => listAllWorkspaceEntries(workspaceId!),
    enabled: Boolean(workspaceId),
  });
  const file = useQuery({
    queryKey: queryKeys.workspaceFile(workspaceId ?? "", selectedFile ?? ""),
    queryFn: () => getWorkspaceFile(workspaceId!, selectedFile!),
    enabled: Boolean(workspaceId && selectedFile),
  });
  const [expandedByWorkspace, setExpandedByWorkspace] = useState<Record<string, Set<string>>>({});
  const [editorDraft, setEditorDraft] = useState<{ path: string; content: string } | null>(null);
  const [highlightedFile, setHighlightedFile] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogMode>(null);
  const [dialogValue, setDialogValue] = useState("");
  const [fileError, setFileError] = useState("");
  const [terminalCommand, setTerminalCommand] = useState("");
  const [terminalResult, setTerminalResult] = useState<{ workspaceId: string; exitCode: number; stdout: string; stderr: string } | null>(null);
  const [terminalError, setTerminalError] = useState("");
  const [previewCommand, setPreviewCommand] = useState("npm run dev -- --host 0.0.0.0");
  const [previewPort, setPreviewPort] = useState<Port>(5173);
  const [previewError, setPreviewError] = useState("");
  const [busyAction, setBusyAction] = useState("");

  useEffect(() => {
    if (!workspaceId && workspaces.data?.length) selectWorkspace(workspaces.data[0].id);
  }, [workspaceId, workspaces.data, selectWorkspace]);

  const activeWorkspace = workspaces.data?.find((workspace) => workspace.id === workspaceId);
  const entries = tree.data?.entries ?? EMPTY_ENTRIES;
  const expanded = workspaceId ? expandedByWorkspace[workspaceId] ?? ROOT_EXPANDED : ROOT_EXPANDED;
  const content = selectedFile && editorDraft?.path === selectedFile ? editorDraft.content : file.data?.content ?? "";
  const dirty = Boolean(selectedFile && editorDraft?.path === selectedFile && editorDraft.content !== file.data?.content);
  const highlighted = selectedFile !== null && highlightedFile === selectedFile;
  const editorPreferences = account.data?.preferences.editor && typeof account.data.preferences.editor === "object"
    ? account.data.preferences.editor as Record<string, unknown>
    : {};
  const editorFontSize = typeof editorPreferences.fontSize === "number" ? editorPreferences.fontSize : 13;
  const visibleEntries = useMemo(() => entries.filter((entry) => {
    const parents = entry.path.split("/").slice(0, -1);
    for (let index = 0; index < parents.length; index += 1) {
      if (!expanded.has(parents.slice(0, index + 1).join("/"))) return false;
    }
    return true;
  }), [entries, expanded]);
  const fileCount = entries.filter((entry) => entry.type === "file").length;
  const save = useMutation({
    mutationFn: () => saveWorkspaceFile(workspaceId!, selectedFile!, content),
    onSuccess: async () => {
      setEditorDraft({ path: selectedFile!, content });
      setFileError("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.workspaceTree(workspaceId!) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.workspaceFile(workspaceId!, selectedFile!) }),
      ]);
    },
    onError: (reason) => setFileError(reason instanceof Error ? reason.message : "Unable to save this file."),
  });

  async function createFile() {
    const path = dialogValue.trim();
    if (!workspaceId || !path) return;
    setBusyAction("create");
    setFileError("");
    try {
      await saveWorkspaceFile(workspaceId, path, "");
      await queryClient.invalidateQueries({ queryKey: queryKeys.workspaceTree(workspaceId) });
      setDialog(null);
      setDialogValue("");
      selectFile(path);
    } catch (reason) {
      setFileError(reason instanceof Error ? reason.message : "Unable to create this file.");
    } finally {
      setBusyAction("");
    }
  }

  async function renameFile() {
    const toPath = dialogValue.trim();
    if (!workspaceId || !selectedFile || !toPath) return;
    setBusyAction("rename");
    setFileError("");
    try {
      await renameWorkspaceFile(workspaceId, selectedFile, toPath);
      await queryClient.invalidateQueries({ queryKey: queryKeys.workspaceTree(workspaceId) });
      await queryClient.invalidateQueries({ queryKey: queryKeys.workspaceFile(workspaceId, selectedFile) });
      setDialog(null);
      setDialogValue("");
      selectFile(toPath);
    } catch (reason) {
      setFileError(reason instanceof Error ? reason.message : "Unable to rename this file.");
    } finally {
      setBusyAction("");
    }
  }

  function confirmDelete() {
    if (!workspaceId || !selectedFile) return;
    Alert.alert("Delete file?", `This removes ${selectedFile} from the workspace.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          setBusyAction("delete");
          void deleteWorkspaceFile(workspaceId, selectedFile).then(async () => {
            selectFile(null);
            setEditorDraft(null);
            await queryClient.invalidateQueries({ queryKey: queryKeys.workspaceTree(workspaceId) });
          }).catch((reason: unknown) => setFileError(reason instanceof Error ? reason.message : "Unable to delete this file."))
            .finally(() => setBusyAction(""));
        },
      },
    ]);
  }

  async function runCommand() {
    if (!workspaceId || !terminalCommand.trim()) return;
    setTerminalError("");
    setBusyAction("terminal");
    try {
      const result = await executeWorkspaceCommand(workspaceId, terminalCommand.trim());
      setTerminalResult({ workspaceId, ...result });
      setTerminalCommand("");
    } catch (reason) {
      setTerminalError(reason instanceof Error ? reason.message : "The sandbox command failed.");
    } finally {
      setBusyAction("");
    }
  }

  async function runPreview() {
    if (!workspaceId || !previewCommand.trim()) return;
    setPreviewError("");
    setBusyAction("preview");
    try {
      const response = await startWorkspacePreview(workspaceId, previewCommand.trim(), previewPort);
      await Linking.openURL(response.preview.url);
    } catch (reason) {
      setPreviewError(reason instanceof Error ? reason.message : "Unable to start the preview.");
    } finally {
      setBusyAction("");
    }
  }

  async function syncSandbox() {
    if (!workspaceId) return;
    setBusyAction("sync");
    setFileError("");
    try {
      const result = await syncWorkspaceFiles(workspaceId);
      await queryClient.invalidateQueries({ queryKey: queryKeys.workspaceTree(workspaceId) });
      Alert.alert("Workspace synchronized", `${result.syncedFiles} sandbox file${result.syncedFiles === 1 ? "" : "s"} updated.`);
    } catch (reason) {
      setFileError(reason instanceof Error ? reason.message : "Unable to synchronize sandbox files.");
    } finally {
      setBusyAction("");
    }
  }

  async function askNexusAboutFile() {
    if (!workspaceId || !selectedFile) return;
    setBusyAction("nexus");
    setFileError("");
    try {
      const currentWorkspace = await mobileApi.request<{ workspace: { repositoryId: string | null } }>(`/ide/workspaces/${encodeURIComponent(workspaceId)}`);
      const conversationId = await createConversation(currentWorkspace.workspace.repositoryId);
      const snippet = content.slice(0, 7000);
      const prompt = `Help me understand or improve this file: ${selectedFile}\n\n\`\`\`${languageFromPath(selectedFile)}\n${snippet}\n\`\`\``;
      await sendConversationMessage(conversationId, prompt, createClientMessageId());
      selectConversation(conversationId);
      router.push("/(tabs)/nexus");
    } catch (reason) {
      setFileError(reason instanceof Error ? reason.message : "Unable to send this file to NEXUS.");
    } finally {
      setBusyAction("");
    }
  }

  function toggleDirectory(path: string) {
    if (!workspaceId) return;
    setExpandedByWorkspace((byWorkspace) => {
      const current = byWorkspace[workspaceId] ?? ROOT_EXPANDED;
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return { ...byWorkspace, [workspaceId]: next };
    });
  }

  return (
    <Page>
      <PageHeading eyebrow="TOUCH-FRIENDLY CODING" title="NEXUS IDE" detail="Browse, edit, and run your workspace from your phone." />
      {workspaces.isLoading ? <LoadingState label="Loading workspaces…" /> : null}
      {workspaces.isError ? <ErrorState message={workspaces.error.message} /> : null}
      {workspaces.data?.length ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {workspaces.data.map((workspace) => (
            <Pressable
              key={workspace.id}
              accessibilityRole="button"
              accessibilityState={{ selected: workspace.id === workspaceId }}
              onPress={() => selectWorkspace(workspace.id)}
              style={{ backgroundColor: workspace.id === workspaceId ? colors.primarySurface : colors.surface, borderColor: workspace.id === workspaceId ? colors.primary : colors.border, borderRadius: 18, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 9 }}
            >
              <Text numberOfLines={1} style={{ maxWidth: 180, color: workspace.id === workspaceId ? colors.primary : colors.text, fontSize: 12, fontWeight: "600" }}>{workspace.name}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {!workspaces.isLoading && workspaces.data?.length === 0 ? (
        <Surface>
          <EmptyState title="Create a workspace to begin" detail="Standalone workspaces are ready to use without connecting GitHub." />
          <ActionButton title="Open Projects" onPress={() => router.push("/(tabs)/projects")} />
        </Surface>
      ) : null}
      {activeWorkspace ? (
        <>
          <Surface style={{ gap: 8, padding: 14 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Ionicons name="folder-open-outline" size={18} color={colors.primary} />
              <Text style={{ color: colors.text, fontSize: 14, fontWeight: "700" }}>{activeWorkspace.name}</Text>
            </View>
            <Text style={{ color: colors.muted, fontSize: 11, lineHeight: 16 }}>
              {fileCount.toLocaleString()} eligible text files · editor limit 1 MB/file · sandbox sync limit 4,000 files, 25 MB total, 2 MB/file. Hidden credentials and generated folders are excluded.
            </Text>
          </Surface>
          {tree.isLoading ? <LoadingState label="Loading every directory and page…" /> : null}
          {tree.isError ? <ErrorState message={tree.error.message} /> : null}
          {tree.data && (tree.data.excluded.credentialFiles + tree.data.excluded.generatedDirectories + tree.data.excluded.largeFiles + tree.data.excluded.nonTextFiles > 0) ? (
            <Notice>
              Explorer exclusions reported by the API: {tree.data.excluded.credentialFiles} credential files, {tree.data.excluded.generatedDirectories} generated folders, {tree.data.excluded.largeFiles} oversized files, {tree.data.excluded.nonTextFiles} binary files.
            </Notice>
          ) : null}
          <View style={{ flexDirection: "row", gap: 8 }}>
            <View style={{ flex: 1 }}><ActionButton title="New file" icon="document-text-outline" secondary onPress={() => { setDialogValue(""); setDialog("create"); }} /></View>
            <View style={{ flex: 1 }}><ActionButton title={busyAction === "sync" ? "Syncing…" : "Sync sandbox"} icon="sync-outline" secondary disabled={busyAction !== ""} onPress={() => void syncSandbox()} /></View>
          </View>
          <Surface style={{ gap: 5, padding: 12 }}>
            <Text style={{ color: colors.text, fontSize: 14, fontWeight: "700", paddingBottom: 4 }}>Files</Text>
            {visibleEntries.map((entry: WorkspaceTreeEntry) => {
              const isDirectory = entry.type === "directory";
              const open = expanded.has(entry.path);
              const selected = entry.path === selectedFile;
              const depth = entry.path.split("/").length - 1;
              return (
                <Pressable
                  key={entry.path}
                  accessibilityRole="button"
                  accessibilityState={isDirectory ? { expanded: open } : { selected }}
                  onPress={() => {
                    if (isDirectory) toggleDirectory(entry.path);
                    else if (entry.type === "file") { selectFile(entry.path); setFileError(""); }
                  }}
                  style={{ alignItems: "center", backgroundColor: selected ? colors.primarySurface : "transparent", borderRadius: 9, flexDirection: "row", gap: 8, minHeight: 38, paddingHorizontal: 8, paddingLeft: 8 + depth * 14 }}
                >
                  <Ionicons
                    name={isDirectory ? open ? "chevron-down" : "chevron-forward" : entry.type === "file" ? "document-text-outline" : "alert-circle-outline"}
                    size={15}
                    color={entry.type === "unsupported" ? colors.danger : isDirectory ? colors.primary : colors.muted}
                  />
                  <Text numberOfLines={1} style={{ color: selected ? colors.primary : entry.type === "unsupported" ? colors.danger : colors.text, flex: 1, fontSize: 12, fontWeight: selected ? "700" : "500" }}>
                    {entry.name}
                  </Text>
                  {entry.type === "file" && entry.size !== null ? <Text style={{ color: colors.muted, fontSize: 10 }}>{entry.size < 1024 ? `${entry.size} B` : `${(entry.size / 1024).toFixed(0)} KB`}</Text> : null}
                  {entry.type === "unsupported" ? <Text style={{ color: colors.danger, fontSize: 10 }}>{entry.reason ?? "not editable"}</Text> : null}
                </Pressable>
              );
            })}
            {!tree.isLoading && !tree.isError && !entries.length ? <EmptyState title="This workspace is empty" detail="Create a file to start building your project." /> : null}
          </Surface>
          {selectedFile ? (
            <Surface>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                <Ionicons name="document-text-outline" size={16} color={colors.primary} />
                <Text numberOfLines={1} style={{ color: colors.text, flex: 1, fontSize: 13, fontWeight: "700" }}>{selectedFile}</Text>
              </View>
              {file.isLoading ? <LoadingState label="Opening file…" /> : null}
              {file.isError ? <ErrorState message={file.error.message} /> : null}
              {file.data ? (
                <>
                  {file.data.source === "repository" ? <Notice>This file is from the synchronized GitHub source. Saving changes creates a workspace override; the original repository is unchanged until a commit.</Notice> : null}
                  <View style={{ flexDirection: "row", gap: 7 }}>
                    <View style={{ flex: 1 }}><ActionButton title={dirty ? "Save changes" : "Saved"} icon="save-outline" disabled={!dirty || save.isPending} onPress={() => save.mutate()} /></View>
                    <View style={{ flex: 1 }}><ActionButton title={highlighted ? "Edit" : "Highlight"} secondary onPress={() => setHighlightedFile(highlighted ? null : selectedFile)} /></View>
                  </View>
                  <View style={{ flexDirection: "row", gap: 7 }}>
                    <View style={{ flex: 1 }}><ActionButton title="Rename" icon="create-outline" secondary onPress={() => { setDialogValue(selectedFile); setDialog("rename"); }} /></View>
                    <View style={{ flex: 1 }}><ActionButton title="Delete" icon="trash-outline" secondary onPress={confirmDelete} /></View>
                  </View>
                  {highlighted ? <CodeBlock code={content} language={languageFromPath(selectedFile)} /> : (
                    <TextInput
                      accessibilityLabel={`Edit ${selectedFile}`}
                      value={content}
                      onChangeText={(value) => setEditorDraft({ path: selectedFile, content: value })}
                      multiline
                      autoCapitalize="none"
                      autoCorrect={false}
                      spellCheck={false}
                      textAlignVertical="top"
                      style={{ backgroundColor: scheme === "dark" ? "#0B1020" : "#101828", borderRadius: 12, color: "#F5F7FB", fontFamily: "monospace", fontSize: editorFontSize, lineHeight: editorFontSize + 7, minHeight: 280, padding: 13 }}
                    />
                  )}
                  {fileError ? <ErrorState message={fileError} /> : null}
                  <ActionButton title={busyAction === "nexus" ? "Opening NEXUS…" : "Ask NEXUS about this file"} icon="sparkles-outline" secondary disabled={busyAction !== ""} onPress={() => void askNexusAboutFile()} />
                </>
              ) : null}
            </Surface>
          ) : null}
          <Surface>
            <Text style={{ color: colors.text, fontSize: 15, fontWeight: "700" }}>Sandbox terminal</Text>
            <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 18 }}>
              Commands run in the Vercel Sandbox workspace root. Networking remains disabled by default; each command starts in a fresh shell.
            </Text>
            <TextInput
              accessibilityLabel="Sandbox command"
              value={terminalCommand}
              onChangeText={setTerminalCommand}
              placeholder="pwd"
              placeholderTextColor={colors.muted}
              autoCapitalize="none"
              autoCorrect={false}
              style={{ backgroundColor: colors.surfaceRaised, borderRadius: 11, color: colors.text, fontFamily: "monospace", minHeight: 46, paddingHorizontal: 12 }}
            />
            <ActionButton title={busyAction === "terminal" ? "Running…" : "Run command"} icon="terminal-outline" disabled={busyAction !== "" || !terminalCommand.trim()} onPress={() => void runCommand()} />
            {terminalError ? <ErrorState message={terminalError} /> : null}
            {terminalResult?.workspaceId === workspaceId ? (
              <View style={{ backgroundColor: "#111827", borderRadius: 10, gap: 5, padding: 12 }}>
                <Text style={{ color: terminalResult.exitCode === 0 ? "#6BD4A7" : "#FF8D8D", fontFamily: "monospace", fontSize: 11 }}>exit code {terminalResult.exitCode}</Text>
                {terminalResult.stdout ? <Text selectable style={{ color: "#E8EDF7", fontFamily: "monospace", fontSize: 11, lineHeight: 17 }}>{terminalResult.stdout}</Text> : null}
                {terminalResult.stderr ? <Text selectable style={{ color: "#FFB4B4", fontFamily: "monospace", fontSize: 11, lineHeight: 17 }}>{terminalResult.stderr}</Text> : null}
              </View>
            ) : null}
            <Text style={{ color: colors.text, fontSize: 14, fontWeight: "700", paddingTop: 4 }}>Preview</Text>
            <TextInput
              accessibilityLabel="Preview start command"
              value={previewCommand}
              onChangeText={setPreviewCommand}
              autoCapitalize="none"
              autoCorrect={false}
              style={{ backgroundColor: colors.surfaceRaised, borderRadius: 11, color: colors.text, fontFamily: "monospace", minHeight: 46, paddingHorizontal: 12 }}
            />
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}>
              {([3000, 4173, 5173, 8000] as const).map((port) => (
                <Pressable key={port} accessibilityRole="radio" accessibilityState={{ checked: previewPort === port }} onPress={() => setPreviewPort(port)} style={{ borderColor: previewPort === port ? colors.primary : colors.border, borderRadius: 16, borderWidth: 1, paddingHorizontal: 11, paddingVertical: 7 }}>
                  <Text style={{ color: previewPort === port ? colors.primary : colors.muted, fontSize: 12 }}>{port}</Text>
                </Pressable>
              ))}
            </View>
            <ActionButton title={busyAction === "preview" ? "Starting preview…" : "Start and open preview"} icon="open-outline" secondary disabled={busyAction !== "" || !previewCommand.trim()} onPress={() => void runPreview()} />
            {previewError ? <ErrorState message={previewError} /> : null}
            {fileError && !selectedFile ? <ErrorState message={fileError} /> : null}
          </Surface>
        </>
      ) : null}
      <Modal visible={dialog !== null} transparent animationType="fade" onRequestClose={() => setDialog(null)}>
        <View style={{ alignItems: "center", backgroundColor: "#0008", flex: 1, justifyContent: "center", padding: 22 }}>
          <Surface style={{ width: "100%" }}>
            <Text style={{ color: colors.text, fontSize: 17, fontWeight: "700" }}>{dialog === "rename" ? "Rename file" : "Create file"}</Text>
            <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 18 }}>Use a project-relative path, for example src/screens/Home.tsx.</Text>
            <TextInput
              accessibilityLabel="Project-relative file path"
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
              value={dialogValue}
              onChangeText={setDialogValue}
              placeholder="src/index.ts"
              placeholderTextColor={colors.muted}
              style={{ borderColor: colors.border, borderRadius: 12, borderWidth: 1, color: colors.text, minHeight: 48, paddingHorizontal: 12 }}
            />
            {fileError ? <ErrorState message={fileError} /> : null}
            <ActionButton
              title={busyAction ? "Working…" : dialog === "rename" ? "Rename file" : "Create file"}
              disabled={Boolean(busyAction) || !dialogValue.trim()}
              onPress={() => void (dialog === "rename" ? renameFile() : createFile())}
            />
            <ActionButton title="Cancel" secondary disabled={Boolean(busyAction)} onPress={() => setDialog(null)} />
          </Surface>
        </View>
      </Modal>
      {busyAction ? <ActivityIndicator color={colors.primary} /> : null}
    </Page>
  );
}
