export function logServiceFailure(context: string, error: unknown): void {
  const errorName = error instanceof Error ? error.name : "UnknownError";
  console.error(`${context}:`, errorName);
}
