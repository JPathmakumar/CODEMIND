import { Ionicons } from "@expo/vector-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { createClientMessageId, createConversation, getConversation, getConversations, getRepositories, queryKeys, sendConversationMessage } from "../../src/api/services";
import { ActionButton, Page, PageHeading, Surface } from "../../src/components/ui";
import { CodeBlock } from "../../src/components/CodeBlock";
import { EmptyState, ErrorState, LoadingState } from "../../src/components/data-ui";
import { useWorkspaceSelection } from "../../src/state/workspace-store";
import { useTheme } from "../../src/theme/ThemeProvider";

function MessageContent({ content }: { content: string }) {
  const { colors } = useTheme();
  const chunks = content.split(/```([^`\n]*)\n([\s\S]*?)```/g);
  const output = [];
  for (let index = 0; index < chunks.length; index += 3) {
    if (chunks[index]) output.push(
      <Text key={`text-${index}`} style={{ color: colors.text, fontSize: 14, lineHeight: 21 }}>{chunks[index]}</Text>,
    );
    if (chunks[index + 2] !== undefined) output.push(
      <CodeBlock key={`code-${index}`} language={chunks[index + 1]?.trim() || "code"} code={chunks[index + 2].replace(/\n$/, "")} />,
    );
  }
  return <View style={{ gap: 8 }}>{output}</View>;
}

export default function NexusScreen() {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const conversations = useQuery({ queryKey: queryKeys.conversations, queryFn: getConversations });
  const repositories = useQuery({ queryKey: queryKeys.repositories, queryFn: getRepositories });
  const activeConversationId = useWorkspaceSelection((state) => state.conversationId);
  const selectConversation = useWorkspaceSelection((state) => state.selectConversation);
  const activeId = activeConversationId;
  const [contextRepositoryId, setContextRepositoryId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [pendingSubmission, setPendingSubmission] = useState<{ id: string; content: string } | null>(null);
  const [sendError, setSendError] = useState("");
  const conversation = useQuery({
    queryKey: queryKeys.conversation(activeId ?? ""),
    queryFn: () => getConversation(activeId!),
    enabled: Boolean(activeId),
  });
  const history = conversations.data ?? [];
  const current = conversation.data?.conversation;
  const repositoryId = activeId ? current?.repository?.id ?? null : contextRepositoryId;

  async function startConversation() {
    try {
      const id = await createConversation(repositoryId);
      selectConversation(id);
      setDraft("");
      setPendingSubmission(null);
      setSendError("");
      await queryClient.invalidateQueries({ queryKey: queryKeys.conversations });
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "Unable to start a conversation.");
    }
  }

  async function send() {
    const content = pendingSubmission?.content ?? draft.trim();
    if (!content || !activeId) return;
    const submission = pendingSubmission ?? { id: createClientMessageId(), content };
    if (!pendingSubmission) setPendingSubmission(submission);
    setSendError("");
    try {
      await sendConversationMessage(activeId, submission.content, submission.id);
      setDraft("");
      setPendingSubmission(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.conversation(activeId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.conversations }),
      ]);
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "NEXUS could not send this message.");
    }
  }

  return (
    <Page>
      <PageHeading eyebrow="CODEMIND AI" title="NEXUS AI" detail="Ask coding questions, debug errors, or get help with a connected repository." />
      <ActionButton title="New conversation" icon="add-outline" onPress={() => void startConversation()} />
      {repositories.isError ? <ErrorState message={repositories.error.message} /> : null}
      <Surface>
        <Text style={{ color: colors.text, fontSize: 14, fontWeight: "700" }}>Project context</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: repositoryId === null }}
            onPress={() => { setContextRepositoryId(null); if (activeId) selectConversation(null); }}
            style={{ borderColor: repositoryId === null ? colors.primary : colors.border, borderRadius: 18, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8 }}
          >
            <Text style={{ color: repositoryId === null ? colors.primary : colors.muted, fontSize: 12 }}>No repository</Text>
          </Pressable>
          {repositories.data?.map((repository) => (
            <Pressable
              key={repository.id}
              accessibilityRole="button"
              accessibilityState={{ selected: repositoryId === repository.id }}
              onPress={() => { setContextRepositoryId(repository.id); if (activeId) selectConversation(null); }}
              style={{ borderColor: repositoryId === repository.id ? colors.primary : colors.border, borderRadius: 18, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8 }}
            >
              <Text numberOfLines={1} style={{ maxWidth: 180, color: repositoryId === repository.id ? colors.primary : colors.muted, fontSize: 12 }}>{repository.fullName}</Text>
            </Pressable>
          ))}
          {repositories.data?.length === 0 ? <Text style={{ color: colors.muted, fontSize: 12 }}>Import a GitHub repository to enable project context.</Text> : null}
        </View>
        <Text style={{ color: colors.muted, fontSize: 11, lineHeight: 16 }}>Repository context is fetched and authorized by CODEMIND&apos;s API. Conversations are not streamed by the current API.</Text>
      </Surface>
      {conversations.isLoading ? <LoadingState label="Loading conversation history…" /> : null}
      {conversations.isError ? <ErrorState message={conversations.error.message} /> : null}
      {history.length ? (
        <View style={{ gap: 8 }}>
          <Text style={{ color: colors.text, fontSize: 16, fontWeight: "700" }}>History</Text>
          <View style={{ gap: 7 }}>
            {history.slice(0, 8).map((item) => (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityState={{ selected: activeId === item.id }}
                onPress={() => { selectConversation(item.id); setPendingSubmission(null); setSendError(""); }}
                style={{ backgroundColor: activeId === item.id ? colors.primarySurface : colors.surface, borderColor: activeId === item.id ? colors.primary : colors.border, borderRadius: 12, borderWidth: 1, padding: 11 }}
              >
                <Text numberOfLines={1} style={{ color: colors.text, fontSize: 13, fontWeight: "600" }}>{item.title}</Text>
                <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 11 }}>{item.latestMessage?.content ?? item.repository?.fullName ?? "New chat"}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : <EmptyState title="No conversations yet" detail="Start a conversation and ask NEXUS your first coding question." />}
      {!activeId ? (
        <Surface><Text style={{ color: colors.muted, fontSize: 13 }}>Choose a conversation or create a new one to get started.</Text></Surface>
      ) : null}
      {activeId && conversation.isLoading ? <LoadingState label="Loading conversation…" /> : null}
      {conversation.isError ? <ErrorState message={conversation.error.message} /> : null}
      {current?.messages.map((item) => (
        <Surface key={item.id} style={{ borderColor: item.role === "ASSISTANT" ? colors.border : colors.primary, padding: 14 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
            <Ionicons name={item.role === "ASSISTANT" ? "sparkles-outline" : "person-outline"} size={15} color={item.role === "ASSISTANT" ? colors.primary : colors.muted} />
            <Text style={{ color: item.role === "ASSISTANT" ? colors.primary : colors.muted, fontSize: 11, fontWeight: "700" }}>
              {item.role === "ASSISTANT" ? "NEXUS" : "YOU"}
            </Text>
          </View>
          <MessageContent content={item.content} />
        </Surface>
      ))}
      {sendError ? <ErrorState message={sendError} /> : null}
      {pendingSubmission && sendError ? (
        <Pressable accessibilityRole="button" onPress={() => { setPendingSubmission(null); setDraft(""); setSendError(""); }}>
          <Text style={{ color: colors.primary, fontSize: 13, textAlign: "center" }}>Discard this failed message</Text>
        </Pressable>
      ) : null}
      <Surface>
        <TextInput
          accessibilityLabel="Message NEXUS"
          value={pendingSubmission?.content ?? draft}
          onChangeText={setDraft}
          editable={Boolean(activeId) && !conversation.data?.conversation.isProcessing && !pendingSubmission}
          multiline
          placeholder="Ask a coding question…"
          placeholderTextColor={colors.muted}
          style={{ minHeight: 96, maxHeight: 180, color: colors.text, fontSize: 14, lineHeight: 21, textAlignVertical: "top" }}
        />
        {!activeId ? <Text style={{ color: colors.muted, fontSize: 12 }}>Create or open a conversation before sending.</Text> : null}
        <Pressable
          accessibilityRole="button"
          disabled={!activeId || !(draft.trim() || pendingSubmission) || conversation.data?.conversation.isProcessing}
          onPress={() => void send()}
          style={{ minHeight: 46, alignItems: "center", backgroundColor: colors.primary, borderRadius: 12, flexDirection: "row", justifyContent: "center", gap: 8, opacity: !activeId || !(draft.trim() || pendingSubmission) ? 0.5 : 1 }}
        >
          {conversation.data?.conversation.isProcessing ? <ActivityIndicator color={colors.primaryText} /> : <Ionicons name="send-outline" size={16} color={colors.primaryText} />}
          <Text style={{ color: colors.primaryText, fontSize: 14, fontWeight: "700" }}>{pendingSubmission ? "Retry message" : "Send message"}</Text>
        </Pressable>
      </Surface>
    </Page>
  );
}
