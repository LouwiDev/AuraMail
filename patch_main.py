with open("src/main.tsx", "r", encoding="utf-8") as f:
    s = f.read()

s = s.replace(
    "  const handleEmailChange = (email: string) => {\n    setMailboxDraft(cur => ({ ...cur, email, username: cur.username || email }));",
    "  const handleEmailChange = (email: string) => {\n    setGoogleAuthError('');\n    setMailboxDraft(cur => ({ ...cur, email, username: cur.username || email }));"
)

s = s.replace(
    "      notify(`Boîte ${newBox.email} connectée avec succès !`);\n      setShowAddAccountModal(false);\n      void syncMailbox(true);",
    "      notify(`Boîte ${newBox.email} connectée avec succès !`);\n      setShowAddAccountModal(false);\n      void syncMailbox(true, newBox.id);"
)

s = s.replace(
    "  const syncMailbox = async (reset = true, overrideAccountId?: string) {\n    if (!isDesktopApp || !selectedMailboxId) {",
    "  const syncMailbox = async (reset = true, overrideAccountId?: string) {\n    const accId = overrideAccountId || selectedMailboxId;\n    if (!isDesktopApp || !accId) {"
)

s = s.replace(
    "accountId: selectedMailboxId,",
    "accountId: accId,"
)

s = s.replace(
    "getThreadsCacheKey(selectedMailboxId,",
    "getThreadsCacheKey(accId,"
)

s = s.replace(
    "toMail(t, selectedMailboxId)",
    "toMail(t, accId)"
)

s = s.replace(
    "        handleEmailChange={handleEmailChange}\n        saveCustomMailbox={saveCustomMailbox}",
    "        handleEmailChange={handleEmailChange}\n        setGoogleAuthError={setGoogleAuthError}\n        saveCustomMailbox={saveCustomMailbox}"
)

s = s.replace(
    "              handleEmailChange={handleEmailChange}\n              saveCustomMailbox={saveCustomMailbox}",
    "              handleEmailChange={handleEmailChange}\n              setGoogleAuthError={setGoogleAuthError}\n              saveCustomMailbox={saveCustomMailbox}"
)

with open("src/main.tsx", "w", encoding="utf-8") as f:
    f.write(s)
print("SUCCESS")
