import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useTheme } from "../theme/ThemeProvider";

const keywords = new Set([
  "async", "await", "break", "case", "catch", "class", "const", "continue", "default", "else", "export",
  "extends", "false", "for", "from", "function", "if", "import", "interface", "let", "new", "null", "return",
  "static", "throw", "true", "try", "type", "undefined", "var", "while", "yield",
]);
const tokenPattern = /(\/\/.*|#.*|\/\*.*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:[A-Za-z_$][\w$]*)\b|\b\d+(?:\.\d+)?\b)/g;

function colorForToken(token: string, muted: string) {
  if (token.startsWith("//") || token.startsWith("#") || token.startsWith("/*")) return muted;
  if (/^["'`]/.test(token)) return "#6BCB9A";
  if (/^\d/.test(token)) return "#D7A7FF";
  if (keywords.has(token)) return "#82A5FF";
  return "#F0C674";
}

function HighlightedLine({ line, muted }: { line: string; muted: string }) {
  const pieces: { text: string; color: string }[] = [];
  let cursor = 0;
  for (const match of line.matchAll(tokenPattern)) {
    const index = match.index ?? 0;
    if (index > cursor) pieces.push({ text: line.slice(cursor, index), color: "#E8EDF7" });
    const token = match[0];
    pieces.push({ text: token, color: colorForToken(token, muted) });
    cursor = index + token.length;
  }
  if (cursor < line.length) pieces.push({ text: line.slice(cursor), color: "#E8EDF7" });
  return (
    <Text>
      {pieces.map((piece, index) => <Text key={`${index}-${piece.text}`} style={{ color: piece.color }}>{piece.text}</Text>)}
      {line.length === 0 ? " " : null}
    </Text>
  );
}

export function CodeBlock({ code, language = "text" }: { code: string; language?: string }) {
  const { colors } = useTheme();
  const [copied, setCopied] = useState(false);
  const lines = code.split(/\r\n|\r|\n/);

  async function copy() {
    await Clipboard.setStringAsync(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <View style={{ overflow: "hidden", borderWidth: 1, borderColor: colors.border, borderRadius: 12, backgroundColor: "#111827" }}>
      <View style={{ alignItems: "center", backgroundColor: "#1C2637", flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 12, paddingVertical: 8 }}>
        <Text style={{ color: "#AEBBD0", fontSize: 11, fontWeight: "700", textTransform: "uppercase" }}>{language}</Text>
        <Pressable accessibilityRole="button" onPress={() => void copy()} hitSlop={8}>
          <Text style={{ color: "#B8C7E0", fontSize: 12, fontWeight: "600" }}>{copied ? "Copied" : "Copy"}</Text>
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={{ padding: 12, gap: 3 }}>
          {lines.map((line, index) => (
            <View key={index} style={{ flexDirection: "row", gap: 12 }}>
              <Text style={{ color: "#6F7F98", fontSize: 12, lineHeight: 19, textAlign: "right", width: 24 }}>{index + 1}</Text>
              <Text style={{ color: "#E8EDF7", fontFamily: "monospace", fontSize: 12, lineHeight: 19 }}>
                <HighlightedLine line={line} muted="#8491A7" />
              </Text>
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}
