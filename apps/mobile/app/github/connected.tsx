import { router, useLocalSearchParams } from "expo-router";
import { useEffect } from "react";
import { Text } from "react-native";
import { ActionButton, Brand, Notice, Page, PageHeading } from "../../src/components/ui";
import { useTheme } from "../../src/theme/ThemeProvider";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "../../src/api/services";

export default function GitHubConnectedScreen() {
  const params = useLocalSearchParams<{ github?: string; github_error?: string }>();
  const queryClient = useQueryClient();
  const { colors } = useTheme();
  const connected = params.github === "connected";

  useEffect(() => {
    void Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.account }),
      queryClient.invalidateQueries({ queryKey: queryKeys.github }),
    ]);
  }, [queryClient]);

  return (
    <Page>
      <Brand />
      <PageHeading title={connected ? "GitHub connected" : "GitHub connection not completed"} detail="You can return to CODEMIND Mobile and browse authorized repositories." />
      {connected
        ? <Notice tone="success">GitHub is connected to your CODEMIND account. OAuth credentials remain on the server.</Notice>
        : <Notice tone="error">{params.github_error ? `GitHub connection failed: ${params.github_error.replaceAll("_", " ")}.` : "GitHub authorization was cancelled or failed."}</Notice>}
      <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 20 }}>No access token or account credential was placed in this app link.</Text>
      <ActionButton title="Open GitHub" onPress={() => router.replace("/(tabs)/github")} />
    </Page>
  );
}
