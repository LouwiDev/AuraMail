#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Err(e) = auramail_lib::cli_handler::run_cli(args).await {
        eprintln!("Erreur CLI: {}", e);
        std::process::exit(1);
    }
}
