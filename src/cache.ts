export interface CachedPage<T> {
  data: T;
  timestamp: number;
}

const THREADS_TTL_MS = 60_000; // 60 secondes de cache en mémoire

export const threadsCache = new Map<string, CachedPage<any>>();
export const inFlightThreads = new Map<string, Promise<any>>();
export const inFlightDrafts = new Map<string, Promise<any>>();
export const inFlightLabels = new Map<string, Promise<any>>();

export function getThreadsCacheKey(
  accountId: string,
  folder: string,
  query: string,
  pageToken: string | null,
  labelId: string | null
): string {
  return `${accountId}::${folder}::${query.trim().toLowerCase()}::${pageToken ?? ''}::${labelId ?? ''}`;
}

export function getCachedThreads<T>(key: string): T | null {
  const entry = threadsCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > THREADS_TTL_MS) {
    threadsCache.delete(key);
    return null;
  }
  return entry.data as T;
}

export function setCachedThreads<T>(key: string, data: T): void {
  threadsCache.set(key, { data, timestamp: Date.now() });
}

export function invalidateThreadsCache(accountId?: string): void {
  if (!accountId) {
    threadsCache.clear();
    return;
  }
  for (const key of threadsCache.keys()) {
    if (key.startsWith(`${accountId}::`)) {
      threadsCache.delete(key);
    }
  }
}