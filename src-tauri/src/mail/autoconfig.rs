use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiscoveredMailConfig {
    pub display_name: Option<String>,
    pub imap_host: String,
    pub imap_port: u16,
    pub imap_use_ssl: bool,
    pub imap_auth: String,
    pub smtp_host: String,
    pub smtp_port: u16,
    pub smtp_use_ssl: bool,
    pub smtp_auth: String,
}

pub struct AutoconfigClient;

impl AutoconfigClient {
    /// Tente de découvrir automatiquement les paramètres IMAP et SMTP via l'API Mozilla ISPDB
    pub async fn discover(email: &str) -> Result<DiscoveredMailConfig, String> {
        let parts: Vec<&str> = email.split('@').collect();
        if parts.len() != 2 || parts[1].is_empty() {
            return Err("Format d'adresse email invalide".to_string());
        }
        let domain = parts[1].to_lowercase();

        // 1. Tenter la requête sur l'annuaire central Mozilla ISPDB
        let url = format!("https://autoconfig.thunderbird.net/v1.1/{}", domain);
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(4))
            .build()
            .map_err(|e| e.to_string())?;

        let res = client.get(&url).send().await;

        if let Ok(resp) = res {
            if resp.status().is_success() {
                if let Ok(xml_text) = resp.text().await {
                    if let Some(config) = Self::parse_mozilla_xml(&xml_text) {
                        return Ok(config);
                    }
                }
            }
        }

        // 2. Fallback heuristique standard basé sur le nom de domaine
        Ok(DiscoveredMailConfig {
            display_name: Some(domain.clone()),
            imap_host: format!("imap.{}", domain),
            imap_port: 993,
            imap_use_ssl: true,
            imap_auth: "password-cleartext".to_string(),
            smtp_host: format!("smtp.{}", domain),
            smtp_port: 465,
            smtp_use_ssl: true,
            smtp_auth: "password-cleartext".to_string(),
        })
    }

    /// Extrait les informations clés du XML clientConfig v1.1 via roxmltree
    fn parse_mozilla_xml(xml: &str) -> Option<DiscoveredMailConfig> {
        let doc = roxmltree::Document::parse(xml).ok()?;

        let mut display_name = None;
        let mut imap_host = None;
        let mut imap_port = None;
        let mut imap_socket = None;
        let mut imap_auth = None;

        let mut smtp_host = None;
        let mut smtp_port = None;
        let mut smtp_socket = None;
        let mut smtp_auth = None;

        for node in doc.descendants() {
            if node.has_tag_name("displayName") && display_name.is_none() {
                display_name = node.text().map(|s| s.to_string());
            }

            if node.has_tag_name("incomingServer")
                && node.attribute("type") == Some("imap")
                && imap_host.is_none()
            {
                for child in node.children() {
                    match child.tag_name().name() {
                        "hostname" => imap_host = child.text().map(|s| s.to_string()),
                        "port" => imap_port = child.text().and_then(|p| p.parse::<u16>().ok()),
                        "socketType" => imap_socket = child.text().map(|s| s.to_string()),
                        "authentication" if imap_auth.is_none() => {
                            imap_auth = child.text().map(|s| s.to_string())
                        }
                        _ => {}
                    }
                }
            }

            if node.has_tag_name("outgoingServer")
                && node.attribute("type") == Some("smtp")
                && smtp_host.is_none()
            {
                for child in node.children() {
                    match child.tag_name().name() {
                        "hostname" => smtp_host = child.text().map(|s| s.to_string()),
                        "port" => smtp_port = child.text().and_then(|p| p.parse::<u16>().ok()),
                        "socketType" => smtp_socket = child.text().map(|s| s.to_string()),
                        "authentication" if smtp_auth.is_none() => {
                            smtp_auth = child.text().map(|s| s.to_string())
                        }
                        _ => {}
                    }
                }
            }
        }

        let imap_h = imap_host?;
        let smtp_h = smtp_host?;

        Some(DiscoveredMailConfig {
            display_name,
            imap_host: imap_h,
            imap_port: imap_port.unwrap_or(993),
            imap_use_ssl: imap_socket.as_deref() != Some("STARTTLS")
                && imap_socket.as_deref() != Some("plain"),
            imap_auth: imap_auth.unwrap_or_else(|| "password-cleartext".to_string()),
            smtp_host: smtp_h,
            smtp_port: smtp_port.unwrap_or(465),
            smtp_use_ssl: smtp_socket.as_deref() == Some("SSL"),
            smtp_auth: smtp_auth.unwrap_or_else(|| "password-cleartext".to_string()),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_mozilla_xml_valid() {
        let sample_xml = r#"<?xml version="1.0"?>
<clientConfig version="1.1">
  <emailProvider id="example.com">
    <domain>example.com</domain>
    <displayName>Example Mail</displayName>
    <incomingServer type="imap">
      <hostname>imap.example.com</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <authentication>password-cleartext</authentication>
    </incomingServer>
    <outgoingServer type="smtp">
      <hostname>smtp.example.com</hostname>
      <port>587</port>
      <socketType>STARTTLS</socketType>
      <authentication>password-cleartext</authentication>
    </outgoingServer>
  </emailProvider>
</clientConfig>"#;

        let config =
            AutoconfigClient::parse_mozilla_xml(sample_xml).expect("Doit parser le XML valide");
        assert_eq!(config.display_name.as_deref(), Some("Example Mail"));
        assert_eq!(config.imap_host, "imap.example.com");
        assert_eq!(config.imap_port, 993);
        assert!(config.imap_use_ssl);
        assert_eq!(config.smtp_host, "smtp.example.com");
        assert_eq!(config.smtp_port, 587);
        assert!(!config.smtp_use_ssl); // STARTTLS est false pour use_ssl (SSL direct)
    }

    #[test]
    fn test_parse_mozilla_xml_invalid() {
        let bad_xml = "<invalid>not an autoconfig</invalid>";
        assert!(AutoconfigClient::parse_mozilla_xml(bad_xml).is_none());
    }
}
