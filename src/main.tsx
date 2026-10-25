import { Icon } from './coolicons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import './style.css';
import {
  type ThemeMode,
  type ThemePalettes,
  readThemePalettes,
} from './theme-palettes';
import {
  type Mail,
  type GmailThread,
  type GmailThreadPage,
  type GmailLabel,
  type GmailDraft,
  type GmailUndoAction,
  type MailCategory,
  type MailViewMode,
  type View,
  type MailProvider,
  type ConnectedMailbox,
  type GoogleAuthCompletion,
  type MailboxDraft,
  categoryNames,
  bentoCategories,
  readMailViewMode,
  mailIdFromThread,
  toMail,
} from './types';
import {
  MAIL_PRESETS,
  detectPresetFromEmail,
} from './presets';
import {
  getThreadsCacheKey,
  getCachedThreads,
  setCachedThreads,
  invalidateThreadsCache,
  inFlightThreads,
  inFlightDrafts,
  inFlightLabels,
} from './cache';
import { Topbar } from './components/Topbar';
import { Sidebar } from './components/Sidebar';
import { ComposerModal } from './components/ComposerModal';
import { ReaderPanel } from './components/ReaderPanel';
import { MailListView } from './components/MailListView';
import { OnboardingView } from './components/OnboardingView';
import { DashboardView, SwipeView, CopilotView, SettingsView } from './components/AppViews';

function useOllama() {
  const [model, setModel] = useState('');
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const detect = async () => {
      try {
        const response = await fetch('/api/ollama/api/tags');
        if (!response.ok) throw new Error(`Ollama responded ${response.status}`);
        const result: unknown = await response.json();
        const models =
          typeof result === 'object' && result !== null && Array.isArray((result as { models?: unknown }).models)
            ? (result as { models: { name?: string }[] }).models
            : [];
        const localModels = models.filter(c => c.name && !c.name.toLowerCase().endsWith('-cloud'));
        if (!cancelled) {
          setAvailable(localModels.length > 0);
          setModel(localModels[0]?.name ?? models[0]?.name ?? '');
        }
      } catch {
        if (!cancelled) {
          setAvailable(false);
          setModel('');
        }
      }
    };
    void detect();
    return () => {
      cancelled = true;
    };
  }, []);

  const complete = async (prompt: string, emails: Mail[]) => {
    if (!available) throw new Error('Aucun modèle Ollama local installé.');
    const context = emails
      .filter(mail => !mail.status || mail.status === 'inbox')
      .map(mail => `De: ${mail.sender} <${mail.email}> | Sujet: ${mail.subject} | Catégorie: ${categoryNames[mail.category]} | Extrait: ${mail.body}`)
      .join('\n');
    const response = await fetch('/api/ollama/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          {
            role: 'system',
            content: `Tu es Aura, assistant email bienveillant et privé. Réponds en français de façon concise.\n\nBOÎTE DE RÉCEPTION :\n${context}`,
          },
          { role: 'user', content: prompt },
        ],
      }),
      signal: AbortSignal.timeout(90000),
    });
    if (!response.ok) throw new Error(`Ollama a répondu ${response.status}`);
    const result: unknown = await response.json();
    const content =
      typeof result === 'object' && result !== null && typeof (result as { message?: { content?: unknown } }).message?.content === 'string'
        ? (result as { message: { content: string } }).message.content
        : '';
    if (!content.trim()) throw new Error('Réponse Ollama vide.');
    return content.trim();
  };

  return { model, available, complete };
}


