import { strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { filterEmailsByTag, parseTagFolderPath, tagFolderPath } from "./tagFolders.ts";

const mail = (id: string, tagIds: number[]) => ({ id, tags: tagIds.map((tagId) => ({ id: tagId, name: `tag-${tagId}` })) });

test("tag folder paths round-trip positive integer tag IDs", () => {
  strictEqual(tagFolderPath(7), "tag:7");
  strictEqual(parseTagFolderPath("tag:7"), 7);
});

test("tag folder paths reject malformed, unsafe, and non-positive IDs", () => {
  for (const path of ["inbox", "tag:", "tag:0", "tag:-1", "tag:1x", `tag:${Number.MAX_SAFE_INTEGER + 1}`]) {
    strictEqual(parseTagFolderPath(path), null);
  }
});

test("tag views include only emails assigned to the requested tag", () => {
  const emails = [mail("first", [1, 2]), mail("second", [2]), mail("third", [])];
  strictEqual(filterEmailsByTag(emails, 2).map(({ id }) => id).join(","), "first,second");
  strictEqual(filterEmailsByTag(emails, null), emails);
});
