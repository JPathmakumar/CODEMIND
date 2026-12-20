import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type PropsWithChildren } from "react";
import { useColorScheme } from "react-native";

export type ThemeMode = "system" | "light" | "dark";
export type ColorScheme = "light" | "dark";

export interface ThemeColors {
  background: string;
  surface: string;
  surfaceRaised: string;
  text: string;
  muted: string;
  border: string;
  primary: string;
  primaryText: string;
  primarySurface: string;
  success: string;
  danger: string;
}

const STORAGE_KEY = "codemind.mobile.theme";

const palettes: Record<ColorScheme, ThemeColors> = {
  light: {
    background: "#F7F9FC",
    surface: "#FFFFFF",
    surfaceRaised: "#F0F4FA",
    text: "#101828",
    muted: "#667085",
    border: "#E3E8F0",
    primary: "#315CF5",
    primaryText: "#FFFFFF",
    primarySurface: "#EAF0FF",
    success: "#16855B",
    danger: "#C43232",
  },
  dark: {
    background: "#0B1020",
    surface: "#121A2C",
    surfaceRaised: "#1A2438",
    text: "#F5F7FB",
    muted: "#9AA7BC",
    border: "#263149",
    primary: "#7D9BFF",
    primaryText: "#08102B",
    primarySurface: "#202F59",
    success: "#6BD4A7",
    danger: "#FF8D8D",
  },
};

interface ThemeContextValue {
  mode: ThemeMode;
  scheme: ColorScheme;
  colors: ThemeColors;
  storageError: string | null;
  setMode: (mode: ThemeMode) => Promise<void>;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function isThemeMode(value: string | null): value is ThemeMode {
  return value === "system" || value === "light" || value === "dark";
}

export function ThemeProvider({ children }: PropsWithChildren) {
  const systemScheme = useColorScheme();
  const [mode, setModeState] = useState<ThemeMode>("system");
  const [storageError, setStorageError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(STORAGE_KEY).then((value) => {
      if (active && isThemeMode(value)) setModeState(value);
    }).catch((error: unknown) => {
      if (active) setStorageError(error instanceof Error ? error.message : "Could not load the saved appearance preference.");
    });
    return () => { active = false; };
  }, []);

  const setMode = useCallback(async (next: ThemeMode) => {
    try {
      await AsyncStorage.setItem(STORAGE_KEY, next);
      setModeState(next);
      setStorageError(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not save the appearance preference.";
      setStorageError(message);
      throw new Error(message);
    }
  }, []);

  const scheme: ColorScheme = mode === "system" ? systemScheme ?? "light" : mode;
  const value = useMemo<ThemeContextValue>(() => ({
    mode,
    scheme,
    colors: palettes[scheme],
    storageError,
    setMode,
  }), [mode, scheme, storageError, setMode]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const value = useContext(ThemeContext);
  if (!value) throw new Error("useTheme must be used inside ThemeProvider.");
  return value;
}
