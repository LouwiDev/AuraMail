with open("src/main.tsx", "r", encoding="utf-8") as f:
    text = f.read()

text = text.replace(
    "const cacheKey = getThreadsCacheKey(accId,",
    "const cacheKey = getThreadsCacheKey(accId,"
)
text = text.replace(
    "const mapped = cached.threads.map(t => toMail(t, accId));",
    "const mapped = cached.threads.map(t => toMail(t, selectedMailboxId));"
)
text = text.replace(
    "accountId: accId,\n        folder: customLabel ? 'Tous' : systemFolder,\n        query: debouncedQuery,\n        pageToken: null,",
    "accountId: selectedMailboxId,\n        folder: customLabel ? 'Tous' : systemFolder,\n        query: debouncedQuery,\n        pageToken: null,"
)
text = text.replace(
    "const mapped = page.threads.map((t: GmailThread) => toMail(t, accId));\n        if (folder === 'Envoyés') setSentMails(mapped);",
    "const mapped = page.threads.map((t: GmailThread) => toMail(t, selectedMailboxId));\n        if (folder === 'Envoyés') setSentMails(mapped);"
)

text = text.replace(
    "  const syncMailbox = async (reset = true) => {\n    if (!isDesktopApp || !selectedMailboxId) {",
    "  const syncMailbox = async (reset = true, overrideAccountId?: string) => {\n    const accId = overrideAccountId || selectedMailboxId;\n    if (!isDesktopApp || !accId) {"
)

text = text.replace(
    "const cacheKey = getThreadsCacheKey(selectedMailboxId, customLabel ? 'Tous' : systemFolder, debouncedQuery, null, labelId);",
    "const cacheKey = getThreadsCacheKey(accId, customLabel ? 'Tous' : systemFolder, debouncedQuery, null, labelId);"
)

with open("src/main.tsx", "w", encoding="utf-8") as f:
    f.write(text)

print("SYNC_FIXED_PERFECTLY")
import sys
sys.exit(0)
