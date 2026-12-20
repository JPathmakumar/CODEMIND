import { Ionicons } from "@expo/vector-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as WebBrowser from "expo-web-browser";
import { useMemo, useState } from "react";
import { Alert, Pressable, Text, TextInput, View } from "react-native";
import {
  disconnectGitHub,
  downloadRepository,
  getAccountSettings,
  getGitHubRepositories,
  getRepositoryBranches,
  getRepositoryCommits,
  getRepositoryFile,
  getRepositories,
  listAllRepositoryEntries,
  queryKeys,
  startGitHubLink,
  testGitHubConnection,
  importRepository,
  type WorkspaceTreeEntry,
} from "../../src/api/services";
import { ActionButton, Notice, Page, PageHeading, Surface } from "../../src/components/ui";
import { CodeBlock } from "../../src/components/CodeBlock";
import { EmptyState, ErrorState, LoadingState } from "../../src/components/data-ui";
import { useTheme } from "../../src/theme/ThemeProvider";

WebBrowser.maybeCompleteAuthSession();

const GITHUB_REDIRECT_URI = "codemind:///github/connected";

export default function GitHubScreen() {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const account = useQuery({ queryKey: queryKeys.account, queryFn: getAccountSettings });
  const connected = Boolean(account.data?.connections.github);
  const saved = useQuery({ queryKey: queryKeys.repositories, queryFn: getRepositories });
  const available = useQuery({ queryKey: queryKeys.github, queryFn: getGitHubRepositories, enabled: connected });
  const [selectedRepositoryId, setSelectedRepositoryId] = useState<string | null>(null);
  const [selectedBranch, setSelectedBranch] = useState("");
  const [filePath, setFilePath] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [treeExpanded, setTreeExpanded] = useState<Set<string>>(() => new Set([""]));
  const [error, setError] = useState("");

  const selectedRepository = saved.data?.find((repository) => repository.id === selectedRepositoryId);
  const branches = useQuery({
    queryKey: queryKeys.repositoryBranches(selectedRepositoryId ?? ""),
    queryFn: () => getRepositoryBranches(selectedRepositoryId!),
    enabled: Boolean(selectedRepositoryId),
  });
  const branchName = selectedBranch || selectedRepository?.defaultBranch || "";
  const commits = useQuery({
    queryKey: queryKeys.repositoryCommits(selectedRepositoryId ?? "", branchName),
    queryFn: () => getRepositoryCommits(selectedRepositoryId!, branchName),
    enabled: Boolean(selectedRepositoryId && branchName),
  });
  const files = useQuery({
    queryKey: queryKeys.repositoryTree(selectedRepositoryId ?? ""),
    queryFn: () => listAllRepositoryEntries(selectedRepositoryId!),
    enabled: Boolean(selectedRepositoryId),
  });
  const file = useQuery({
    queryKey: queryKeys.repositoryFile(selectedRepositoryId ?? "", filePath ?? ""),
    queryFn: () => getRepositoryFile(selectedRepositoryId!, filePath!),
    enabled: Boolean(selectedRepositoryId && filePath),
  });
  const visibleRepos = useMemo(() => (available.data ?? []).filter((repository) =>
    repository.fullName.toLowerCase().includes(filter.trim().toLowerCase())), [available.data, filter]);
  const visibleFiles = useMemo(() => (files.data ?? []).filter((entry) => {
    const parents = entry.path.split("/").slice(0, -1);
    for (let index = 0; index < parents.length; index += 1) {
      if (!treeExpanded.has(parents.slice(0, index + 1).join("/"))) return false;
    }
    return true;
  }), [files.data, treeExpanded]);

  async function connect() {
    setError("");
    try {
      const { authorizationUrl, redirectTo } = await startGitHubLink();
      if (redirectTo !== GITHUB_REDIRECT_URI) throw new Error("The mobile GitHub redirect does not match this app configuration.");
      const result = await WebBrowser.openAuthSessionAsync(authorizationUrl, redirectTo);
      if (result.type === "success") {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: queryKeys.account }),
          queryClient.invalidateQueries({ queryKey: queryKeys.github }),
          queryClient.invalidateQueries({ queryKey: queryKeys.repositories }),
        ]);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to connect GitHub.");
    }
  }

  function confirmDisconnect() {
    Alert.alert("Disconnect GitHub?", "CODEMIND will revoke its stored GitHub authorization. Imported repository records remain in your account.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Disconnect",
        style: "destructive",
        onPress: () => void disconnectGitHub().then(async () => {
          await queryClient.invalidateQueries({ queryKey: queryKeys.account });
          await queryClient.invalidateQueries({ queryKey: queryKeys.github });
        }).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Unable to disconnect GitHub.")),
      },
    ]);
  }

  async function validateConnection() {
    setError("");
    try {
      const result = await testGitHubConnection();
      Alert.alert("GitHub connection verified", `Connected as ${result.username}.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "GitHub connection could not be verified.");
    }
  }

  async function importAndSync(url: string) {
    setError("");
    try {
      const result = await importRepository(url);
      const id = result.repository.codemindId;
      await downloadRepository(id);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.repositories }),
        queryClient.invalidateQueries({ queryKey: queryKeys.github }),
      ]);
      setSelectedRepositoryId(id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to import this repository.");
    }
  }

  async function syncRepository() {
    if (!selectedRepositoryId) return;
    setError("");
    try {
      await downloadRepository(selectedRepositoryId);
      await queryClient.invalidateQueries({ queryKey: queryKeys.repositoryTree(selectedRepositoryId) });
      setFilePath(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to synchronize this repository.");
    }
  }

  function chooseRepository(id: string) {
    setSelectedRepositoryId(id);
    setFilePath(null);
    setTreeExpanded(new Set([""]));
    setSelectedBranch("");
  }

  function toggleDirectory(path: string) {
    setTreeExpanded((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  return (
    <Page>
      <PageHeading eyebrow="CONNECTED ACCOUNTS" title="GitHub" detail="OAuth credentials stay encrypted on CODEMIND&apos;s server. The app receives repository data, never access tokens." />
      {error ? <ErrorState message={error} /> : null}
      {account.isLoading ? <LoadingState label="Checking account connection…" /> : null}
      {account.isError ? <ErrorState message={account.error.message} /> : null}
      <Surface>
        <View style={{ alignItems: "center", flexDirection: "row", gap: 10 }}>
          <Ionicons name="logo-github" size={22} color={colors.text} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.text, fontSize: 15, fontWeight: "700" }}>GitHub account</Text>
            <Text style={{ color: colors.muted, fontSize: 12 }}>{account.data?.connections.github?.username ?? "Not connected"}</Text>
          </View>
          {connected ? <Ionicons name="checkmark-circle" size={20} color={colors.success} /> : null}
        </View>
        <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 18 }}>
          Connecting uses the existing CODEMIND GitHub OAuth app. Repository access follows GitHub&apos;s authorization scope; private repository file operations require an active connection.
        </Text>
        {connected ? (
          <>
            <ActionButton title="Test connection" icon="checkmark-done-outline" secondary onPress={() => void validateConnection()} />
            <ActionButton title="Disconnect GitHub" icon="unlink-outline" secondary onPress={confirmDisconnect} />
          </>
        ) : <ActionButton title="Connect GitHub" icon="logo-github" onPress={() => void connect()} />}
      </Surface>
      {connected ? (
        <View style={{ gap: 10 }}>
          <Text style={{ color: colors.text, fontSize: 17, fontWeight: "700" }}>Your GitHub repositories</Text>
          <TextInput
            accessibilityLabel="Filter GitHub repositories"
            value={filter}
            onChangeText={setFilter}
            placeholder="Search repositories"
            placeholderTextColor={colors.muted}
            autoCapitalize="none"
            style={{ backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 12, borderWidth: 1, color: colors.text, minHeight: 46, paddingHorizontal: 13 }}
          />
          {available.isLoading ? <LoadingState label="Loading all authorized repositories…" /> : null}
          {available.isError ? <ErrorState message={available.error.message} /> : null}
          {visibleRepos.map((repository) => {
            const isImported = saved.data?.some((item) => item.fullName.toLowerCase() === repository.fullName.toLowerCase());
            return (
              <Surface key={repository.id} style={{ gap: 7, padding: 14 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Text numberOfLines={1} style={{ color: colors.text, flex: 1, fontSize: 14, fontWeight: "700" }}>{repository.fullName}</Text>
                  {repository.isPrivate ? <Text style={{ color: colors.muted, fontSize: 10 }}>PRIVATE</Text> : null}
                </View>
                <Text numberOfLines={2} style={{ color: colors.muted, fontSize: 12 }}>{repository.description || `${repository.defaultBranch} · ${repository.language ?? "Repository"}`}</Text>
                <ActionButton
                  title={isImported ? "Open imported repository" : "Import and sync"}
                  icon={isImported ? "folder-open-outline" : "download-outline"}
                  secondary={Boolean(isImported)}
                  onPress={() => {
                    if (isImported) {
                      const match = saved.data?.find((item) => item.fullName.toLowerCase() === repository.fullName.toLowerCase());
                      if (match) chooseRepository(match.id);
                    } else void importAndSync(repository.url);
                  }}
                />
              </Surface>
            );
          })}
          {available.data && visibleRepos.length === 0 ? <EmptyState title="No repositories found" detail="Try another search or check your GitHub account permissions." /> : null}
        </View>
      ) : (
        <Surface><EmptyState title="Connect to browse repositories" detail="Standalone projects continue to work without GitHub." /></Surface>
      )}
      {saved.data?.length ? (
        <View style={{ gap: 10 }}>
          <Text style={{ color: colors.text, fontSize: 17, fontWeight: "700" }}>Imported repositories</Text>
          {saved.data.map((repository) => (
            <Pressable key={repository.id} accessibilityRole="button" onPress={() => chooseRepository(repository.id)}>
              <Surface style={{ borderColor: selectedRepositoryId === repository.id ? colors.primary : colors.border, flexDirection: "row", alignItems: "center", padding: 14 }}>
                <Ionicons name="logo-github" size={18} color={colors.primary} />
                <Text numberOfLines={1} style={{ color: colors.text, flex: 1, fontSize: 13, fontWeight: "700", marginLeft: 9 }}>{repository.fullName}</Text>
                <Text style={{ color: colors.muted, fontSize: 11 }}>{repository.defaultBranch}</Text>
              </Surface>
            </Pressable>
          ))}
        </View>
      ) : null}
      {selectedRepository ? (
        <>
          <Surface>
            <Text style={{ color: colors.text, fontSize: 16, fontWeight: "700" }}>{selectedRepository.fullName}</Text>
            <Text style={{ color: colors.muted, fontSize: 12 }}>Branches, latest commits, and synchronized source files.</Text>
            <ActionButton title="Sync latest GitHub source" icon="sync-outline" secondary onPress={() => void syncRepository()} />
          </Surface>
          {branches.isLoading ? <LoadingState label="Loading branches…" /> : null}
          {branches.isError ? <ErrorState message={branches.error.message} /> : null}
          <Surface>
            <Text style={{ color: colors.text, fontSize: 14, fontWeight: "700" }}>Branches</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}>
              {branches.data?.map((branch) => (
                <Pressable key={branch.name} accessibilityRole="button" accessibilityState={{ selected: branchName === branch.name }} onPress={() => setSelectedBranch(branch.name)} style={{ backgroundColor: branchName === branch.name ? colors.primarySurface : colors.surface, borderColor: branchName === branch.name ? colors.primary : colors.border, borderRadius: 16, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 7 }}>
                  <Text style={{ color: branchName === branch.name ? colors.primary : colors.text, fontSize: 11 }}>{branch.name}</Text>
                </Pressable>
              ))}
            </View>
            {branches.data?.length === 0 ? <EmptyState title="No branches returned" detail="Check the repository connection and GitHub permissions." /> : null}
          </Surface>
          <Surface>
            <Text style={{ color: colors.text, fontSize: 14, fontWeight: "700" }}>Recent commits · {branchName}</Text>
            {commits.isLoading ? <LoadingState label="Loading commits…" /> : null}
            {commits.isError ? <ErrorState message={commits.error.message} /> : null}
            {commits.data?.slice(0, 10).map((commit) => (
              <View key={commit.sha} style={{ borderTopColor: colors.border, borderTopWidth: 1, gap: 4, paddingTop: 9 }}>
                <Text style={{ color: colors.text, fontSize: 12, fontWeight: "600" }}>{commit.message}</Text>
                <Text style={{ color: colors.muted, fontSize: 10 }}>{commit.author ?? "Unknown author"} · {commit.sha.slice(0, 7)}{commit.date ? ` · ${new Date(commit.date).toLocaleDateString()}` : ""}</Text>
              </View>
            ))}
          </Surface>
          <Surface>
            <Text style={{ color: colors.text, fontSize: 14, fontWeight: "700" }}>Repository files</Text>
            {files.isLoading ? <LoadingState label="Loading every file and nested directory…" /> : null}
            {files.isError ? <ErrorState message={files.error.message} /> : null}
            {visibleFiles.map((entry: WorkspaceTreeEntry) => {
              const isDirectory = entry.type === "directory";
              const depth = entry.path.split("/").length - 1;
              return (
                <Pressable key={entry.path} accessibilityRole="button" accessibilityState={isDirectory ? { expanded: treeExpanded.has(entry.path) } : { selected: filePath === entry.path }} onPress={() => {
                  if (isDirectory) toggleDirectory(entry.path);
                  else if (entry.type === "file") setFilePath(entry.path);
                }} style={{ alignItems: "center", backgroundColor: filePath === entry.path ? colors.primarySurface : "transparent", borderRadius: 8, flexDirection: "row", gap: 7, minHeight: 35, paddingLeft: 6 + depth * 12 }}>
                  <Ionicons name={isDirectory ? treeExpanded.has(entry.path) ? "chevron-down" : "chevron-forward" : "document-text-outline"} size={14} color={isDirectory ? colors.primary : colors.muted} />
                  <Text numberOfLines={1} style={{ color: colors.text, flex: 1, fontSize: 11 }}>{entry.name}</Text>
                </Pressable>
              );
            })}
            {files.isError && files.error.message.includes("not synchronized") ? <ActionButton title="Download repository source" onPress={() => void syncRepository()} /> : null}
            {files.data?.length === 0 ? <EmptyState title="No synchronized files" detail="Download the repository source to browse it here." /> : null}
            {file.isLoading ? <LoadingState label="Opening file…" /> : null}
            {file.isError ? <ErrorState message={file.error.message} /> : null}
            {file.data ? <CodeBlock code={file.data.content} language={file.data.metadata.language} /> : null}
          </Surface>
        </>
      ) : null}
      {available.isLoading && !connected ? <Notice>GitHub status is loading.</Notice> : null}
    </Page>
  );
}
