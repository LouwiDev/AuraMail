export interface CachedPage<T> {
  data: T;
  timestamp: number;
}

const THREADS_TTL_MS = 60_000; // 60 secondes de cache en mémoire

export const threadsCache = new Map<string, CachedPage<unknown>>();
export const inFlightThreads = new Map<string, Promise<unknown>>();
export const inFlightSyncs = new Map<string, Promise<number>>();
export const inFlightDrafts = new Map<string, Promise<unknown>>();
export const inFlightLabels = new Map<string, Promise<unknown>>();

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

export function patchCachedThread(
  accountId: string,
  threadId: string,
  patch: { unread?: boolean; starred?: boolean; category?: string }
): void {
  const prefix = `${accountId}::`;
  for (const [key, entry] of threadsCache) {
    if (!key.startsWith(prefix)) continue;
    const folder = key.slice(prefix.length).split('::', 1)[0];
    const page = entry.data as {
      threads?: Array<{
        id: string;
        unread?: boolean;
        starred?: boolean;
        labelIds?: string[];
        conversation?: Array<{ unread?: boolean; starred?: boolean; labelIds?: string[] }>;
      }>;
      resultSizeEstimate?: number;
      [key: string]: unknown;
    };
    if (!Array.isArray(page?.threads)) continue;

    let found = false;
    const threads = page.threads.map(thread => {
      if (thread.id !== threadId) return thread;
      found = true;
      const { category, ...flags } = patch;
      const withCategory = (labels?: string[]) =>
        category === undefined
          ? labels
          : [...(labels ?? []).filter(label => !label.startsWith('CATEGORY:')), `CATEGORY:${category}`];
      return {
        ...thread,
        ...flags,
        labelIds: withCategory(thread.labelIds),
        conversation: thread.conversation?.map(message => ({
          ...message,
          ...flags,
          labelIds: withCategory(message.labelIds),
        })),
      };
    });

    if (!found) {
      if ((folder === 'Non lus' && patch.unread === true) || (folder === 'Favoris' && patch.starred === true)) {
        threadsCache.delete(key);
      }
      continue;
    }

    const filtered = threads.filter(thread =>
      !(folder === 'Non lus' && patch.unread === false) &&
      !(folder === 'Favoris' && patch.starred === false && thread.id === threadId)
    );
    entry.data = { ...page, threads: filtered, resultSizeEstimate: filtered.length };
  }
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