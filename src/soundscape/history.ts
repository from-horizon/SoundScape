export function readHistory(value: string | null): string[] {
  try {
    const stored: unknown = JSON.parse(value || "[]");
    if (Array.isArray(stored)) return [...new Set(stored.filter((id): id is string => typeof id === "string" && !!id))].slice(0, 50);
  } catch {}
  return [];
}
export function rememberTrack(ids: readonly string[], id: string): string[] {
  return id ? [id, ...ids.filter((item) => item !== id)].slice(0, 50) : [...ids];
}
