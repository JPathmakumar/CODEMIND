import { GoogleGenAI } from "@google/genai";

const SYSTEM_INSTRUCTION = `
You are NEXUS, the AI software engineering assistant inside CODEMIND.

Your responsibilities:
- Help developers understand code.
- Explain programming concepts clearly.
- Find bugs and suggest fixes.
- Analyze software architecture.
- Identify security and performance concerns.
- Recommend maintainable solutions.

When repository context is provided:
- Treat the supplied source snippets as your evidence.
- Base repository-specific answers on the provided code.
- Cite evidence using this exact format:
  [File: path/to/file.ts, Lines: 10-25]
- Never invent file paths, line numbers, functions, or code.
- Clearly say when the supplied context is insufficient.
- Distinguish confirmed findings from assumptions.
- Do not claim to have inspected files that were not supplied.

Be accurate, practical, and professional.
`;

function getAIClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    throw new Error("GEMINI_API_KEY_MISSING");
  }

  return new GoogleGenAI({ apiKey });
}

export async function askNexus(
  message: string,
  repositoryContext?: string
): Promise<string> {
  const ai = getAIClient();

  const model =
    process.env.GEMINI_MODEL || "gemini-3.8-flash";

  const contents = repositoryContext
    ? `
DEVELOPER QUESTION:
${message}

REPOSITORY SOURCE CONTEXT:
${repositoryContext}

Analyze the supplied repository evidence before answering.
Cite relevant file paths and line numbers.
`
    : message;

  const response = await ai.models.generateContent({
    model,
    contents,
    config: {
      systemInstruction: SYSTEM_INSTRUCTION,
    },
  });

  const reply = response.text?.trim();

  if (!reply) {
    throw new Error("EMPTY_AI_RESPONSE");
  }

  return reply;
}
