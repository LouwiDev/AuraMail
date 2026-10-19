import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { analyzeSequentially, getRecentEmailIds } from "./triage.ts";

test("getRecentEmailIds returns the newest emails in descending date order", () => {
  const emails = [
    { id: "old", date: "2026-10-15T09:00:00Z" },
    { id: "newest", date: "2026-10-18T09:00:00Z" },
    { id: "middle", date: "2026-10-17T09:00:00Z" },
  ];

  deepStrictEqual(getRecentEmailIds(emails, 2), ["newest", "middle"]);
  deepStrictEqual(getRecentEmailIds(emails, 10), ["newest", "middle", "old"]);
  deepStrictEqual(getRecentEmailIds(emails, 0), []);
});

test("analyzeSequentially continues with later emails after a failure", async () => {
  const attempted: number[] = [];
  const batch = await analyzeSequentially([1, 2, 3], async (email) => {
    attempted.push(email);
    if (email === 2) throw new Error("synthetic provider failure");
    return `proposal-${email}`;
  });

  deepStrictEqual(attempted, [1, 2, 3]);
  deepStrictEqual(batch.results.map(({ item, result }) => [item, result]), [
    [1, "proposal-1"],
    [3, "proposal-3"],
  ]);
  deepStrictEqual(batch.failures.map(({ item, error }) => [item, error]), [
    [2, "Error: synthetic provider failure"],
  ]);
  strictEqual(batch.canceled, false);
});

test("analyzeSequentially continues past failures until it reaches the requested successful proposal count", async () => {
  const attempted: number[] = [];
  const batch = await analyzeSequentially([1, 2, 3, 4], async (email) => {
    attempted.push(email);
    if (email === 2) throw new Error("temporary failure");
    return `proposal-${email}`;
  }, { successLimit: 2 });

  deepStrictEqual(attempted, [1, 2, 3]);
  deepStrictEqual(batch.results.map(({ item }) => item), [1, 3]);
  deepStrictEqual(batch.failures.map(({ item }) => item), [2]);
  strictEqual(batch.attempted, 3);
  strictEqual(batch.canceled, false);

  const complete = await analyzeSequentially([1, 2], async (email) => email, { successLimit: 2 });
  strictEqual(complete.canceled, false);
});

test("analyzeSequentially stops only when cancellation is requested", async () => {
  const attempted: number[] = [];
  const batch = await analyzeSequentially(
    [1, 2, 3],
    async (email) => {
      attempted.push(email);
      return email;
    },
    { shouldCancel: () => attempted.length === 1 },
  );

  deepStrictEqual(attempted, [1]);
  strictEqual(batch.canceled, true);
});
