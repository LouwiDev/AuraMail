use serde::{Deserialize, Serialize};

/// Result of a structural PGP inspection. AuraMail does not perform any
/// cryptographic verification: `is_signed` only means that a cleartext-signed
/// armor block is present in the message, never that its signature is valid.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PgpInspectionResult {
    pub is_pgp: bool,
    pub is_signed: bool,
    pub is_encrypted: bool,
    pub has_public_key: bool,
    pub message: Option<String>,
}

impl PgpInspectionResult {
    fn none() -> Self {
        Self {
            is_pgp: false,
            is_signed: false,
            is_encrypted: false,
            has_public_key: false,
            message: None,
        }
    }
}

/// Inspects email body text or headers to detect PGP signatures and encryption blocks
pub fn inspect_pgp_content(body: &str) -> PgpInspectionResult {
    let text = body.trim();

    if text.contains("-----BEGIN PGP MESSAGE-----") && text.contains("-----END PGP MESSAGE-----") {
        return PgpInspectionResult {
            is_pgp: true,
            is_signed: false,
            is_encrypted: true,
            has_public_key: false,
            message: Some(
                "Message chiffré OpenPGP détecté — le déchiffrement n’est pas pris en charge par AuraMail."
                    .to_string(),
            ),
        };
    }

    if let (Some(start_sign), Some(end_sign)) = (
        text.find("-----BEGIN PGP SIGNED MESSAGE-----"),
        text.find("-----BEGIN PGP SIGNATURE-----"),
    ) {
        if text[end_sign..].contains("-----END PGP SIGNATURE-----") {
            let between = &text[start_sign + "-----BEGIN PGP SIGNED MESSAGE-----".len()..end_sign];
            let signed_text = between
                .find("\n\n")
                .map(|index| &between[index + 2..])
                .or_else(|| between.find("\r\n\r\n").map(|index| &between[index + 4..]))
                .unwrap_or(between)
                .trim();

            return PgpInspectionResult {
                is_pgp: true,
                is_signed: true,
                is_encrypted: false,
                has_public_key: false,
                message: Some(format!(
                    "Message signé OpenPGP détecté — signature non vérifiée (aucune clé publique configurée). Contenu en clair : {}",
                    signed_text.chars().take(140).collect::<String>()
                )),
            };
        }
    }

    if text.contains("-----BEGIN PGP PUBLIC KEY BLOCK-----") {
        return PgpInspectionResult {
            is_pgp: true,
            is_signed: false,
            is_encrypted: false,
            has_public_key: true,
            message: Some("Bloc de clé publique OpenPGP détecté.".to_string()),
        };
    }

    PgpInspectionResult::none()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_inspect_pgp_signed_message_never_claims_verification() {
        let sample = "\
-----BEGIN PGP SIGNED MESSAGE-----
Hash: SHA256

Bonjour Louis, voici le rapport d'audit validé pour déploiement.
-----BEGIN PGP SIGNATURE-----
Version: GnuPG v2.0.22 (GNU/Linux)

iQEcBAEBCAAGBQJZxxxxxx==
-----END PGP SIGNATURE-----";

        let res = inspect_pgp_content(sample);
        assert!(res.is_pgp);
        assert!(res.is_signed);
        assert!(!res.is_encrypted);
        let message = res.message.unwrap_or_default();
        assert!(message.contains("non vérifiée"));
    }

    #[test]
    fn test_inspect_pgp_encrypted_message() {
        let sample = "\
-----BEGIN PGP MESSAGE-----
Version: BCPG v1.58

hQEMA8yO/3p5m04NAQf/e8r29/xxxxxxx
=kZ6T
-----END PGP MESSAGE-----";

        let res = inspect_pgp_content(sample);
        assert!(res.is_pgp);
        assert!(res.is_encrypted);
        assert!(!res.is_signed);
    }

    #[test]
    fn test_inspect_plain_message_is_not_pgp() {
        let res = inspect_pgp_content("Bonjour, simple message en clair.");
        assert!(!res.is_pgp);
        assert!(res.message.is_none());
    }
}
