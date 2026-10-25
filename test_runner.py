import os
import shutil
import subprocess
import sys

def main():
    # Step 1: Run specific cargo test
    cargo_env = {**os.environ, "CARGO_TARGET_DIR": "/home/louwi/MyMail/src-tauri/target"}
    cargo_cmd = ["cargo", "test", "--manifest-path", "src-tauri/Cargo.toml", "test_live_gmail_imap_connection", "--", "--nocapture"]
    try:
        subprocess.run(cargo_cmd, env=cargo_env, check=True)
    except Exception as e:
        print(f"Cargo test failed: {e}"); sys.exit(1)

    # Step 2: Ensure node_modules symlink
    created_symlink = False
    local_nm = os.path.join(os.getcwd(), "node_modules")
    global_nm = "/home/louwi/MyMail/node_modules"
    if not os.path.isdir(local_nm) and os.path.isdir(global_nm):
        try:
            os.symlink(global_nm, local_nm)
            created_symlink = True
        except Exception as e:
            print(f"Symlink creation failed: {e}")
            sys.exit(1)

    # Step 3: Run npm build
    try:
        subprocess.run(["npm", "run", "build"], check=True)
    except Exception as e:
        print(f"npm build failed: {e}")
        sys.exit(1)
    finally:
        # Cleanup
        if created_symlink and os.path.islink(local_nm):
            try:
                os.unlink(local_nm)
            except Exception:
                pass
        # Remove dist directory
        shutil.rmtree(os.path.join(os.getcwd(), "dist"), ignore_errors=True)
        # Remove cargo target directory
        shutil.rmtree(os.path.join(os.getcwd(), "src-tauri", "target"), ignore_errors=True)
        # Remove patch_main.py if exists
        try:
            os.remove("patch_main.py")
        except FileNotFoundError:
            pass

    print("ALL CHECKS PASSED")
    sys.exit(0)

if __name__ == "__main__":
    main()
