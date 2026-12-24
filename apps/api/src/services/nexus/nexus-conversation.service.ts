import { prisma } from "../../lib/prisma.js";
import type { NexusHistoryMessage } from "../ai/ai-provider.service.js";

export async function loadNexusHistory(conversationId: string, limit: number): Promise<NexusHistoryMessage[]> {
  const previous = await prisma.message.findMany({
    where: { conversationId, OR: [{ role: "ASSISTANT" }, { response: { isNot: null } }] },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit,
  });
  return previous.reverse().map((turn) => ({
    role: turn.role === "USER" ? "user" : "assistant",
    content: turn.content,
  }));
}
