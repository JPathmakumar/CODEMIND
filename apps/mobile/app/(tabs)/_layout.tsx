import { Ionicons } from "@expo/vector-icons";
import { Tabs, router } from "expo-router";
import { useEffect } from "react";
import { useAuth } from "../../src/auth/AuthProvider";
import { useTheme } from "../../src/theme/ThemeProvider";

type TabIcon = React.ComponentProps<typeof Ionicons>["name"];

const tabIcons: Record<string, TabIcon> = {
  index: "home-outline",
  nexus: "sparkles-outline",
  projects: "folder-open-outline",
  github: "logo-github",
  ide: "code-slash-outline",
  community: "people-outline",
  settings: "settings-outline",
};

export default function TabLayout() {
  const { user, initializing } = useAuth();
  const { colors } = useTheme();

  useEffect(() => {
    if (!initializing && !user) router.replace("/login");
  }, [initializing, user]);

  if (initializing || !user) return null;

  return (
    <Tabs
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          height: 63,
          paddingTop: 6,
        },
        tabBarLabelStyle: { fontSize: 9, fontWeight: "600", marginBottom: 3 },
        tabBarIcon: ({ focused, size }) => (
          <Ionicons
            name={tabIcons[route.name]}
            size={size}
            color={focused ? colors.primary : colors.muted}
          />
        ),
      })}
    >
      <Tabs.Screen name="index" options={{ title: "Home" }} />
      <Tabs.Screen name="nexus" options={{ title: "NEXUS AI" }} />
      <Tabs.Screen name="projects" options={{ title: "Projects" }} />
      <Tabs.Screen name="github" options={{ title: "GitHub" }} />
      <Tabs.Screen name="community" options={{ title: "Community" }} />
      <Tabs.Screen name="ide" options={{ title: "IDE" }} />
      <Tabs.Screen name="settings" options={{ title: "Settings" }} />
    </Tabs>
  );
}