function App() {
  const [isDesktopApp, setIsDesktopApp] = useState(false);
  const [googleAuthBusy, setGoogleAuthBusy] = useState(false);
  const [googleAuthReady, setGoogleAuthReady] = useState(false);
  const [googleAuthError, setGoogleAuthError] = useState('');
  const [quotaExceeded, setQuotaExceeded] = useState(false);

  const [connectedMailboxes, setConnectedMailboxes] = useState<ConnectedMailbox[]>(() => {
    try {
      const val: unknown = JSON.parse(localStorage.getItem('auramail-mailboxes') ?? '[]');
      return Array.isArray(val)
        ? val.filter(
            (mb): mb is ConnectedMailbox =>
              typeof mb === 'object' && mb !== null && typeof (mb as ConnectedMailbox).id === 'string'
          )
        : [];
    } catch {
      return [];
    }
  });

  const [_onboardingDismissed, setOnboardingDismissed] = useState(() => {
    try {
      return localStorage.getItem('auramail-onboarding-dismissed') === 'true';
    } catch {
      return false;
    }
  });

  const [mailboxDraft, setMailboxDraft] = useState<MailboxDraft>({
    provider: 'google',
    email: '',
    displayName: '',
    imapHost: 'imap.gmail.com',
    imapPort: '993',
    smtpHost: 'smtp.gmail.com',
    smtpPort: '465',
    username: '',
    security: 'ssl',
    password: '',
  });
  const [selectedPresetId, setSelectedPresetId] = useState('gmail');
  const [onboardingStep, setOnboardingStep] = useState<'welcome' | 'provider' | 'custom'>('welcome');
  const [isWindowMaximized, setIsWindowMaximized] = useState(false);
  const ollama = useOllama();

  const [mails, setMails] = useState<Mail[]>([]);
  const [sentMails, setSentMails] = useState<Mail[]>([]);
  const [selectedMailboxId, setSelectedMailboxId] = useState('');
  const [mailboxLoadError, setMailboxLoadError] = useState('');
  const [mailboxLoading, setMailboxLoading] = useState(false);
  const [nextMailPageToken, setNextMailPageToken] = useState<string | null>(null);
  const [gmailLabels, setGmailLabels] = useState<GmailLabel[]>([]);

  const [composeSaving, setComposeSaving] = useState(false);
  const [composeError, setComposeError] = useState('');
  const [composeDraftId, setComposeDraftId] = useState<string | null>(null);
  const [replyToMessageId, setReplyToMessageId] = useState<string | null>(null);
  const [replyThreadId, setReplyThreadId] = useState<string | null>(null);
  const [composeInitialTo, setComposeInitialTo] = useState('');
  const [composeInitialSubject, setComposeInitialSubject] = useState('');
  const [composeInitialBody, setComposeInitialBody] = useState('');

  const [view, setView] = useState<View>('inbox');
  const [selectedId, setSelectedId] = useState(-1);
  const [folder, setFolder] = useState('Tout le courrier');
  const [mailViewMode, _setMailViewMode] = useState<MailViewMode>(readMailViewMode);
  const [customFolders, setCustomFolders] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem('auramail-folders') ?? '[]');
      return Array.isArray(saved) ? saved.filter((n): n is string => typeof n === 'string') : [];
    } catch {
      return [];
    }
  });
  const [mailFolders, setMailFolders] = useState<Record<number, string>>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem('auramail-mail-folders') ?? '{}');
      return typeof saved === 'object' && saved !== null && !Array.isArray(saved)
        ? (saved as Record<number, string>)
        : {};
    } catch {
      return {};
    }
  });
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [showMoveMenu, setShowMoveMenu] = useState(false);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [showCompose, setShowCompose] = useState(false);
  const [toast, setToast] = useState('');
  const [chatInput, setChatInput] = useState('');
  const [chatMessages, setChatMessages] = useState<{ role: 'user' | 'assistant'; text: string }[]>([]);
  const [chatLoading, setChatLoading] = useState(false);
  const [_drafts, setDrafts] = useState<GmailDraft[]>([]);
  const [undoMail, setUndoMail] = useState<Mail | null>(null);
    const [showAccountSwitcher, setShowAccountSwitcher] = useState(false);
  const [showAddAccountModal, setShowAddAccountModal] = useState(false);
  const undoTimerRef = useRef<number | undefined>(undefined);
  const [mailboxBin, setMailboxBin] = useState<Mail[]>([]);
  const [settingsTab, setSettingsTab] = useState('Comptes');
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    try {
      return localStorage.getItem('auramail-theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  const [themePalettes, setThemePalettes] = useState<ThemePalettes>(readThemePalettes);
  const themePalette = themePalettes[themeMode];

  const currentMailbox = connectedMailboxes.find(m => m.id === selectedMailboxId);

  useEffect(() => {
    try {
      localStorage.setItem(
        'auramail-mailboxes',
        JSON.stringify(connectedMailboxes.filter(mb => mb.provider !== 'google'))
      );
    } catch {}
  }, [connectedMailboxes]);

  const [activeWorkspace, setActiveWorkspace] = useState<'personal' | 'professional' | 'finance' | 'watch'>('personal');

  useEffect(() => {
    const handle = window.setTimeout(() => setDebouncedQuery(query), 250);
    return () => window.clearTimeout(handle);
  }, [query]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = themeMode;
    document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.setAttribute('href', `/icons/icon-${themeMode}.svg`);
    root.style.colorScheme = themeMode;
    root.style.color = themePalette.text;
    root.style.backgroundColor = themePalette.background;
    root.style.setProperty('--accent', themePalette.accent);
    root.style.setProperty('--accent-soft', `color-mix(in srgb, ${themePalette.accent} 12%, ${themePalette.surface})`);
    root.style.setProperty('--tag-color', themePalette.accent);
    root.style.setProperty('--theme-background', themePalette.background);
    root.style.setProperty('--theme-surface', themePalette.surface);
    root.style.setProperty('--theme-raised', themePalette.raised);
    root.style.setProperty('--theme-text', themePalette.text);
    root.style.setProperty('--theme-muted', themePalette.muted);
    root.style.setProperty('--theme-border', themePalette.border);
    root.style.setProperty('--ink', themePalette.text);
    root.style.setProperty('--theme-dark-text', themePalette.text);
    root.style.setProperty('--muted', themePalette.muted);
    root.style.setProperty('--line', themePalette.border);
    root.style.setProperty('--surface', themePalette.surface);
    root.style.setProperty(
      '--shadow',
      themeMode === 'dark' ? '0 12px 38px rgba(0,0,0,.25)' : '0 12px 38px rgba(42,43,74,.055)'
    );
    try {
      localStorage.setItem('auramail-theme', themeMode);
      localStorage.setItem('auramail-theme-palettes', JSON.stringify(themePalettes));
    } catch {}
  }, [themeMode, themePalette, themePalettes]);


  useEffect(() => {
    let unlistenResize: (() => void) | undefined;
    let active = true;
    if (!(window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__) return;
    setIsDesktopApp(true);
    const appWindow = getCurrentWindow();
    void appWindow.isMaximized().then(value => {
      if (active) setIsWindowMaximized(value);
    });
    void appWindow
      .onResized(() => {
        void appWindow.isMaximized().then(value => {
          if (active) setIsWindowMaximized(value);
        });
      })
      .then(unlisten => {
        if (active) unlistenResize = unlisten;
        else unlisten();
      });
    return () => {
      active = false;
      unlistenResize?.();
    };
  }, []);

  useEffect(() => {
    if (!isDesktopApp) return;
    let active = true;
    let unlisten: (() => void) | undefined;

    void listen<GoogleAuthCompletion>('google-oauth-complete', event => {
      if (!active) return;
      setGoogleAuthBusy(false);
      if (event.payload.ok && event.payload.mailbox) {
        const mb = event.payload.mailbox;
        setSelectedMailboxId(mb.id);
        setConnectedMailboxes(cur => [
          {
            id: mb.id,
            provider: mb.provider,
            email: mb.email,
            displayName: mb.displayName,
            addedAt: new Date().toISOString(),
          },
          ...cur.filter(item => item.id !== mb.id),
        ]);
        setOnboardingStep('provider');
        setGoogleAuthError('');
        setOnboardingDismissed(true);
        try {
          localStorage.setItem('auramail-onboarding-dismissed', 'true');
        } catch {}
        setView('inbox');
        notify(`Compte Google connecté · ${mb.email}`);
      } else {
        const err = event.payload.error || 'Impossible de terminer la connexion Google.';
        setGoogleAuthError(err);
        notify(err);
      }
    })
      .then(stop => {
        if (active) {
          unlisten = stop;
          setGoogleAuthReady(true);
        } else stop();
      })
      .catch(() => {
        if (active) {
          setGoogleAuthReady(false);
          setGoogleAuthBusy(false);
          setGoogleAuthError('Impossible de préparer le retour OAuth local.');
        }
      });

    void invoke<{ accounts: Omit<ConnectedMailbox, 'addedAt'>[] }>('get_google_accounts')
      .then(result => {
        if (active)
          setConnectedMailboxes(cur => {
            const saved = new Map(cur.filter(item => item.provider !== 'google').map(item => [item.id, item]));
            for (const mb of result.accounts) {
              saved.set(mb.id, { ...mb, addedAt: new Date().toISOString() });
            }
            const accounts = [...saved.values()];
            setSelectedMailboxId(id => id || accounts.find(item => item.provider === 'google')?.id || accounts[0]?.id || '');
            if (accounts.length > 0) {
              setOnboardingDismissed(true);
              try { localStorage.setItem('auramail-onboarding-dismissed', 'true'); } catch {}
              setView(v => (v === 'onboarding' ? 'inbox' : v));
              setQuotaExceeded(false);
            }
            return accounts;
          });
      })
      .catch(error => {
        if (active) console.warn('Comptes Google indisponibles:', error);
      });
    void invoke<ConnectedMailbox[]>('get_custom_mailboxes')
      .then(customAccounts => {
        if (active && Array.isArray(customAccounts) && customAccounts.length > 0) {
          const normalized: ConnectedMailbox[] = customAccounts.map(acc => {
            let p = acc.provider;
            const em = acc.email.toLowerCase();
            if (em.includes('gmail') || em.includes('googlemail')) p = 'google';
            else if (em.includes('outlook') || em.includes('hotmail') || em.includes('live') || em.includes('office365')) p = 'microsoft';
            return { ...acc, provider: p };
          });
          setConnectedMailboxes(normalized);
          setSelectedMailboxId(id => {
            if (id && normalized.some(a => a.id === id)) return id;
            return normalized[0]?.id || '';
          });
          setOnboardingDismissed(true);
          try { localStorage.setItem('auramail-onboarding-dismissed', 'true'); } catch {}
          setView(v => (v === 'onboarding' ? 'inbox' : v));
          setQuotaExceeded(false);
        }
      })
      .catch(error => {
        if (active) console.warn('Comptes Custom indisponibles:', error);
      });


    return () => {
      active = false;
      unlisten?.();
    };
  }, [isDesktopApp]);

  useEffect(() => {
    if (!isDesktopApp || !selectedMailboxId ) {
      setGmailLabels([]);
      return;
    }
    let active = true;
    const fetchLabels = async () => {
      if (inFlightLabels.has(selectedMailboxId)) return inFlightLabels.get(selectedMailboxId);
      const promise = invoke<GmailLabel[]>('gmail_list_labels', { accountId: selectedMailboxId }).finally(() => {
        inFlightLabels.delete(selectedMailboxId);
      });
      inFlightLabels.set(selectedMailboxId, promise);
      return promise;
    };

    fetchLabels()
      .then(labels => {
        if (active && labels) setGmailLabels(labels);
      })
      .catch(err => {
        if (active) console.warn('Erreur libellés Gmail:', err);
      });

    return () => {
      active = false;
    };
  }, [isDesktopApp, selectedMailboxId, currentMailbox?.provider]);

  useEffect(() => {
    if (!isDesktopApp || !selectedMailboxId ) {
      setDrafts([]);
      return;
    }
    let active = true;
    const fetchDrafts = async () => {
      if (inFlightDrafts.has(selectedMailboxId)) return inFlightDrafts.get(selectedMailboxId);
      const promise = invoke<GmailDraft[]>('gmail_list_drafts', { accountId: selectedMailboxId }).finally(() => {
        inFlightDrafts.delete(selectedMailboxId);
      });
      inFlightDrafts.set(selectedMailboxId, promise);
      return promise;
    };

    fetchDrafts()
      .then(remoteDrafts => {
        if (active && remoteDrafts) setDrafts(remoteDrafts);
      })
      .catch(err => {
        if (active) console.warn('Erreur brouillons:', err);
      });

    return () => {
      active = false;
    };
  }, [isDesktopApp, selectedMailboxId, currentMailbox?.provider]);

  useEffect(() => {
    if (!isDesktopApp || !selectedMailboxId) {
      setMails([]);
      setSentMails([]);
      setNextMailPageToken(null);
      setMailboxLoadError('');
      setMailboxLoading(false);
      return;
    }

    if (false) {
      setMailboxLoading(false);
      setMailboxLoadError('');
      return;
    }

    let active = true;
    setMailboxLoading(true);
    setMailboxLoadError('');

    const customLabel = gmailLabels.find(l => l.name === folder);
    const systemFolder = ['Tout le courrier', 'Non lus', 'Favoris', 'Archivés', 'Envoyés', 'Corbeille'].includes(folder)
      ? folder
      : 'Tout le courrier';
    const labelId = customLabel?.id ?? null;
    const cacheKey = getThreadsCacheKey(selectedMailboxId, customLabel ? 'Tous' : systemFolder, debouncedQuery, null, labelId);

    const cached = getCachedThreads<GmailThreadPage>(cacheKey);
    if (cached) {
      const mapped = cached.threads.map(t => toMail(t, selectedMailboxId));
      if (folder === 'Envoyés') setSentMails(mapped);
      else {
        setMails(mapped);
        setSentMails([]);
      }
      setNextMailPageToken(cached.nextPageToken);
      if (cached.threads.length) setSelectedId(mailIdFromThread(cached.threads[0].id));
      setMailboxLoading(false);
      return;
    }

    let reqPromise = inFlightThreads.get(cacheKey);
    if (!reqPromise) {
      reqPromise = invoke<GmailThreadPage>('gmail_list_threads', {
        accountId: selectedMailboxId,
        folder: customLabel ? 'Tous' : systemFolder,
        query: debouncedQuery,
        pageToken: null,
        labelId,
      }).finally(() => {
        inFlightThreads.delete(cacheKey);
      });
      inFlightThreads.set(cacheKey, reqPromise);
    }

    reqPromise
      .then(page => {
        if (!active) return;
        setCachedThreads(cacheKey, page);
        const mapped = page.threads.map((t: GmailThread) => toMail(t, selectedMailboxId));
        if (folder === 'Envoyés') setSentMails(mapped);
        else {
          setMails(mapped);
          setSentMails([]);
        }
        setNextMailPageToken(page.nextPageToken);
        if (page.threads.length) setSelectedId(mailIdFromThread(page.threads[0].id));
        setQuotaExceeded(false);
      })
      .catch(error => {
        if (!active) return;
        const msg = typeof error === 'string' ? error : 'Impossible de charger les messages Gmail.';
        if (msg.includes('Quota exceeded') || msg.includes('403') || msg.includes('Units per minute')) {
          setQuotaExceeded(true);
        }
        setMailboxLoadError(msg);
      })
      .finally(() => {
        if (active) setMailboxLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isDesktopApp, selectedMailboxId, folder, debouncedQuery, currentMailbox?.provider]);


  const syncMailbox = async (reset = true, overrideAccountId?: string) => {
    const accId = overrideAccountId || selectedMailboxId;
    if (!isDesktopApp || !accId) {
      // Ensure loading state is cleared when mailbox cannot be synced
      setMailboxLoading(false);
      notify('Boîte synchronisée.');
      return;
    }
    setMailboxLoading(true);
    setMailboxLoadError('');

    try {
      const customLabel = gmailLabels.find(l => l.name === folder);
      const systemFolder = ['Tout le courrier', 'Non lus', 'Favoris', 'Archivés', 'Envoyés', 'Corbeille'].includes(folder)
        ? folder
        : 'Tout le courrier';
      const labelId = customLabel?.id ?? null;
      const page = await invoke<GmailThreadPage>('gmail_list_threads', {
        accountId: accId,
        folder: customLabel ? 'Tous' : systemFolder,
        query: debouncedQuery,
        pageToken: reset ? null : nextMailPageToken,
        labelId,
      });

      const cacheKey = getThreadsCacheKey(selectedMailboxId, customLabel ? 'Tous' : systemFolder, debouncedQuery, null, labelId);
      setCachedThreads(cacheKey, page);

      const mapped = page.threads.map((t: GmailThread) => toMail(t, accId));
      if (folder === 'Envoyés') setSentMails(cur => (reset ? mapped : [...cur, ...mapped]));
      else setMails(cur => (reset ? mapped : [...cur, ...mapped]));
      setNextMailPageToken(page.nextPageToken);

      if (mapped.length) setSelectedId(mapped[0].id);
      setQuotaExceeded(false);
      notify(`${page.threads.length} conversations synchronisées.`);
    } catch (error) {
      const message = typeof error === 'string' ? error : 'Échec de synchronisation.';
      if (message.includes('Quota exceeded') || message.includes('403')) setQuotaExceeded(true);
      setMailboxLoadError(message);
      notify(message);
    } finally {
      setMailboxLoading(false);
    }
  };

  const updateMail = (id: number, patch: Partial<Mail>) => {
    const target = [...mails, ...sentMails].find(m => m.id === id);
    if (!target) return;

    const apply = (m: Mail) => (m.id === id ? { ...m, ...patch } : m);
    setMails(cur => cur.map(apply));
    setSentMails(cur => cur.map(apply));

    if (target.threadId && target.accountId && currentMailbox?.provider === 'google') {
      const actions: Promise<unknown>[] = [];
      if (patch.unread !== undefined && patch.unread !== target.unread) {
        actions.push(
          invoke('gmail_update_thread', {
            accountId: target.accountId,
            threadId: target.threadId,
            action: patch.unread ? 'unread' : 'read',
            labelId: null,
          })
        );
      }
      if (patch.starred !== undefined && patch.starred !== target.starred) {
        actions.push(
          invoke('gmail_update_thread', {
            accountId: target.accountId,
            threadId: target.threadId,
            action: patch.starred ? 'star' : 'unstar',
            labelId: null,
          })
        );
      }
      if (actions.length) {
        void Promise.all(actions).catch(err => {
          setMails(cur => cur.map(m => (m.id === id ? target : m)));
          setSentMails(cur => cur.map(m => (m.id === id ? target : m)));
          notify(typeof err === 'string' ? err : 'Erreur de modification.');
        });
      }
    }
  };

  const archiveMail = (id: number) => {
    const mail = (folder === 'Envoyés' ? sentMails : mails).find(m => m.id === id);
    if (!mail) return;

    const prev = [...mails];
    const isArchived = !mail.labelIds?.includes('INBOX') && mail.status === 'archive';
    const action: GmailUndoAction = isArchived ? 'unarchive' : 'archive';
    setUndoMail({ ...mail, undoAction: action });

    setMails(cur =>
      cur.map(item =>
        item.id === id
          ? {
              ...item,
              status: action === 'archive' ? 'archive' : 'inbox',
              labelIds: action === 'archive' ? item.labelIds?.filter(l => l !== 'INBOX') : [...(item.labelIds ?? []), 'INBOX'],
            }
          : item
      )
    );

    notify(action === 'archive' ? 'Courriel archivé · ⌘ Z pour annuler' : 'De retour en boîte de réception.');

    if (mail.threadId && mail.accountId && currentMailbox?.provider === 'google') {
      void invoke('gmail_update_thread', {
        accountId: mail.accountId,
        threadId: mail.threadId,
        action,
        labelId: null,
      }).catch(err => {
        setMails(prev);
        setUndoMail(null);
        notify(typeof err === 'string' ? err : 'Erreur archivage.');
      });
    }
  };

  const removeMail = (id: number, message: string) => {
    const removed = (folder === 'Envoyés' ? sentMails : mails).find(m => m.id === id);
    if (!removed) return;

    const prev = [...mails];
    const isTrash = removed.labelIds?.includes('TRASH') || removed.status === 'trash';
    const action: GmailUndoAction = isTrash ? 'restore' : 'trash';
    setUndoMail({ ...removed, undoAction: action });

    if (action === 'trash') {
      setMails(cur => cur.filter(m => m.id !== id));
      setSentMails(cur => cur.filter(m => m.id !== id));
      setMailboxBin(cur => [{ ...removed, status: 'trash' }, ...cur.filter(m => m.id !== id)]);
    } else {
      setMailboxBin(cur => cur.filter(m => m.id !== id));
      setMails(cur => [{ ...removed, status: 'inbox' }, ...cur]);
    }

    notify(action === 'restore' ? 'Conversation restaurée.' : message);

    if (removed.threadId && removed.accountId && currentMailbox?.provider === 'google') {
      void invoke('gmail_update_thread', {
        accountId: removed.accountId,
        threadId: removed.threadId,
        action,
        labelId: null,
      }).catch(err => {
        setMails(prev);
        setUndoMail(null);
        notify(typeof err === 'string' ? err : 'Erreur corbeille.');
      });
    }
  };

  const restoreLastMail = () => {
    if (!undoMail) return;
    const target = undoMail;
    setUndoMail(null);

    const isTrash = target.undoAction === 'trash';
    const action: GmailUndoAction = isTrash ? 'restore' : 'unarchive';

    setMailboxBin(cur => cur.filter(m => m.id !== target.id));
    setMails(cur => [target, ...cur.filter(m => m.id !== target.id)]);
    setSelectedId(target.id);
    notify('Action annulée · message de retour');

    if (target.threadId && target.accountId && currentMailbox?.provider === 'google') {
      void invoke('gmail_update_thread', {
        accountId: target.accountId,
        threadId: target.threadId,
        action,
        labelId: null,
      }).catch(err => {
        notify(typeof err === 'string' ? err : 'Erreur annulation.');
      });
    }
  };

  const moveMailToFolder = (id: number, destination: string) => {
    const mail = (folder === 'Envoyés' ? sentMails : mails).find(m => m.id === id);
    const destinationLabel = gmailLabels.find(l => l.name === destination && l.labelType === 'user');

    setMailFolders(cur => ({ ...cur, [id]: destination }));
    setFolder(destination);
    setSelectedId(id);
    setView('inbox');
    setShowMoveMenu(false);
    notify(`Message déplacé dans « ${destination} »`);

    if (mail?.threadId && mail.accountId && destinationLabel && currentMailbox?.provider === 'google') {
      void invoke('gmail_update_thread', {
        accountId: mail.accountId,
        threadId: mail.threadId,
        action: 'label_move',
        labelId: destinationLabel.id,
      }).catch(err => notify(typeof err === 'string' ? err : 'Erreur déplacement.'));
    }
  };

  const swipeAction = (action: 'archive' | 'delete' | 'later', tag?: string) => {
    const target = inboxMails.find(m => m.id === selectedId) ?? inboxMails[0];
    if (!target) return;

    if (action === 'archive') archiveMail(target.id);
    else if (action === 'delete') removeMail(target.id, 'Message supprimé · ⌘ Z');
    else {
      setMails(cur => cur.map(m => (m.id === target.id ? { ...m, category: (tag && ['Urgent', 'Factures', 'Newsletters', 'Dev', 'Personnel'].includes(tag) ? tag as MailCategory : 'Urgent' as MailCategory), unread: false } : m)));
      notify(`Reclassé en #${tag || 'Urgent'}`);
    }
    const remaining = inboxMails.filter(m => m.id !== target.id);
    setSelectedId(remaining[0]?.id ?? -1);
  };

  const inboxMails = mails.filter(m => (currentMailbox?.provider === 'google' ? m.labelIds?.includes('INBOX') : !m.status || m.status === 'inbox'));
  const visibleSentMails = currentMailbox?.provider === 'google' ? sentMails : sentMails.filter(m => m.status === 'sent');
  const trashMails = currentMailbox?.provider === 'google' ? mails.filter(m => m.labelIds?.includes('TRASH')) : mailboxBin;
  const archivedMails =
    currentMailbox?.provider === 'google'
      ? mails.filter(m => m.labelIds?.includes('INBOX') === false && !m.labelIds?.includes('TRASH') && !m.labelIds?.includes('SPAM') && !m.labelIds?.includes('SENT'))
      : mails.filter(m => m.status === 'archive');

  const visibleMails = useMemo(
    () =>
      (selectedMailboxId
        ? folder === 'Corbeille'
          ? trashMails
          : folder === 'Envoyés'
          ? visibleSentMails
          : folder === 'Archivés'
          ? archivedMails
          : mails
        : folder === 'Corbeille'
        ? mailboxBin
        : folder === 'Envoyés'
        ? visibleSentMails
        : mails
      ).filter(mail => {
        if (activeWorkspace === 'professional') return false;
        const isInbox = selectedMailboxId ? folder === 'Tout le courrier' || mail.labelIds?.includes('INBOX') : !mail.status || mail.status === 'inbox';
        const folderMatch =
          folder === 'Tout le courrier'
            ? isInbox
            : folder === 'Non lus'
            ? isInbox && Boolean(mail.unread)
            : folder === 'Favoris'
            ? isInbox && Boolean(mail.starred)
            : folder === 'Envoyés'
            ? selectedMailboxId
              ? mail.labelIds?.includes('SENT')
              : mail.status === 'sent'
            : folder === 'Corbeille'
            ? selectedMailboxId
              ? mail.labelIds?.includes('TRASH')
              : mail.status === 'trash'
            : folder === 'Archivés'
            ? selectedMailboxId
              ? mail.labelIds?.includes('INBOX') === false && !mail.labelIds?.includes('TRASH') && !mail.labelIds?.includes('SPAM') && !mail.labelIds?.includes('SENT')
              : mail.status === 'archive'
            : gmailLabels.some(l => l.id === mailFolders[mail.id] || l.name === folder)
            ? mail.labelIds?.includes(gmailLabels.find(l => l.name === folder || l.id === mailFolders[mail.id])?.id ?? '')
            : customFolders.includes(folder) && !selectedMailboxId
            ? isInbox && mailFolders[mail.id] === folder
            : isInbox && mail.category === folder;
        const textMatch = `${mail.sender} ${mail.email} ${mail.subject} ${mail.preview}`
          .toLocaleLowerCase('fr')
          .includes(query.toLocaleLowerCase('fr'));
        return folderMatch && textMatch;
      }),
    [mails, mailboxBin, visibleSentMails, trashMails, archivedMails, folder, query, customFolders, mailFolders, activeWorkspace, selectedMailboxId, gmailLabels]
  );

  const selected = visibleMails.find(m => m.id === selectedId) ?? visibleMails[0];
  const visibleCategories =
    folder === 'Tout le courrier' ||
    folder === 'Non lus' ||
    folder === 'Favoris' ||
    folder === 'Envoyés' ||
    folder === 'Corbeille' ||
    folder === 'Archivés' ||
    customFolders.includes(folder) ||
    gmailLabels.some(l => l.name === folder)
      ? bentoCategories
      : bentoCategories.filter(category => visibleMails.some(m => m.category === category));

  const notify = (message: string) => {
    setToast(message);
    window.clearTimeout(undoTimerRef.current);
    undoTimerRef.current = window.setTimeout(() => setToast(''), 2600);
  };

  const openComposer = (
    options: {
      draft?: GmailDraft;
      to?: string;
      subject?: string;
      body?: string;
      replyToMessageId?: string;
      threadId?: string;
    } = {}
  ) => {
    setComposeDraftId(options.draft?.id ?? null);
    setReplyToMessageId(options.replyToMessageId ?? null);
    setReplyThreadId(options.threadId ?? null);
    setComposeInitialTo(options.draft?.to ?? options.to ?? '');
    setComposeInitialSubject(options.draft?.subject ?? options.subject ?? '');
    setComposeInitialBody(options.draft?.body ?? options.body ?? '');
    setComposeError('');
    setShowCompose(true);
  };

  const closeComposer = () => {
    setShowCompose(false);
    setComposeError('');
    setComposeDraftId(null);
    setReplyToMessageId(null);
    setReplyThreadId(null);
  };

  const refreshDrafts = async () => {
    if (!selectedMailboxId ) return;
    setDrafts(await invoke<GmailDraft[]>('gmail_list_drafts', { accountId: selectedMailboxId }));
  };

  const saveDraft = async (to: string, subject: string, body: string) => {
    if (!selectedMailboxId ) {
      notify('Brouillon enregistré localement.');
      setShowCompose(false);
      return;
    }
    setComposeSaving(true);
    setComposeError('');
    try {
      await invoke('gmail_save_draft', { accountId: selectedMailboxId, to, subject, body });
      notify('Brouillon enregistré.');
      setShowCompose(false);
      await refreshDrafts();
    } catch (err) {
      setComposeError(typeof err === 'string' ? err : 'Erreur brouillon.');
    } finally {
      setComposeSaving(false);
    }
  };

  const sendMessage = async (to: string, subject: string, body: string) => {
    if (!selectedMailboxId ) {
      notify('Message envoyé en mode démonstration.');
      setShowCompose(false);
      return;
    }
    setComposeSaving(true);
    setComposeError('');
    try {
      await invoke('gmail_send_message', { accountId: selectedMailboxId, to, subject, body, inReplyTo: replyToMessageId, references: replyThreadId });
      notify('Message envoyé avec succès !');
      setShowCompose(false);
      if (composeDraftId) {
        try { await invoke('gmail_delete_draft', { accountId: selectedMailboxId, draftId: composeDraftId }); } catch {}
      }
      await refreshDrafts();
    } catch (err) {
      setComposeError(typeof err === 'string' ? err : 'Erreur lors de l’envoi.');
    } finally {
      setComposeSaving(false);
    }
  };

  const handlePresetSelect = (presetId: string) => {
    setSelectedPresetId(presetId);
    const preset = MAIL_PRESETS.find(p => p.id === presetId);
    if (!preset) return;
    setMailboxDraft(cur => ({
      ...cur,
      provider: preset.provider,
      imapHost: preset.imapHost,
      imapPort: preset.imapPort,
      smtpHost: preset.smtpHost,
      smtpPort: preset.smtpPort,
      security: preset.security,
    }));
  };

  const handleEmailChange = (email: string) => {
    setGoogleAuthError('');
    setMailboxDraft(cur => ({ ...cur, email, username: cur.username || email }));
    const detected = detectPresetFromEmail(email);
    if (detected) {
      setSelectedPresetId(detected.id);
      setMailboxDraft(cur => ({
        ...cur,
        email,
        provider: detected.provider,
        imapHost: detected.imapHost,
        imapPort: detected.imapPort,
        smtpHost: detected.smtpHost,
        smtpPort: detected.smtpPort,
        security: detected.security,
      }));
    }
  };

  const saveCustomMailbox = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!mailboxDraft.email.trim()) return;
    const cleanPwd = mailboxDraft.password ? mailboxDraft.password.replace(/\s+/g, '') : null;
    const imapH = mailboxDraft.imapHost.trim() || 'imap.gmail.com';
    const smtpH = mailboxDraft.smtpHost.trim() || 'smtp.gmail.com';
    const userN = mailboxDraft.username?.trim() || mailboxDraft.email.trim();

    try {
      const result = await invoke<{ id: string; provider: MailProvider; email: string; displayName: string; addedAt: string }>('save_custom_mailbox', {
        config: {
          provider: mailboxDraft.provider,
          email: mailboxDraft.email.trim(),
          displayName: mailboxDraft.displayName?.trim() || mailboxDraft.email.split('@')[0],
          imapHost: imapH,
          imapPort: mailboxDraft.imapPort.trim() || '993',
          smtpHost: smtpH,
          smtpPort: mailboxDraft.smtpPort.trim() || '465',
          username: userN,
          security: mailboxDraft.security || 'ssl',
        },
        password: cleanPwd,
      });

      const newBox: ConnectedMailbox = {
        id: result.id,
        provider: result.provider,
        email: result.email,
        displayName: result.displayName,
        addedAt: result.addedAt || new Date().toISOString(),
      };
      setConnectedMailboxes(cur => [newBox, ...cur.filter(m => m.id !== newBox.id && m.email.toLowerCase() !== newBox.email.toLowerCase())]);
      setSelectedMailboxId(newBox.id);
      setGoogleAuthError('');
      setOnboardingDismissed(true);
      try { localStorage.setItem('auramail-onboarding-dismissed', 'true'); } catch {}
      setView('inbox');
      setQuotaExceeded(false);
      invalidateThreadsCache();
      notify(`Boîte ${newBox.email} connectée avec succès !`);
      setShowAddAccountModal(false);
      void syncMailbox(true, newBox.id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setGoogleAuthError(msg);
      notify(msg);
      throw err;
    }
  };

  const chooseProvider = (provider: MailProvider) => {
    if (provider === 'google') {
      handlePresetSelect('gmail');
      setMailboxDraft(c => ({ ...c, provider: 'google' }));
      setOnboardingStep('custom');
    } else if (provider === 'microsoft') {
      handlePresetSelect('outlook');
      setMailboxDraft(cur => ({ ...cur, provider: 'microsoft' }));
      setOnboardingStep('custom');
    } else {
      setOnboardingStep('custom');
    }
  };

  const finishOnboarding = () => {
    setOnboardingDismissed(true);
    try { localStorage.setItem('auramail-onboarding-dismissed', 'true'); } catch {}
    setView('inbox');
  };

  const onRemoveMailbox = (mb: ConnectedMailbox) => {
    if (mb.provider === 'google') {
      void invoke('remove_google_account', { accountId: mb.id }).catch(console.warn);
    }
    setConnectedMailboxes(cur => cur.filter(m => m.id !== mb.id));
    if (selectedMailboxId === mb.id) {
      setSelectedMailboxId(connectedMailboxes.find(m => m.id !== mb.id)?.id || '');
    }
    notify(`Compte ${mb.email} retiré.`);
  };

  const sendChat = async (presetText?: string) => {
    const text = presetText ?? chatInput;
    if (!text.trim() || chatLoading) return;
    setChatMessages(cur => [...cur, { role: 'user', text }]);
    if (!presetText) setChatInput('');
    setChatLoading(true);
    try {
      const reply = await ollama.complete(text, visibleMails);
      setChatMessages(cur => [...cur, { role: 'assistant', text: reply }]);
    } catch (err) {
      setChatMessages(cur => [
        ...cur,
        { role: 'assistant', text: `Désolé, une erreur est survenue : ${err instanceof Error ? err.message : String(err)}` },
      ]);
    } finally {
      setChatLoading(false);
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const isEditing = tag === 'input' || tag === 'textarea' || Boolean(target?.isContentEditable);

      if (e.key === 'Escape') {
        if (showCompose) {
          closeComposer();
          return;
        }
      }

      if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
        if (!isEditing && undoMail) {
          e.preventDefault();
          restoreLastMail();
          return;
        }
      }

      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        const searchInput = document.querySelector<HTMLInputElement>('.search-box input');
        searchInput?.focus();
        return;
      }

      if (isEditing) return;

      if (view === 'swipe') {
        if (e.key === 'a' || e.key === 'A' || e.key === 'ArrowLeft') {
          e.preventDefault();
          swipeAction('delete');
        } else if (e.key === 'd' || e.key === 'D' || e.key === 'ArrowRight') {
          e.preventDefault();
          swipeAction('archive');
        } else if (e.key === 's' || e.key === 'S' || e.key === 'k' || e.key === 'K' || e.key === 'ArrowUp') {
          e.preventDefault();
          swipeAction('later');
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [view, showCompose, undoMail, restoreLastMail, swipeAction]);

  const unreadCount = inboxMails.filter(m => m.unread).length;
  const priorityMails = inboxMails.filter(m => m.category === 'Urgent');
  const invoices = inboxMails.filter(m => m.category === 'Factures');
  const responseMails = inboxMails.filter(m => m.category === 'Personnel');
  const displayedViewName =
    view === 'inbox' ? folder
    : view === 'dashboard' ? 'Vue d’ensemble'
    : view === 'swipe' ? 'Nettoyage zen'
    : view === 'copilot' ? 'Aura Copilot'
    : 'Paramètres';

  if (connectedMailboxes.length === 0) {
    return (
      <OnboardingView
        themeMode={themeMode}
        onboardingStep={onboardingStep}
        setOnboardingStep={setOnboardingStep}
        connectedMailboxes={connectedMailboxes}
        mailboxDraft={mailboxDraft}
        setMailboxDraft={setMailboxDraft}
        selectedPresetId={selectedPresetId}
        googleAuthBusy={googleAuthBusy}
        googleAuthReady={googleAuthReady}
        googleAuthError={googleAuthError}
        isDesktopApp={isDesktopApp}
        chooseProvider={chooseProvider}
        handlePresetSelect={handlePresetSelect}
        handleEmailChange={handleEmailChange}
        setGoogleAuthError={setGoogleAuthError}
        saveCustomMailbox={saveCustomMailbox}
        finishOnboarding={finishOnboarding}
      />
    );
  }

  return (
    <div className={`app-shell ${isDesktopApp ? 'desktop-shell' : 'web-shell'}`}>
      <div className="app-body">
        <Sidebar
          isDesktopApp={isDesktopApp}
          isWindowMaximized={isWindowMaximized}
          setIsWindowMaximized={setIsWindowMaximized}
          themeMode={themeMode}
          view={view}
          changeView={setView}
          unreadCount={unreadCount}
          openComposer={() => openComposer()}
          activeWorkspace={activeWorkspace}
          setActiveWorkspace={setActiveWorkspace}
          folder={folder}
          setFolder={setFolder}
          inboxCount={inboxMails.length}
          customFolders={customFolders}
          gmailLabels={gmailLabels}
          mailFolders={mailFolders}
          mailsCountForFolder={f => mails.filter(m => mailFolders[m.id] === f).length}
          showNewFolder={showNewFolder}
          setShowNewFolder={setShowNewFolder}
          newFolderName={newFolderName}
          setNewFolderName={setNewFolderName}
          createFolder={e => {
            e.preventDefault();
            const name = newFolderName.trim();
            if (!name) return;
            setCustomFolders(cur => [...cur, name]);
            setNewFolderName('');
            setShowNewFolder(false);
            setFolder(name);
            notify(`Dossier « ${name} » créé.`);
          }}
          onSelectFolder={f => {
            setFolder(f);
            setView('inbox');
          }}
          currentMailbox={currentMailbox}
          connectedMailboxes={connectedMailboxes}
          selectedMailboxId={selectedMailboxId}
          setSelectedMailboxId={id => {
            setSelectedMailboxId(id);
            invalidateThreadsCache();
          }}
          showAccountSwitcher={showAccountSwitcher}
          setShowAccountSwitcher={setShowAccountSwitcher}
          notify={notify}
        />
        <main className="main-area">
          <Topbar
            currentMailbox={currentMailbox}
            activeWorkspace={activeWorkspace}
            displayedViewName={displayedViewName}
            query={query}
            setQuery={setQuery}
            onInboxClick={() => {
              setFolder('Tout le courrier');
              setView('inbox');
            }}
            onHelpClick={() => setView('copilot')}
            onBellClick={() => notify(`${unreadCount} message(s) non lu(s)`)}
            quotaExceeded={quotaExceeded}
            onDismissQuota={() => setQuotaExceeded(false)}
          />
          {view === 'inbox' && (
            <div className="inbox-layout">
              <div className="message-column">
                <div className="page-title-row">
                  <div>
                    <div className="eyebrow">MESSAGERIE</div>
                    <h1>{folder}</h1>
                    <p className="page-subtitle">
                      {mailboxLoading ? 'Chargement des conversations…' : mailboxLoadError ? mailboxLoadError : `${visibleMails.length} message(s)`}
                    </p>
                  </div>
                  <button className="round-action" onClick={() => void syncMailbox()} aria-label="Synchroniser">
                    ↻
                  </button>
                </div>
                <MailListView
                  mailViewMode={mailViewMode}
                  visibleMails={visibleMails}
                  visibleCategories={visibleCategories}
                  selectedId={selectedId}
                  setSelectedId={setSelectedId}
                  updateMail={updateMail}
                  onResetView={() => {
                    setFolder('Tout le courrier');
                    setQuery('');
                  }}
                />
              </div>
              <ReaderPanel
                selected={selected}
                selectedMailboxId={selectedMailboxId}
                gmailLabels={gmailLabels}
                customFolders={customFolders}
                showMoveMenu={showMoveMenu}
                setShowMoveMenu={setShowMoveMenu}
                archiveMail={archiveMail}
                removeMail={removeMail}
                updateMail={updateMail}
                moveMailToFolder={moveMailToFolder}
                openComposer={openComposer}
              />
            </div>
          )}
          {view === 'dashboard' && (
            <DashboardView
              inboxMails={inboxMails}
              unreadCount={unreadCount}
              priorityMails={priorityMails}
              invoices={invoices}
              responseMails={responseMails}
              userName={currentMailbox?.displayName || 'Alex'}
            />
          )}
          {view === 'swipe' && (
            <SwipeView
              swipeMail={inboxMails.find(m => m.id === selectedId) ?? inboxMails[0]}
              inboxMails={inboxMails}
              swipeAction={swipeAction}
              onNotify={notify}
            />
          )}
          {view === 'copilot' && (
            <CopilotView
              ollamaAvailable={ollama.available}
              ollamaModel={ollama.model}
              chatMessages={chatMessages}
              chatInput={chatInput}
              setChatInput={setChatInput}
              chatLoading={chatLoading}
              onSendChat={() => void sendChat()}
            />
          )}
          {view === 'settings' && (
            <SettingsView
              settingsTab={settingsTab}
              setSettingsTab={setSettingsTab}
              connectedMailboxes={connectedMailboxes}
              selectedMailboxId={selectedMailboxId}
              onAddAccount={() => {
                setGoogleAuthError('');
                setOnboardingStep('provider');
                setShowAddAccountModal(true);
              }}
              onRemoveMailbox={onRemoveMailbox}
              themeMode={themeMode}
              setThemeMode={setThemeMode}
              themePalette={themePalette}
              setThemePalettes={setThemePalettes}
            />
          )}
        </main>
      </div>
      {showAddAccountModal && (
        <div className="modal-backdrop" onClick={e => { if (e.target === e.currentTarget) setShowAddAccountModal(false); }}>
          <div className="add-account-modal" style={{ position: 'relative', width: 'min(760px, 95vw)', maxHeight: '90vh', overflowY: 'auto', background: 'var(--theme-raised, var(--surface, #fff))', borderRadius: 16, padding: '24px', boxShadow: 'var(--shadow, 0 20px 60px rgba(0,0,0,0.3))', border: '1px solid var(--theme-border, var(--line))' }}>
            <button
              type="button"
              onClick={() => setShowAddAccountModal(false)}
              style={{ position: 'absolute', top: 18, right: 18, border: 0, background: 'none', cursor: 'pointer', color: 'var(--theme-muted, #9394a5)', padding: 6, zIndex: 10 }}
              aria-label="Fermer"
            >
              <Icon name="close" size={20} />
            </button>
            <OnboardingView
              themeMode={themeMode}
              onboardingStep={onboardingStep}
              setOnboardingStep={setOnboardingStep}
              connectedMailboxes={connectedMailboxes}
              mailboxDraft={mailboxDraft}
              setMailboxDraft={setMailboxDraft}
              selectedPresetId={selectedPresetId}
              googleAuthBusy={googleAuthBusy}
              googleAuthReady={googleAuthReady}
              googleAuthError={googleAuthError}
              isDesktopApp={isDesktopApp}
              chooseProvider={chooseProvider}
              handlePresetSelect={handlePresetSelect}
              handleEmailChange={handleEmailChange}
              setGoogleAuthError={setGoogleAuthError}
              saveCustomMailbox={saveCustomMailbox}
              finishOnboarding={() => setShowAddAccountModal(false)}
            />
          </div>
        </div>
      )}
      <ComposerModal
        show={showCompose}
        onClose={closeComposer}
        onSend={sendMessage}
        onSaveDraft={saveDraft}
        initialTo={composeInitialTo}
        initialSubject={composeInitialSubject}
        initialBody={composeInitialBody}
        saving={composeSaving}
        error={composeError}
      />
      {toast && <div className="toast-notification"><span>{toast}</span>{undoMail && <button type="button" onClick={restoreLastMail} style={{marginLeft:8,textDecoration:"underline",background:"none",border:0,color:"inherit",cursor:"pointer"}}>Annuler</button>}</div>}
    </div>
  );
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(<App />);
}
