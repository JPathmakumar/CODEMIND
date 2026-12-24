export interface UsageGroup {
  status: string;
  count: number;
  averageResponseTimeMs: number | null;
}

export function summarizeAIUsage(groups: UsageGroup[]) {
  const total = groups.reduce((sum, item) => sum + item.count, 0);
  const successful = groups.filter((item) => item.status === "SUCCESS").reduce((sum, item) => sum + item.count, 0);
  const averageResponseTimeMs = total
    ? Math.round(groups.reduce((sum, item) => sum + (item.averageResponseTimeMs ?? 0) * item.count, 0) / total)
    : null;
  return { total, successful, failed: total - successful, averageResponseTimeMs };
}
