const TAG_FOLDER_PREFIX = "tag:";

export function tagFolderPath(tagId: number): string {
  if (!Number.isSafeInteger(tagId) || tagId <= 0) {
    throw new RangeError("Tag IDs must be positive safe integers.");
  }
  return `${TAG_FOLDER_PREFIX}${tagId}`;
}

export function filterEmailsByTag<T extends { tags?: Array<{ id: number }> }>(emails: T[], tagId: number | null): T[] {
  return tagId === null ? emails : emails.filter((email) => (email.tags || []).some((tag) => tag.id === tagId));
}

export function parseTagFolderPath(path: string): number | null {
  if (!path.startsWith(TAG_FOLDER_PREFIX)) return null;
  const rawId = path.slice(TAG_FOLDER_PREFIX.length);
  if (!/^[1-9]\d*$/.test(rawId)) return null;
  const tagId = Number(rawId);
  return Number.isSafeInteger(tagId) ? tagId : null;
}
