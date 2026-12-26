import { Ionicons } from "@expo/vector-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { createCommunityPost, getCommunityFeed, queryKeys, setCommunityLike } from "../../src/api/services";
import { ActionButton, Page, PageHeading, Surface } from "../../src/components/ui";
import { EmptyState, ErrorState, LoadingState } from "../../src/components/data-ui";
import { useTheme } from "../../src/theme/ThemeProvider";

export default function CommunityScreen() {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const feed = useQuery({ queryKey: queryKeys.community, queryFn: getCommunityFeed });
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function publish() {
    if (!draft.trim()) return;
    setBusy(true);
    setError("");
    try {
      await createCommunityPost(draft.trim());
      setDraft("");
      await queryClient.invalidateQueries({ queryKey: queryKeys.community });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not publish the update.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleLike(postId: string, liked: boolean) {
    setError("");
    try {
      await setCommunityLike(postId, !liked);
      await queryClient.invalidateQueries({ queryKey: queryKeys.community });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update the like.");
    }
  }

  return (
    <Page>
      <PageHeading eyebrow="CODEMIND COMMUNITY" title="Developer network" detail="Share progress, project updates and technical questions." />
      {error ? <ErrorState message={error} /> : null}
      <Surface>
        <Text style={{ color: colors.text, fontSize: 14, fontWeight: "700" }}>Publish an update</Text>
        <TextInput
          accessibilityLabel="Community post"
          value={draft}
          onChangeText={setDraft}
          multiline
          maxLength={10000}
          placeholder="What are you building?"
          placeholderTextColor={colors.muted}
          style={{ color: colors.text, minHeight: 90, maxHeight: 180, textAlignVertical: "top", marginVertical: 8 }}
        />
        <ActionButton title={busy ? "Publishing…" : "Publish"} icon="add-outline" onPress={() => void publish()} />
      </Surface>
      {feed.isLoading ? <LoadingState label="Loading developer feed…" /> : null}
      {feed.isError ? <ErrorState message={feed.error.message} /> : null}
      {feed.data?.length === 0 ? <EmptyState title="No community posts yet" detail="Publish the first update for CODEMIND developers." /> : null}
      {feed.data?.map((post) => (
        <Surface key={post.id}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.text, fontSize: 14, fontWeight: "700" }}>{post.author.displayName || post.author.username || "Developer"}</Text>
              <Text style={{ color: colors.muted, fontSize: 11 }}>{new Date(post.createdAt).toLocaleString()} · {post.postType}</Text>
            </View>
          </View>
          {post.title ? <Text style={{ color: colors.text, fontSize: 16, fontWeight: "700" }}>{post.title}</Text> : null}
          <Text style={{ color: colors.text, fontSize: 14, lineHeight: 21 }}>{post.content}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void toggleLike(post.id, post.likedByViewer)}
            style={{ alignItems: "center", alignSelf: "flex-start", flexDirection: "row", gap: 6, paddingVertical: 8 }}
          >
            <Ionicons name="heart" size={17} color={post.likedByViewer ? colors.primary : colors.muted} />
            <Text style={{ color: colors.muted, fontSize: 12 }}>{post._count.likes} likes</Text>
          </Pressable>
          <View style={{ flexDirection: "row", gap: 14 }}>
            <Text style={{ color: colors.muted, fontSize: 12 }}><Ionicons name="chatbubble-outline" size={12} /> {post._count.comments} comments</Text>
            <Text style={{ color: colors.muted, fontSize: 12 }}><Ionicons name="share-outline" size={12} /> {post._count.shares} shares</Text>
          </View>
        </Surface>
      ))}
    </Page>
  );
}
