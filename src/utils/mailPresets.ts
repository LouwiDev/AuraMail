export interface MailPresetConfig {
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  infoText: string;
}

/**
 * Returns provider-specific preset configuration.
 */
export function getProviderPreset(type: "google" | "microsoft" | "imap"): MailPresetConfig {
  switch (type) {
    case "google":
      return {
        imapHost: "imap.gmail.com",
        imapPort: 993,
        smtpHost: "smtp.gmail.com",
        smtpPort: 465,
        infoText: "Préréglage Gmail : IMAP imap.gmail.com:993 / SMTP smtp.gmail.com:465",
      };
    case "microsoft":
      return {
        imapHost: "outlook.office365.com",
        imapPort: 993,
        smtpHost: "smtp.office365.com",
        smtpPort: 587,
        infoText: "Préréglage Outlook : IMAP outlook.office365.com:993 / SMTP smtp.office365.com:587",
      };
    default: // imap
      return {
        imapHost: "",
        imapPort: 993,
        smtpHost: "",
        smtpPort: 465,
        infoText: "",
      };
  }
}

/**
 * Detects provider from email address.
 * Returns "google" for Gmail/Googlemail, "microsoft" for Outlook/Hotmail/Live/MSN, null otherwise.
 */
export function detectProviderFromEmail(email: string): "google" | "microsoft" | null {
  const lower = email.toLowerCase().trim();
  if (lower.endsWith("@gmail.com") || lower.endsWith("@googlemail.com")) {
    return "google";
  }
  if (
    lower.endsWith("@outlook.com") ||
    lower.endsWith("@hotmail.com") ||
    lower.endsWith("@live.com") ||
    lower.endsWith("@msn.com")
  ) {
    return "microsoft";
  }
  return null;
}