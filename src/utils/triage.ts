export interface DatedEmail {
  id: string;
  date: string;
}

export function getRecentEmailIds<T extends DatedEmail>(emails: readonly T[], count: number): string[] {
  const limit = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  return [...emails]
    .sort((left, right) => {
      const leftTime = Date.parse(left.date);
      const rightTime = Date.parse(right.date);
      const safeLeftTime = Number.isNaN(leftTime) ? Number.NEGATIVE_INFINITY : leftTime;
      const safeRightTime = Number.isNaN(rightTime) ? Number.NEGATIVE_INFINITY : rightTime;
      if (safeLeftTime === safeRightTime) return 0;
      return safeRightTime > safeLeftTime ? 1 : -1;
    })
    .slice(0, limit)
    .map((email) => email.id);
}

export interface SequentialBatchResult<TItem, TResult> {
  results: Array<{ item: TItem; result: TResult }>;
  failures: Array<{ item: TItem; error: string }>;
  attempted: number;
  canceled: boolean;
}

export async function analyzeSequentially<TItem, TResult>(
  items: readonly TItem[],
  analyze: (item: TItem) => Promise<TResult>,
  options: {
    shouldCancel?: () => boolean;
    onProgress?: (done: number) => void;
    successLimit?: number;
  } = {},
): Promise<SequentialBatchResult<TItem, TResult>> {
  const results: SequentialBatchResult<TItem, TResult>["results"] = [];
  const failures: SequentialBatchResult<TItem, TResult>["failures"] = [];
  let done = 0;
  let canceled = false;
  const successLimit = options.successLimit === undefined
    ? Number.POSITIVE_INFINITY
    : Math.max(0, Math.floor(options.successLimit));
  if (successLimit === 0) return { results, failures, attempted: 0, canceled: false };

  for (const item of items) {
    if (options.shouldCancel?.()) {
      canceled = true;
      break;
    }

    try {
      results.push({ item, result: await analyze(item) });
    } catch (error) {
      failures.push({ item, error: String(error) });
    } finally {
      done += 1;
      options.onProgress?.(done);
    }

    if (results.length >= successLimit) break;
    if (options.shouldCancel?.()) {
      canceled = true;
      break;
    }
  }

  return { results, failures, attempted: done, canceled };
}
