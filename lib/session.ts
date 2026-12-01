import type { SessionData } from "./types";
import { STORAGE_KEY } from "./constants";

// Persistensi sesi ke localStorage.

export function loadSession(): Partial<SessionData> | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as Partial<SessionData>;
  } catch {
    return null;
  }
}

export function saveSession(data: SessionData): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Quota exceeded — silently fail
  }
}

export function clearSession(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // silently fail
  }
}

/**
 * Validasi dasar bahwa objek yang diimport memiliki field yang diharapkan.
 */
export function isValidSessionData(data: unknown): data is SessionData {
  if (!data || typeof data !== "object") return false;
  const d = data as Record<string, unknown>;
  return (
    Array.isArray(d.players) &&
    d.players.length > 0 &&
    typeof d.courtCount === "number" &&
    typeof d.projectedMatchCount === "number"
  );
}
