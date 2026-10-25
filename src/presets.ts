export interface MailPreset {
  id: string;
  name: string;
  provider: 'google' | 'microsoft' | 'custom';
  imapHost: string;
  imapPort: string;
  smtpHost: string;
  smtpPort: string;
  security: 'ssl' | 'starttls';
  appPasswordHelp?: string;
  appPasswordUrl?: string;
}

export const MAIL_PRESETS: MailPreset[] = [
  {
    id: 'gmail',
    name: 'Google Gmail',
    provider: 'google',
    imapHost: 'imap.gmail.com',
    imapPort: '993',
    smtpHost: 'smtp.gmail.com',
    smtpPort: '465',
    security: 'ssl',
    appPasswordHelp: 'Sur Gmail, utilisez un Mot de passe d’application (Sécurité Google > Validation en 2 étapes > Mots de passe des applications).',
    appPasswordUrl: 'https://myaccount.google.com/apppasswords',
  },
  {
    id: 'outlook',
    name: 'Microsoft 365 / Outlook',
    provider: 'microsoft',
    imapHost: 'imap-mail.outlook.com',
    imapPort: '993',
    smtpHost: 'smtp-mail.outlook.com',
    smtpPort: '587',
    security: 'starttls',
    appPasswordHelp: 'Sur Outlook / Hotmail, utilisez un mot de passe d’application si la validation en deux étapes est active.',
    appPasswordUrl: 'https://account.live.com/proofs/manage/additional',
  },
  {
    id: 'icloud',
    name: 'Apple iCloud',
    provider: 'custom',
    imapHost: 'imap.mail.me.com',
    imapPort: '993',
    smtpHost: 'smtp.mail.me.com',
    smtpPort: '587',
    security: 'starttls',
    appPasswordHelp: 'Sur iCloud, générez un mot de passe pour application tierce (identifiant Apple > Mots de passe pour applications).',
    appPasswordUrl: 'https://appleid.apple.com/account/manage',
  },
  {
    id: 'yahoo',
    name: 'Yahoo Mail',
    provider: 'custom',
    imapHost: 'imap.mail.yahoo.com',
    imapPort: '993',
    smtpHost: 'smtp.mail.yahoo.com',
    smtpPort: '465',
    security: 'ssl',
    appPasswordHelp: 'Sur Yahoo, créez un mot de passe pour application tierce dans la sécurité du compte.',
    appPasswordUrl: 'https://login.yahoo.com/account/security',
  },
  {
    id: 'proton',
    name: 'ProtonMail Bridge',
    provider: 'custom',
    imapHost: '127.0.0.1',
    imapPort: '1143',
    smtpHost: '127.0.0.1',
    smtpPort: '1025',
    security: 'starttls',
    appPasswordHelp: 'Utilisez le mot de passe généré par l’application ProtonMail Bridge locale.',
  },
  {
    id: 'custom',
    name: 'Autre serveur IMAP / SMTP',
    provider: 'custom',
    imapHost: '',
    imapPort: '993',
    smtpHost: '',
    smtpPort: '465',
    security: 'ssl',
  },
];

export function detectPresetFromEmail(email: string): MailPreset | undefined {
  const domain = email.split('@')[1]?.toLowerCase() ?? '';
  if (!domain) return undefined;
  if (domain.includes('gmail') || domain.includes('googlemail')) return MAIL_PRESETS.find(p => p.id === 'gmail');
  if (domain.includes('outlook') || domain.includes('hotmail') || domain.includes('live') || domain.includes('office365') || domain.includes('microsoft')) return MAIL_PRESETS.find(p => p.id === 'outlook');
  if (domain.includes('icloud') || domain.includes('me.com') || domain.includes('mac.com')) return MAIL_PRESETS.find(p => p.id === 'icloud');
  if (domain.includes('yahoo') || domain.includes('ymail')) return MAIL_PRESETS.find(p => p.id === 'yahoo');
  if (domain.includes('proton') || domain.includes('pm.me')) return MAIL_PRESETS.find(p => p.id === 'proton');
  return undefined;
}
