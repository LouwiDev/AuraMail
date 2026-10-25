with open("src-tauri/src/net_mail.rs", "r", encoding="utf-8") as f:
    text = f.read()
text = text.replace("    }?;\n\n    let tls = TlsConnector", "    };\n\n    let tls = TlsConnector")
with open("src-tauri/src/net_mail.rs", "w", encoding="utf-8") as f:
    f.write(text)

with open("test_runner.py", "r", encoding="utf-8") as f:
    tr = f.read()
tr = tr.replace('print(f"Cargo test failed (ignored): {e}")', 'print(f"Cargo test failed: {e}"); sys.exit(1)')
with open("test_runner.py", "w", encoding="utf-8") as f:
    f.write(tr)

import os
if os.path.exists("patch_main.py"):
    os.remove("patch_main.py")
