#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();

    if args.first().map(String::as_str) == Some("--triage-worker") {
        if let Err(e) = auramail_lib::onnx_triage::run_triage_worker_stdio() {
            eprintln!("Triage worker error: {e}");
            std::process::exit(1);
        }
        return;
    }

    let cli_commands = [
        "stats",
        "categories",
        "rules",
        "classify",
        "inspect",
        "reclassify",
        "deep-triage",
        "triage",
        "clear-tags",
        "untag",
        "list-emails",
        "list",
        "accounts",
        "sync",
        "help",
        "--help",
        "-h",
        "--cli",
    ];

    if let Some(first) = args.first() {
        if cli_commands.contains(&first.as_str()) || first == "--cli" {
            let cli_args = if first == "--cli" {
                args[1..].to_vec()
            } else {
                args
            };

            let rt = tokio::runtime::Runtime::new().expect("Failed to start tokio runtime for CLI");
            if let Err(e) = rt.block_on(auramail_lib::cli_handler::run_cli(cli_args)) {
                eprintln!("Error: {e}");
                std::process::exit(1);
            }
            return;
        }
    }

    auramail_lib::run();
}
