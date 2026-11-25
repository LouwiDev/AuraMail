// patched by patch_lot3_fe
import { Icon } from './coolicons';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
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
  type ImapFolder,
  type GmailDraft,
  type GmailUndoAction,
  type MailCategory,
  type MailViewMode,
  type View,
  type MailProvider,
  type ConnectedMailbox,
  type MailboxDraft,
  type OutgoingAttachment,
  type SmartSearchResult,
  type SmartSearchFilter,
  firstEmailAddress,
  formatDraftUpdatedAt,
  bentoCategories,
  readMailViewMode,
  mailIdFromThread,
  toMail,
  type SyncSettings,
  DEFAULT_SYNC_SETTINGS,
} from './types';
import {
  MAIL_PRESETS,
  detectPresetFromEmail,
} from './presets';
import {
  getThreadsCacheKey,
  getCachedThreads,
  setCachedThreads,
  patchCachedThread,
  invalidateThreadsCache,
  inFlightThreads,
  inFlightSyncs,
  inFlightDrafts,
  inFlightLabels,
} from './cache';
import { Topbar } from './components/Topbar';
import { Sidebar } from './components/Sidebar';
import { ComposerModal } from './components/ComposerModal';
import { ReaderPanel } from './components/ReaderPanel';
import { MailListView } from './components/MailListView';
import { OnboardingView } from './components/OnboardingView';
import { DashboardView, SwipeView, CopilotView } from './components/AppViews';
import { SettingsView } from './components/FigmaSettingsView';
import { ContactsView } from './components/ContactsView';
import { HomeBriefingView } from './components/HomeBriefingView';

const EMPTY_GMAIL_LABELS: GmailLabel[] = [];
const EMPTY_IMAP_FOLDERS: ImapFolder[] = [];

function playNotificationSound() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.35);
  } catch (e) {
    console.warn('Audio chime unavailable:', e);
  }
}

function sendDesktopNotification(title: string, body: string) {
  try {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(title, {
        body,
        icon: '/favicon.ico',
      });
    }
  } catch (e) {
    console.warn('Notification unavailable:', e);
  }
}

function App() {
  const [isDesktopApp, setIsDesktopApp] = useState(false);
  const [authBusy] = useState(false);
  const [authReady] = useState(false);
  const [authError, setAuthError] = useState('');
  const [quotaExceeded, setQuotaExceeded] = useState(false);

  const [connectedMailboxes, setConnectedMailboxes] = useState<ConnectedMailbox[]>(() => {
    try {
      const val: unknown = JSON.parse(localStorage.getItem('auramail-mailboxes') ?? '[]');
      const parsed = Array.isArray(val)
        ? val.filter(
            (mb): mb is ConnectedMailbox =>
              typeof mb === 'object' && mb !== null && typeof (mb as ConnectedMailbox).id === 'string'
          )
        : [];
      if (parsed.length > 0) return parsed;
      return [];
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

  const [mails, setMails] = useState<Mail[]>([]);
  const [sentMails, setSentMails] = useState<Mail[]>([]);
  const [selectedMailboxId, setSelectedMailboxId] = useState('');
  const [mailboxLoadError, setMailboxLoadError] = useState('');
  const [mailboxLoading, setMailboxLoading] = useState(false);
  const [mailboxSyncing, setMailboxSyncing] = useState(false);
  const autoSyncedMailboxRef = useRef('');
  const [nextMailPageToken, setNextMailPageToken] = useState<string | null>(null);
  const [gmailLabelsByAccount, setGmailLabelsByAccount] = useState<Record<string, GmailLabel[]>>({});
  const [imapFoldersByAccount, setImapFoldersByAccount] = useState<Record<string, ImapFolder[]>>({});

  const [composeSaving, setComposeSaving] = useState(false);
  const [composeError, setComposeError] = useState('');
  const [composeDraftId, setComposeDraftId] = useState<string | null>(null);
  const [replyToMessageId, setReplyToMessageId] = useState<string | null>(null);
  const [replyThreadId, setReplyThreadId] = useState<string | null>(null);
  const [composeInitialTo, setComposeInitialTo] = useState('');
  const [composeInitialSubject, setComposeInitialSubject] = useState('');
  const [composeInitialBody, setComposeInitialBody] = useState('');
  const [composeInitialCc, setComposeInitialCc] = useState<string | undefined>(undefined);
  const [composeInitialBcc, setComposeInitialBcc] = useState<string | undefined>(undefined);
  const [composeInitialAttachments, setComposeInitialAttachments] = useState<OutgoingAttachment[]>([]);
  const [composeInitialBodyHtml, setComposeInitialBodyHtml] = useState<string | undefined>(undefined);

  const [view, setView] = useState<View>(() => {
    try {
      const p = new URLSearchParams(window.location.search).get('view');
      if (p === 'settings') return 'settings';
    } catch {}
    return 'home';
  });
  const [selectedId, setSelectedId] = useState(-1);
  const [folder, setFolder] = useState('Tout le courrier');
  const [mailViewMode, setMailViewMode] = useState<MailViewMode>(readMailViewMode);
  const [readerExpanded, setReaderExpanded] = useState(false);
  const [readerPanelWidth, setReaderPanelWidth] = useState<number | null>(null);
  const inboxLayoutRef = useRef<HTMLDivElement>(null);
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
  const [smartSearchActive, setSmartSearchActive] = useState(true);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [smartSearchFilter, setSmartSearchFilter] = useState<SmartSearchFilter | null>(null);
  const [showCompose, setShowCompose] = useState(false);
  const [toast, setToast] = useState('');
  const [_drafts, setDrafts] = useState<GmailDraft[]>([]);
  const [folderCounts, setFolderCounts] = useState<Record<string, number>>({});
  const [totalFolderCount, setTotalFolderCount] = useState<number | null>(null);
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

  const [syncSettings, setSyncSettings] = useState<SyncSettings>(() => {
    try {
      const saved = localStorage.getItem('auramail-sync-settings');
      if (saved) return { ...DEFAULT_SYNC_SETTINGS, ...JSON.parse(saved) };
    } catch {}
    return DEFAULT_SYNC_SETTINGS;
  });

  const [lastSyncTime, setLastSyncTime] = useState<string>(() =>
    new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
  );

  const updateSyncSettings = (patch: Partial<SyncSettings>) => {
    setSyncSettings(prev => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem('auramail-sync-settings', JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  useEffect(() => {
    if (syncSettings.notificationsEnabled && 'Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }
  }, [syncSettings.notificationsEnabled]);

  const currentMailbox = selectedMailboxId === 'ALL_ACCOUNTS' ? { id: 'ALL_ACCOUNTS', provider: 'custom' as const, email: 'Boîte unifiée', displayName: 'Toutes les boîtes', addedAt: '' } : connectedMailboxes.find(m => m.id === selectedMailboxId);
  const gmailLabels = gmailLabelsByAccount[selectedMailboxId] ?? EMPTY_GMAIL_LABELS;
  const imapFolders = imapFoldersByAccount[selectedMailboxId] ?? EMPTY_IMAP_FOLDERS;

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
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        openComposer();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = themeMode;
    document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.setAttribute('href', `/icons/icon-${themeMode}.svg`);
    root.style.colorScheme = themeMode;
    root.style.color = themePalette.text;
    root.style.backgroundColor = themeMode === 'dark' ? '#0f1015' : '#EBECEF';
    root.style.setProperty('--bg-window', themeMode === 'dark' ? '#0f1015' : '#EBECEF');
    root.style.setProperty('--bg-sidebar', themePalette.surface);
    root.style.setProperty('--bg-main', themePalette.background);
    root.style.setProperty('--bg-card', themePalette.raised);
    root.style.setProperty('--border', themePalette.border);
    root.style.setProperty('--primary', themePalette.accent);
    root.style.setProperty('--primary-hover', '#5046E5');
    root.style.setProperty('--primary-compose', '#5B50E5');
    root.style.setProperty('--text-primary', themePalette.text);
    root.style.setProperty('--text-secondary', themePalette.muted);
    root.style.setProperty('--text-muted', themeMode === 'dark' ? '#6b7280' : '#9CA3AF');
    root.style.setProperty('--badge-bg', themeMode === 'dark' ? 'rgba(99, 91, 255, 0.2)' : '#EDE9FE');
    root.style.setProperty('--badge-text', themeMode === 'dark' ? '#c4b5fd' : '#6D28D9');
    root.style.setProperty('--status-online', '#10B981');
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
      localStorage.setItem('auramail-theme-palettes-v2', JSON.stringify(themePalettes));
    } catch {}
  }, [themeMode, themePalette, themePalettes]);


  useEffect(() => {
    if ((window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__) {
      setIsDesktopApp(true);
    }
  }, []);

  useEffect(() => {
    if (!isDesktopApp) return;
    let active = true;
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
    };
  }, [isDesktopApp]);

  useEffect(() => {
    if (!isDesktopApp || !selectedMailboxId) return;
    const mailboxId = selectedMailboxId;
    if (Object.hasOwn(gmailLabelsByAccount, mailboxId) && Object.hasOwn(imapFoldersByAccount, mailboxId)) return;
    let active = true;
    const fetchLabels = async (): Promise<GmailLabel[]> => {
      if (inFlightLabels.has(mailboxId)) return inFlightLabels.get(mailboxId) as Promise<GmailLabel[]>;
      const promise = invoke<GmailLabel[]>('gmail_list_labels', { accountId: mailboxId }).finally(() => {
        if (inFlightLabels.get(mailboxId) === promise) inFlightLabels.delete(mailboxId);
      });
      inFlightLabels.set(mailboxId, promise);
      return promise;
    };

    const folderKey = `folders:${mailboxId}`;
    const fetchFolders = async () => {
      if (inFlightLabels.has(folderKey)) return inFlightLabels.get(folderKey) as Promise<ImapFolder[]>;
      const promise = invoke<ImapFolder[]>('gmail_list_folders', { accountId: mailboxId }).finally(() => {
        if (inFlightLabels.get(folderKey) === promise) inFlightLabels.delete(folderKey);
      });
      inFlightLabels.set(folderKey, promise);
      return promise;
    };
    void Promise.allSettled([fetchLabels(), fetchFolders()]).then(([labelsResult, foldersResult]) => {
      if (!active) return;
      if (labelsResult.status === 'fulfilled' && labelsResult.value) {
        setGmailLabelsByAccount(current => ({ ...current, [mailboxId]: labelsResult.value }));
      } else if (labelsResult.status === 'rejected') {
        console.warn('Erreur libellés Gmail:', labelsResult.reason);
      }
      if (foldersResult.status === 'fulfilled' && foldersResult.value) {
        setImapFoldersByAccount(current => ({ ...current, [mailboxId]: foldersResult.value }));
      } else if (foldersResult.status === 'rejected') {
        console.warn('Erreur dossiers IMAP:', foldersResult.reason);
      }
    });

    return () => {
      active = false;
    };
  }, [isDesktopApp, selectedMailboxId, currentMailbox?.provider, gmailLabelsByAccount, imapFoldersByAccount]);

  useEffect(() => {
    if (!isDesktopApp || !selectedMailboxId) {
      setDrafts([]);
      return;
    }
    const mailboxId = selectedMailboxId;
    setDrafts([]);
    let active = true;
    const fetchDrafts = async (): Promise<GmailDraft[]> => {
      if (inFlightDrafts.has(mailboxId)) return inFlightDrafts.get(mailboxId) as Promise<GmailDraft[]>;
      const promise = invoke<GmailDraft[]>('gmail_list_drafts', { accountId: mailboxId }).finally(() => {
        if (inFlightDrafts.get(mailboxId) === promise) inFlightDrafts.delete(mailboxId);
      });
      inFlightDrafts.set(mailboxId, promise);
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
      setFolderCounts({});
      return;
    }
    let cancelled = false;
    invoke<Record<string, number>>('gmail_folder_counts', { accountId: selectedMailboxId })
      .then(counts => {
        if (!cancelled && counts) setFolderCounts(counts);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isDesktopApp, selectedMailboxId, folder, mails, sentMails, mailboxBin, _drafts]);

  useLayoutEffect(() => {
    if (!isDesktopApp || !selectedMailboxId) {
      setMails([]);
      setSentMails([]);
      setNextMailPageToken(null);
      setTotalFolderCount(null);
      setMailboxLoadError('');
      setMailboxLoading(false);
      setMailboxSyncing(false);
      return;
    }

    let active = true;
    let syncCompleted = false;
    setMailboxSyncing(false);
    const actualImapFolder = imapFolders.find(item => item.name === folder);
    const customLabel = gmailLabels.find(l => l.name === folder);
    const isBuiltInSystem = [
      'Boîte de réception',
      'INBOX',
      'Tout le courrier',
      'Non lus',
      'Favoris',
      'Archivés',
      'Envoyés',
      'Corbeille',
      'Brouillons',
      'Spam',
    ].includes(folder);
    const systemFolder = isBuiltInSystem
      ? folder
      : actualImapFolder?.name ?? (folder || 'Tout le courrier');
    const labelId = actualImapFolder?.id ?? customLabel?.id ?? null;
    const cacheKey = getThreadsCacheKey(selectedMailboxId, customLabel ? 'Tous' : systemFolder, debouncedQuery, null, labelId);

    const cached = getCachedThreads<GmailThreadPage>(cacheKey);
    if (cached) {
      const mapped = cached.threads.map(t => toMail(t, selectedMailboxId));
      if (folder === 'Envoyés') setSentMails(mapped);
      else setMails(mapped);
      setNextMailPageToken(cached.nextPageToken);
      setTotalFolderCount(cached.resultSizeEstimate ?? mapped.length);
      setSelectedId(current => cached.threads.some((thread: GmailThread) => mailIdFromThread(thread.id) === current)
        ? current
        : cached.threads.length ? mailIdFromThread(cached.threads[0].id) : -1);
      setMailboxLoading(false);
      setMailboxLoadError('');
    } else {
      setMailboxLoading(true);
      setMailboxLoadError('');
      setTotalFolderCount(null);
      if (folder === 'Envoyés') setSentMails([]);
      else setMails([]);
    }

    const mailboxId = selectedMailboxId;
    const isAiSearch = smartSearchActive || debouncedQuery.toLowerCase().startsWith('ia:');
    const cleanSearchQuery = debouncedQuery.replace(/^ia:\s*/i, '').trim();

    if (isAiSearch && cleanSearchQuery) {
      void invoke<SmartSearchResult[]>('ai_smart_search', {
        accountId: mailboxId,
        query: cleanSearchQuery,
        limit: 100,
      }).then(results => {
        if (!active) return;
        const mapped: Mail[] = results.map(r => ({
          id: mailIdFromThread(r.threadId),
          threadId: r.threadId,
          messageId: r.id,
          sender: r.sender,
          email: r.fromAddress,
          subject: r.subject,
          preview: r.snippet,
          body: r.snippet,
          category: (r.category as MailCategory) || 'Personnel',
          time: r.date ? new Date(r.date).toLocaleString('fr-FR') : '',
          initials: r.sender.slice(0, 2).toUpperCase(),
          color: '#d9d2ed',
          unread: !r.isRead,
          starred: false,
          status: 'inbox',
          accountId: mailboxId,
          hasAttachments: r.hasAttachments,
          attachments: [],
          conversation: [],
        }));
        setMails(mapped);
        setTotalFolderCount(mapped.length);
        setSelectedId(mapped.length > 0 ? mapped[0].id : -1);
        setMailboxLoading(false);
      }).catch(err => {
        if (active) setMailboxLoadError(typeof err === 'string' ? err : 'Erreur recherche IA');
      });

      void invoke<SmartSearchFilter>('ai_parse_search_query', { query: cleanSearchQuery })
        .then(f => {
          if (active) setSmartSearchFilter(f);
        })
        .catch(() => {});

      return () => {
        active = false;
      };
    } else {
      if (!cleanSearchQuery) {
        setSmartSearchFilter(null);
      }
    }

    const readCachedThreads = () => {
      let request = inFlightThreads.get(cacheKey) as Promise<GmailThreadPage> | undefined;
      if (!request) {
        const databaseRead = invoke<GmailThreadPage>('gmail_list_threads', {
          accountId: mailboxId,
          folder: systemFolder,
          query: debouncedQuery,
          pageToken: null,
          labelId,
        });
        request = databaseRead.finally(() => {
          if (inFlightThreads.get(cacheKey) === request) inFlightThreads.delete(cacheKey);
        });
        inFlightThreads.set(cacheKey, request);
      }
      return request;
    };
    const showPage = (page: GmailThreadPage) => {
      setCachedThreads(cacheKey, page);
      if (!active) return;
      const mapped = page.threads.map(thread => toMail(thread, mailboxId));
      if (folder === 'Envoyés') setSentMails(mapped);
      else setMails(mapped);
      setNextMailPageToken(page.nextPageToken);
      setTotalFolderCount(page.resultSizeEstimate ?? mapped.length);
      setSelectedId(current => page.threads.some(thread => mailIdFromThread(thread.id) === current)
        ? current
        : page.threads.length ? mailIdFromThread(page.threads[0].id) : -1);
      setQuotaExceeded(false);
    };

    void readCachedThreads()
      .then(page => {
        if (!syncCompleted) showPage(page);
      })
      .catch(error => {
        if (!active) return;
        const msg = typeof error === 'string' ? error : 'Impossible de lire les messages en cache.';
        setMailboxLoadError(msg);
      })
      .finally(() => {
        if (active) setMailboxLoading(false);
      });

    const syncKey = `${mailboxId}::${systemFolder}`;
    if (autoSyncedMailboxRef.current === syncKey) {
      return () => {
        active = false;
      };
    }
    let syncRequest = inFlightSyncs.get(syncKey);
    if (!syncRequest) {
      const request = invoke<number>('gmail_sync_folder', { accountId: mailboxId, folder: systemFolder });
      syncRequest = request.finally(() => {
        if (inFlightSyncs.get(syncKey) === syncRequest) inFlightSyncs.delete(syncKey);
      });
      inFlightSyncs.set(syncKey, syncRequest);
    }
    setMailboxSyncing(true);
    void syncRequest
      .then(async () => {
        syncCompleted = true;
        autoSyncedMailboxRef.current = syncKey;
        const refreshedPage = await invoke<GmailThreadPage>('gmail_list_threads', {
          accountId: mailboxId,
          folder: systemFolder,
          query: debouncedQuery,
          pageToken: null,
          labelId,
        });
        showPage(refreshedPage);
        if (active) setMailboxLoadError('');
      })
      .catch(error => {
        if (autoSyncedMailboxRef.current === syncKey) autoSyncedMailboxRef.current = '';
        if (!active) return;
        const message = typeof error === 'string' ? error : 'Échec de la synchronisation en arrière-plan.';
        if (message.includes('Quota exceeded') || message.includes('403') || message.includes('Units per minute')) {
          setQuotaExceeded(true);
        }
        setMailboxLoadError(`Synchronisation en arrière-plan : ${message}`);
      })
      .finally(() => {
        if (active) setMailboxSyncing(false);
      });

    return () => {
      active = false;
    };
  }, [isDesktopApp, selectedMailboxId, folder, debouncedQuery, imapFolders, smartSearchActive]);


  const syncMailbox = async (reset = true, overrideAccountId?: string) => {
    const accId = overrideAccountId || selectedMailboxId;
    const folderAtStart = folder;
    const queryAtStart = debouncedQuery;
    const isStillCurrentView = () => accId === selectedMailboxId && folderAtStart === folder && queryAtStart === debouncedQuery;
    if (!isDesktopApp || !accId) {
      notify('Boîte synchronisée.');
      return;
    }
    setMailboxLoadError('');

    try {
      const actualImapFolder = imapFolders.find(item => item.name === folderAtStart);
      const customLabel = gmailLabels.find(l => l.name === folderAtStart);
      const isBuiltInSystem = [
        'Boîte de réception',
        'INBOX',
        'Tout le courrier',
        'Non lus',
        'Favoris',
        'Archivés',
        'Envoyés',
        'Corbeille',
        'Brouillons',
        'Spam',
      ].includes(folderAtStart);
      const systemFolder = isBuiltInSystem
        ? folderAtStart
        : actualImapFolder?.name ?? (folderAtStart || 'Tout le courrier');
      const labelId = actualImapFolder?.id ?? customLabel?.id ?? null;
      const cacheKey = getThreadsCacheKey(accId, customLabel ? 'Tous' : systemFolder, queryAtStart, null, labelId);
      const syncKey = `${accId}::${systemFolder}`;
      let syncRequest = inFlightSyncs.get(syncKey);
      if (!syncRequest) {
        const request = invoke<number>('gmail_sync_folder', { accountId: accId, folder: systemFolder });
        syncRequest = request.finally(() => {
          if (inFlightSyncs.get(syncKey) === syncRequest) inFlightSyncs.delete(syncKey);
        });
        inFlightSyncs.set(syncKey, syncRequest);
      }
      setMailboxSyncing(true);
      await syncRequest;
      const page = await invoke<GmailThreadPage>('gmail_list_threads', {
        accountId: accId,
        folder: systemFolder,
        query: queryAtStart,
        pageToken: reset ? null : nextMailPageToken,
        labelId,
      });
      setCachedThreads(cacheKey, page);

      if (!isStillCurrentView()) return;

      const mapped = page.threads.map((t: GmailThread) => toMail(t, accId));
      if (folderAtStart === 'Envoyés') setSentMails(cur => (reset ? mapped : [...cur, ...mapped]));
      else setMails(cur => (reset ? mapped : [...cur, ...mapped]));
      setNextMailPageToken(page.nextPageToken);
      setTotalFolderCount(page.resultSizeEstimate ?? mapped.length);

      if (mapped.length) setSelectedId(mapped[0].id);
      setQuotaExceeded(false);
      setLastSyncTime(new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }));
      notify(`${page.threads.length} conversations synchronisées.`);

      if (syncSettings.notificationsEnabled && mapped.length > 0) {
        const unreadList = mapped.filter(m => m.unread);
        if (unreadList.length > 0) {
          const urgentList = unreadList.filter(m => m.category === 'Urgent');
          if (!syncSettings.notifyOnlyUrgent || urgentList.length > 0) {
            const count = syncSettings.notifyOnlyUrgent ? urgentList.length : unreadList.length;
            const top = urgentList[0] || unreadList[0];
            const sender = top.sender || top.email || 'Expéditeur';
            sendDesktopNotification(
              `AuraMail · ${count} message(s) ${urgentList.length > 0 ? 'urgent(s)' : 'non lu(s)'}`,
              `De ${sender} : ${top.subject}`
            );
            if (syncSettings.notificationSound) {
              playNotificationSound();
            }
          }
        }
      }
    } catch (error) {
      const message = typeof error === 'string' ? error : 'Échec de synchronisation.';
      if (isStillCurrentView()) {
        if (message.includes('Quota exceeded') || message.includes('403')) setQuotaExceeded(true);
        setMailboxLoadError(message);
        notify(message);
      }
    } finally {
      if (isStillCurrentView()) {
        setMailboxSyncing(false);
      }
    }
  };
  const loadMoreMails = () => void syncMailbox(false);

  useEffect(() => {
    if (!isDesktopApp || !selectedMailboxId || syncSettings.syncIntervalMinutes <= 0) return;
    const intervalMs = syncSettings.syncIntervalMinutes * 60 * 1000;
    const timer = setInterval(() => {
      void (async () => {
        try {
          await syncMailbox(true);
        } catch {}
      })();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [isDesktopApp, selectedMailboxId, syncSettings.syncIntervalMinutes]);

  useEffect(() => {
    if (!isDesktopApp || !selectedMailboxId) return;

    // Start background IMAP IDLE push listener
    invoke('gmail_start_idle', { accountId: selectedMailboxId }).catch(() => {});

    let unlistenFn: (() => void) | undefined;
    listen<{ accountId: string; folder: string }>('imap-new-mail', event => {
      if (event.payload?.accountId === selectedMailboxId) {
        void (async () => {
          try {
            await syncMailbox(true);
          } catch {}
        })();
      }
    }).then(fn => {
      unlistenFn = fn;
    }).catch(() => {});

    return () => {
      if (unlistenFn) unlistenFn();
    };
  }, [isDesktopApp, selectedMailboxId]);


  const updateMail = (id: number, patch: Partial<Mail>) => {
    const target = [...mails, ...sentMails, ...localDraftMails, ...mailboxBin].find(m => m.id === id);
    if (!target) return;

    const apply = (m: Mail) => (m.id === id ? { ...m, ...patch } : m);
    setMails(cur => cur.map(apply));
    setSentMails(cur => cur.map(apply));
    setMailboxBin(cur => cur.map(apply));
    if (target.threadId && target.accountId) {
      patchCachedThread(target.accountId, target.threadId, {
        ...(patch.unread !== undefined ? { unread: patch.unread } : {}),
        ...(patch.starred !== undefined ? { starred: patch.starred } : {}),
        ...(patch.category !== undefined ? { category: patch.category } : {}),
      });
    }

    if (target.threadId && target.accountId) {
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
          patchCachedThread(target.accountId!, target.threadId!, {
            unread: Boolean(target.unread),
            starred: Boolean(target.starred),
            ...(patch.category !== undefined ? { category: patch.category } : {}),
          });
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

    if (mail.threadId && mail.accountId) {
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
    const draftTarget = _drafts.find(d => mailIdFromThread(`draft:${d.id}`) === id);
    if (draftTarget) {
      setDrafts(cur => cur.filter(d => d.id !== draftTarget.id));
      notify('Brouillon supprimé.');
      if (selectedMailboxId) {
        void invoke('gmail_delete_draft', { accountId: selectedMailboxId, draftId: draftTarget.id }).catch(() => {});
      }
      return;
    }

    const removed = [...mails, ...sentMails, ...mailboxBin].find(m => m.id === id);
    if (!removed) return;

    const prev = [...mails];
    const prevSent = [...sentMails];
    const prevBin = [...mailboxBin];
    const isTrash = removed.labelIds?.includes('TRASH') || removed.status === 'trash';
    const action: GmailUndoAction = isTrash ? 'restore' : 'trash';
    setUndoMail({ ...removed, undoAction: action });

    if (action === 'trash') {
      const trashed = {
        ...removed,
        status: 'trash' as const,
        labelIds: [...new Set([...(removed.labelIds ?? []).filter(label => label !== 'INBOX' && label !== 'SENT'), 'TRASH'])],
      };
      setMails(cur => cur.filter(m => m.id !== id));
      setSentMails(cur => cur.filter(m => m.id !== id));
      setMailboxBin(cur => [trashed, ...cur.filter(m => m.id !== id)]);
    } else {
      const restored = {
        ...removed,
        status: 'inbox' as const,
        labelIds: [...new Set([...(removed.labelIds ?? []).filter(label => label !== 'TRASH'), 'INBOX'])],
      };
      setMailboxBin(cur => cur.filter(m => m.id !== id));
      setMails(cur => [restored, ...cur.filter(m => m.id !== id)]);
    }

    notify(action === 'restore' ? 'Conversation restaurée.' : message);

    if (removed.threadId && removed.accountId) {
      void invoke('gmail_update_thread', {
        accountId: removed.accountId,
        threadId: removed.threadId,
        action,
        labelId: null,
      }).then(() => {
        if (removed.accountId) invalidateThreadsCache(removed.accountId);
      }).catch(err => {
        setMails(prev);
        setSentMails(prevSent);
        setMailboxBin(prevBin);
        if (removed.accountId) invalidateThreadsCache(removed.accountId);
        setUndoMail(null);
        notify(typeof err === 'string' ? err : 'Erreur corbeille.');
      });
    }
  };

  const restoreMail = (id: number) => {
    const target = [...mails, ...sentMails, ...mailboxBin].find(m => m.id === id);
    if (!target) return;
    const restored = {
      ...target,
      status: 'inbox' as const,
      labelIds: [...new Set([...(target.labelIds ?? []).filter(l => l !== 'TRASH' && l !== 'ARCHIVE'), 'INBOX'])],
    };
    setMailboxBin(cur => cur.filter(m => m.id !== id));
    setMails(cur => [restored, ...cur.filter(m => m.id !== id)]);
    notify('Conversation restaurée.');
    if (target.threadId && target.accountId) {
      void invoke('gmail_update_thread', { accountId: target.accountId, threadId: target.threadId, action: 'restore', labelId: null }).then(() => {
        if (target.accountId) invalidateThreadsCache(target.accountId);
      }).catch(err => notify(typeof err === 'string' ? err : 'Erreur restauration.'));
    }
  };

  const deleteMailPermanently = (id: number) => {
    const draftTarget = _drafts.find(d => mailIdFromThread(`draft:${d.id}`) === id);
    if (draftTarget) {
      setDrafts(cur => cur.filter(d => d.id !== draftTarget.id));
      notify('Brouillon supprimé définitivement.');
      if (selectedMailboxId) {
        void invoke('gmail_delete_draft', { accountId: selectedMailboxId, draftId: draftTarget.id }).catch(() => {});
      }
      return;
    }
    const target = [...mails, ...sentMails, ...mailboxBin].find(m => m.id === id);
    if (!target) return;
    setMailboxBin(cur => cur.filter(m => m.id !== id));
    setMails(cur => cur.filter(m => m.id !== id));
    setSentMails(cur => cur.filter(m => m.id !== id));
    notify('Message supprimé définitivement.');
    if (target.threadId && target.accountId) {
      void invoke('gmail_update_thread', { accountId: target.accountId, threadId: target.threadId, action: 'permanent_delete', labelId: null }).then(() => {
        if (target.accountId) invalidateThreadsCache(target.accountId);
      }).catch(err => notify(typeof err === 'string' ? err : 'Erreur suppression définitive.'));
    }
  };

    const renameFolder = async (oldName: string, newName: string) => {
    const cleanNew = newName.trim();
    if (!cleanNew || cleanNew === oldName) return;
    setCustomFolders(cur => cur.map(f => (f === oldName ? cleanNew : f)));
    if (folder === oldName) setFolder(cleanNew);
    if (selectedMailboxId && selectedMailboxId !== 'ALL_ACCOUNTS' && selectedMailboxId !== 'UNIFIED') {
      try {
        await invoke('gmail_rename_folder', { accountId: selectedMailboxId, oldName, newName: cleanNew });
        notify(`Dossier « ${oldName} » renommé en « ${cleanNew} »`);
      } catch (err) {
        notify(typeof err === 'string' ? err : 'Erreur renommage dossier');
      }
    } else {
      notify(`Dossier « ${oldName} » renommé en « ${cleanNew} »`);
    }
  };

  const deleteFolder = async (name: string) => {
    setCustomFolders(cur => cur.filter(f => f !== name));
    if (folder === name) setFolder('Boîte de réception');
    if (selectedMailboxId && selectedMailboxId !== 'ALL_ACCOUNTS' && selectedMailboxId !== 'UNIFIED') {
      try {
        await invoke('gmail_delete_folder', { accountId: selectedMailboxId, name });
        notify(`Dossier « ${name} » supprimé`);
      } catch (err) {
        notify(typeof err === 'string' ? err : 'Erreur suppression dossier');
      }
    } else {
      notify(`Dossier « ${name} » supprimé`);
    }
  };

  const markAsSpam = (id: number) => {
    const target = [...mails, ...sentMails, ...mailboxBin].find(m => m.id === id);
    if (!target) return;
    const isSpam = folder === 'Spam' || target.status === 'spam' || target.labelIds?.includes('SPAM');
    const action = isSpam ? 'unspam' : 'spam';
    if (action === 'spam') {
      setMails(cur => cur.filter(m => m.id !== id));
      notify('Message signalé comme spam.');
    } else {
      const restored = {
        ...target,
        status: 'inbox' as const,
        labelIds: [...new Set([...(target.labelIds ?? []).filter(l => l !== 'SPAM'), 'INBOX'])],
      };
      setMails(cur => [restored, ...cur.filter(m => m.id !== id)]);
      notify('Message déplacé vers la boîte de réception.');
    }
    if (target.threadId && target.accountId) {
      void invoke('gmail_update_thread', {
        accountId: target.accountId,
        threadId: target.threadId,
        action,
        labelId: null,
      }).then(() => {
        if (target.accountId) invalidateThreadsCache(target.accountId);
      }).catch(err => notify(typeof err === 'string' ? err : 'Erreur mise à jour spam.'));
    }
  };

  const emptyTrash = () => {
    setMailboxBin([]);
    setMails(cur => cur.filter(m => !m.labelIds?.includes('TRASH') && m.status !== 'trash'));
    notify('Corbeille vidée.');
    if (selectedMailboxId) {
      void invoke('gmail_update_thread', { accountId: selectedMailboxId, threadId: '', action: 'empty_trash', labelId: null }).then(() => {
        invalidateThreadsCache(selectedMailboxId);
      }).catch(err => notify(typeof err === 'string' ? err : 'Erreur vidage corbeille.'));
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

    if (target.threadId && target.accountId) {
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
    const destinationFolder = imapFolders.find(item => item.name === destination);
    setShowMoveMenu(false);

    if (!mail?.threadId || !mail.accountId || !destinationFolder) {
      setMailFolders(cur => ({ ...cur, [id]: destination }));
      setFolder(destination);
      setSelectedId(id);
      setView('inbox');
      notify(`Message déplacé dans « ${destination} »`);
      return;
    }

    void invoke('gmail_update_thread', {
      accountId: mail.accountId,
      threadId: mail.threadId,
      action: 'move',
      labelId: destinationFolder.id,
    }).then(() => {
      if (mail.accountId) invalidateThreadsCache(mail.accountId);
      setFolder(destination);
      setSelectedId(id);
      setView('inbox');
      notify(`Message déplacé dans « ${destination} »`);
    }).catch(err => notify(typeof err === 'string' ? err : 'Erreur déplacement.'));
  };

  const swipeAction = (action: 'archive' | 'delete' | 'later', tag?: string, mailId?: number) => {
    const target = (mailId !== undefined ? inboxMails.find(m => m.id === mailId) : undefined)
      ?? inboxMails.find(m => m.id === selectedId)
      ?? inboxMails[0];
    if (!target) return;

    if (action === 'archive') archiveMail(target.id);
    else if (action === 'delete') removeMail(target.id, 'Message supprimé · ⌘ Z');
    else {
      const finalCategory = (tag && tag.trim().length > 0 ? tag.trim() : 'Urgent') as MailCategory;
      setMails(cur => cur.map(m => (m.id === target.id ? { ...m, category: finalCategory, unread: false } : m)));
      notify(`Reclassé en #${finalCategory}`);
    }
    const remaining = inboxMails.filter(m => m.id !== target.id);
    setSelectedId(remaining[0]?.id ?? -1);
  };

  const handleResetAllTags = useCallback((accountId?: string) => {
    if (accountId) {
      invalidateThreadsCache(accountId);
    } else {
      invalidateThreadsCache();
    }
    setMails(cur =>
      cur.map(m => (!accountId || m.accountId === accountId ? { ...m, category: 'Personnel' as MailCategory } : m))
    );
  }, []);

  const localDraftMails: Mail[] = useMemo(
    () =>
      _drafts.map(d => ({
        id: mailIdFromThread(`draft:${d.id}`),
        draftId: d.id,
        threadId: `draft:${d.id}`,
        sender: 'Brouillon',
        email: d.to || '(Aucun destinataire)',
        to: d.to,
        cc: d.cc,
        bcc: d.bcc,
        subject: d.subject || '(Sans objet)',
        preview: d.body.slice(0, 140) || 'Brouillon en cours de rédaction…',
        body: d.body,
        bodyHtml: d.bodyHtml,
        category: 'Personnel',
        time: formatDraftUpdatedAt(d.updatedAt),
        initials: 'BR',
        color: '#e5d8cf',
        unread: false,
        starred: false,
        status: 'draft',
        accountId: selectedMailboxId,
        internalDate: d.updatedAt,
        labelIds: ['DRAFT'],
        hasAttachments: Boolean(d.attachments && d.attachments.length > 0),
      })),
    [_drafts, selectedMailboxId]
  );

  const inboxMails = mails.filter(m =>
    selectedMailboxId
      ? m.status !== 'trash' && m.status !== 'spam' && m.status !== 'archive' && (m.labelIds?.includes('INBOX') || (m.imapFolder ?? '').toLowerCase() === 'inbox' || folder === 'Boîte de réception' || folder === 'INBOX' || folder === 'Tout le courrier')
      : !m.status || m.status === 'inbox'
  );
  const visibleSentMails = selectedMailboxId
    ? [...sentMails, ...mails.filter(m => m.labelIds?.includes('SENT') && !sentMails.some(s => s.id === m.id))]
    : sentMails.filter(m => m.status === 'sent');
  const trashMails = selectedMailboxId
    ? [
        ...mailboxBin.filter(mail => mail.accountId === selectedMailboxId && !mails.some(cached => cached.id === mail.id)),
        ...mails.filter(mail => mail.labelIds?.includes('TRASH') || mail.status === 'trash'),
      ]
    : mailboxBin;
  const archivedMails = selectedMailboxId
    ? mails.filter(m => m.status === 'archive' || m.labelIds?.includes('ARCHIVED') || (m.labelIds?.includes('INBOX') === false && !m.labelIds?.includes('TRASH') && !m.labelIds?.includes('SPAM') && !m.labelIds?.includes('SENT') && folder === 'Archivés'))
    : mails.filter(m => m.status === 'archive');
  const spamMails = mails.filter(m => m.labelIds?.includes('SPAM') || m.status === 'spam' || ['spam', 'junk', 'indésirables'].includes(m.imapFolder?.toLowerCase() ?? ''));
  const draftMails = [
    ...localDraftMails,
    ...mails.filter(m => (m.labelIds?.includes('DRAFT') || m.status === 'draft' || ['drafts', 'brouillons'].includes(m.imapFolder?.toLowerCase() ?? '')) && !localDraftMails.some(d => d.id === m.id)),
  ];

  const visibleMails = useMemo(
    () =>
      (selectedMailboxId
        ? folder === 'Corbeille'
          ? trashMails
          : folder === 'Envoyés'
          ? visibleSentMails
          : folder === 'Archivés'
          ? archivedMails
          : folder === 'Spam'
          ? spamMails
          : folder === 'Brouillons'
          ? draftMails
          : mails
        : folder === 'Corbeille'
        ? mailboxBin
        : folder === 'Envoyés'
        ? visibleSentMails
        : folder === 'Brouillons'
        ? draftMails
        : mails
      ).filter(mail => {
        const fl = (mail.imapFolder ?? '').toLowerCase();
        const textHaystack = `${mail.sender} ${mail.email} ${mail.subject} ${mail.preview}`.toLocaleLowerCase('fr');
        const matchesWorkspace = (() => {
          if (activeWorkspace === 'finance') {
            return (
              mail.category === 'Factures' ||
              /facture|finance|banque|bank|carrefour|leboncoin|réservation|reservation|livraison/.test(fl) ||
              /facture|paiement|reçu|bank|stripe|paypal|virement|commande|prélèvement/.test(textHaystack)
            );
          }
          if (activeWorkspace === 'watch') {
            return (
              mail.category === 'Newsletters' ||
              mail.category === 'Dev' ||
              /github|services-tech|tech|veille|newsletter/.test(fl) ||
              /newsletter|digest|veille|substack|medium|github|gitlab/.test(textHaystack)
            );
          }
          if (activeWorkspace === 'professional') {
            return (
              mail.category === 'Urgent' ||
              /université|universite|interim|intérim|moodle|parcoursup|cité universitaire|cite universitaire|travail|stage/.test(fl) ||
              /université|moodle|parcoursup|interim|contrat|candidature|entretien|réunion|stage|univ-ubs|crous/.test(textHaystack)
            );
          }
          return true;
        })();
        if (!matchesWorkspace) return false;

        const isNotTrashOrSpam = mail.status !== 'trash' && mail.status !== 'spam' && !mail.labelIds?.includes('TRASH') && !mail.labelIds?.includes('SPAM');
        
        if (view === 'deadlines') {
          const deadlineRegex = /avant le|deadline|échéance|echeance|pour le|jusqu'au|urgent|asap|facture|paiement/i;
          const isDeadline = mail.category === 'Urgent' || mail.category === 'Factures' || deadlineRegex.test(mail.subject) || deadlineRegex.test(mail.preview);
          return isNotTrashOrSpam && isDeadline && textHaystack.includes(query.toLocaleLowerCase('fr'));
        }

        if (view === 'calendar') {
          const calRegex = /invitation|réunion|reunion|meeting|rendez-vous|rdv|calendar|visio|google meet|zoom|teams|\.ics/i;
          const isCalendar = calRegex.test(mail.subject) || calRegex.test(mail.preview) || mail.attachments?.some(a => a.filename?.toLowerCase().endsWith('.ics'));
          return isNotTrashOrSpam && Boolean(isCalendar) && textHaystack.includes(query.toLocaleLowerCase('fr'));
        }

        if (view === 'snoozed') {
          const isSnoozed = mail.status === 'later' || mail.category === 'Personnel' || /en attente|snooze|later|rappel/i.test(mail.imapFolder || '');
          return isNotTrashOrSpam && isSnoozed && textHaystack.includes(query.toLocaleLowerCase('fr'));
        }

        const folderMatch =
          folder === 'Tout le courrier' || folder === 'Tous'
            ? isNotTrashOrSpam
            : folder === 'Boîte de réception' || folder === 'INBOX'
            ? selectedMailboxId
              ? isNotTrashOrSpam && mail.status !== 'archive' && (mail.labelIds?.includes('INBOX') || fl === 'inbox' || fl === 'boîte de réception')
              : !mail.status || mail.status === 'inbox'
            : folder === 'Non lus'
            ? isNotTrashOrSpam && Boolean(mail.unread)
            : folder === 'Favoris'
            ? isNotTrashOrSpam && Boolean(mail.starred)
            : folder === 'Envoyés'
            ? selectedMailboxId
              ? Boolean(mail.labelIds?.includes('SENT') || mail.status === 'sent' || fl.includes('sent') || fl.includes('envoyé'))
              : mail.status === 'sent'
            : folder === 'Corbeille'
            ? Boolean(mail.labelIds?.includes('TRASH') || mail.status === 'trash' || fl.includes('trash') || fl.includes('corbeille'))
            : folder === 'Archivés'
            ? Boolean(mail.status === 'archive' || mail.labelIds?.includes('ARCHIVED') || fl.includes('archive'))
            : folder === 'Spam'
            ? Boolean(mail.labelIds?.includes('SPAM') || mail.status === 'spam' || ['spam', 'junk', 'indésirables'].includes(fl))
            : folder === 'Brouillons'
            ? Boolean(mail.draftId || mail.labelIds?.includes('DRAFT') || mail.status === 'draft' || ['drafts', 'brouillons'].includes(fl))
            : selectedMailboxId
            ? isNotTrashOrSpam && (fl === folder.toLowerCase() || fl.replace(/\//g, '.') === folder.toLowerCase().replace(/\//g, '.') || mailFolders[mail.id] === folder)
            : customFolders.includes(folder)
            ? isNotTrashOrSpam && mailFolders[mail.id] === folder
            : isNotTrashOrSpam && mail.category === folder;

        const textMatch = textHaystack.includes(query.toLocaleLowerCase('fr'));
        return folderMatch && textMatch;
      }),
    [mails, mailboxBin, visibleSentMails, trashMails, archivedMails, spamMails, draftMails, folder, query, customFolders, mailFolders, activeWorkspace, selectedMailboxId, view]
  );

  const selected = visibleMails.find(m => m.id === selectedId) ?? visibleMails[0];
  const visibleCategories = [...new Set([
    ...bentoCategories,
    ...visibleMails.map(mail => mail.category),
  ])].filter(category => visibleMails.some(mail => mail.category === category));

  const notify = (message: string) => {
    setToast(message);
    window.clearTimeout(undoTimerRef.current);
    undoTimerRef.current = window.setTimeout(() => setToast(''), 2600);
  };

  const openComposer = (
    options: {
      draft?: GmailDraft;
      to?: string;
      cc?: string;
      bcc?: string;
      subject?: string;
      body?: string;
      bodyHtml?: string;
      attachments?: OutgoingAttachment[];
      replyToMessageId?: string;
      threadId?: string;
    } = {}
  ) => {
    setComposeDraftId(options.draft?.id ?? null);
    setReplyToMessageId(options.replyToMessageId ?? null);
    setReplyThreadId(options.threadId ?? null);
    setComposeInitialTo(options.draft?.to ?? options.to ?? '');
    setComposeInitialCc(options.draft?.cc ?? options.cc ?? '');
    setComposeInitialBcc(options.draft?.bcc ?? options.bcc ?? '');
    setComposeInitialSubject(options.draft?.subject ?? options.subject ?? '');
    setComposeInitialBody(options.draft?.body ?? options.body ?? '');
    setComposeInitialBodyHtml(options.draft?.bodyHtml ?? options.bodyHtml ?? undefined);
    setComposeInitialAttachments(options.draft?.attachments ?? options.attachments ?? []);
    setComposeError('');
    setShowCompose(true);
  };

  const closeComposer = () => {
    setShowCompose(false);
    setComposeError('');
    setComposeDraftId(null);
    setReplyToMessageId(null);
    setReplyThreadId(null);
    setComposeInitialTo('');
    setComposeInitialSubject('');
    setComposeInitialBody('');
    setComposeInitialCc(undefined);
    setComposeInitialBcc(undefined);
    setComposeInitialAttachments([]);
    setComposeInitialBodyHtml(undefined);
  };

  const refreshDrafts = async () => {
    if (!selectedMailboxId ) return;
    setDrafts(await invoke<GmailDraft[]>('gmail_list_drafts', { accountId: selectedMailboxId }));
  };

  const saveDraft = async (
    to: string,
    subject: string,
    body: string,
    cc?: string,
    bcc?: string,
    bodyHtml?: string,
    attachments?: string,
    draftId?: string
  ) => {
    if (!selectedMailboxId) {
      notify('Brouillon enregistré localement.');
      setShowCompose(false);
      return null;
    }
    setComposeSaving(true);
    setComposeError('');
    try {
      const id = await invoke<string>('gmail_save_draft', {
        accountId: selectedMailboxId,
        draftId: draftId || composeDraftId,
        to,
        cc,
        bcc,
        subject,
        body,
        bodyHtml,
        attachments,
        replyToMessageId: replyToMessageId,
        threadId: replyThreadId,
      });
      setComposeDraftId(id);
      await refreshDrafts();
      return id;
    } catch (err) {
      setComposeError(typeof err === 'string' ? err : 'Erreur brouillon.');
      throw err;
    } finally {
      setComposeSaving(false);
    }
  };


  const sendMessage = async (
    to: string,
    subject: string,
    body: string,
    cc?: string,
    bcc?: string,
    attachments?: OutgoingAttachment[],
    bodyHtml?: string,
    scheduledAt?: string | null
  ) => {
    if (!selectedMailboxId ) {
      notify(scheduledAt ? `Message programmé pour ${new Date(scheduledAt).toLocaleString('fr-FR')}` : 'Message envoyé en mode démonstration.');
      setShowCompose(false);
      return;
    }
    setComposeSaving(true);
    setComposeError('');
    try {
      if (scheduledAt) {
        await invoke('gmail_save_draft', { accountId: selectedMailboxId, to, subject, body: `[Envoi différé programmé pour le ${new Date(scheduledAt).toLocaleString('fr-FR')}]\n\n${body}` });
        notify(`Message programmé pour le ${new Date(scheduledAt).toLocaleString('fr-FR')} (conservé en Brouillons)`);
        setShowCompose(false);
      } else {
        await invoke('gmail_send_message', {
          accountId: selectedMailboxId,
          to,
          subject,
          body,
          replyToMessageId,
          threadId: replyThreadId,
          draftId: composeDraftId || null,
          cc: cc || null,
          bcc: bcc || null,
          attachments: attachments || null,
          bodyHtml: bodyHtml || null,
        });
        notify('Message envoyé avec succès !');
        setShowCompose(false);
        if (composeDraftId) {
          try { await invoke('gmail_delete_draft', { accountId: selectedMailboxId, draftId: composeDraftId }); } catch {}
        }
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
    setAuthError('');
    setMailboxDraft(cur => ({
      ...cur,
      email,
      username: !cur.username.trim() || cur.username === cur.email ? email : cur.username,
    }));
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
    if (!isDesktopApp) {
      setAuthError('La connexion à une boîte mail est disponible dans l’application de bureau AuraMail. Cette version web sert uniquement à prévisualiser l’interface.');
      return;
    }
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
      setAuthError('');
      setOnboardingDismissed(true);
      try { localStorage.setItem('auramail-onboarding-dismissed', 'true'); } catch {}
      setView('inbox');
      setQuotaExceeded(false);
      notify(`Boîte ${newBox.email} connectée avec succès !`);
      setShowAddAccountModal(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setAuthError(msg);
      notify(msg);
      throw err;
    }
  };

  const handleOAuthLogin = async (provider: 'google' | 'microsoft') => {
    if (!isDesktopApp) {
      setAuthError('La connexion OAuth2 est disponible dans l’application de bureau AuraMail.');
      return;
    }
    setMailboxLoading(true);
    setAuthError('');
    try {
      const res = await invoke<{
        email: string;
        name?: string;
        provider: string;
        accessToken: string;
        refreshToken?: string;
      }>('gmail_start_oauth_flow', {
        providerName: provider,
        clientId: null,
        clientSecret: null,
      });

      const isGmail = provider === 'google';
      const result = await invoke<{ id: string; provider: MailProvider; email: string; displayName: string; addedAt: string }>('save_custom_mailbox', {
        config: {
          provider,
          email: res.email,
          displayName: res.name || res.email.split('@')[0],
          imapHost: isGmail ? 'imap.gmail.com' : 'outlook.office365.com',
          imapPort: '993',
          smtpHost: isGmail ? 'smtp.gmail.com' : 'smtp.office365.com',
          smtpPort: isGmail ? '465' : '587',
          username: res.email,
          security: 'ssl',
        },
        password: `xoauth2:${res.accessToken}`,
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
      setAuthError('');
      setOnboardingDismissed(true);
      try { localStorage.setItem('auramail-onboarding-dismissed', 'true'); } catch {}
      setView('inbox');
      setQuotaExceeded(false);
      notify(`Boîte ${newBox.email} connectée avec succès via XOAUTH2 !`);
      setShowAddAccountModal(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setAuthError(msg);
      notify(msg);
      throw err;
    } finally {
      setMailboxLoading(false);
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
    void invoke('remove_custom_mailbox', { id: mb.id }).catch(console.warn);
    setConnectedMailboxes(cur => cur.filter(m => m.id !== mb.id));
    if (selectedMailboxId === mb.id) {
      setFolder('Tout le courrier');
      setSelectedMailboxId(connectedMailboxes.find(m => m.id !== mb.id)?.id || '');
    }
    notify(`Compte ${mb.email} retiré.`);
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

      if (view === 'inbox') {
        if (e.key === 'Delete' || e.key === 'Backspace') {
          if (selectedId !== -1) {
            e.preventDefault();
            removeMail(selectedId, 'Courriel déplacé dans la corbeille · ⌘ Z pour annuler');
          }
        } else if (e.key === 'r' && !e.shiftKey) {
          const sel = mails.find(m => m.id === selectedId) || sentMails.find(m => m.id === selectedId);
          if (sel) {
            e.preventDefault();
            openComposer({ to: firstEmailAddress(sel.email), subject: sel.subject.startsWith('Re:') ? sel.subject : `Re: ${sel.subject}`, body: 'Bonjour,\n\n', replyToMessageId: sel.messageId, threadId: sel.threadId });
          }
        } else if (e.key === 'R' || (e.key === 'r' && e.shiftKey)) {
          const sel = mails.find(m => m.id === selectedId) || sentMails.find(m => m.id === selectedId);
          if (sel) {
            e.preventDefault();
            const toAddr = firstEmailAddress(sel.email);
            const all = [sel.to, sel.cc].filter(Boolean).join(', ');
            const otherCc = all.split(/[,;]/).map(s => s.trim()).filter(s => s && !s.toLowerCase().includes(toAddr.toLowerCase())).join(', ');
            openComposer({ to: toAddr, cc: otherCc || undefined, subject: sel.subject.startsWith('Re:') ? sel.subject : `Re: ${sel.subject}`, body: 'Bonjour,\n\n', replyToMessageId: sel.messageId, threadId: sel.threadId });
          }
        } else if (e.key === 'f' || e.key === 'F') {
          const sel = mails.find(m => m.id === selectedId) || sentMails.find(m => m.id === selectedId);
          if (sel) {
            e.preventDefault();
            openComposer({ to: '', subject: `Fwd: ${sel.subject}`, body: sel.body });
          }
        } else if (e.key === 'm' || e.key === 'M') {
          const sel = mails.find(m => m.id === selectedId) || sentMails.find(m => m.id === selectedId);
          if (sel) {
            e.preventDefault();
            updateMail(sel.id, { unread: !sel.unread });
          }
        } else if (e.key === 's' || e.key === 'S') {
          const sel = mails.find(m => m.id === selectedId) || sentMails.find(m => m.id === selectedId);
          if (sel) {
            e.preventDefault();
            updateMail(sel.id, { starred: !sel.starred });
          }
        } else if (e.key === 'n' || e.key === 'N' || e.key === 'c' || e.key === 'C') {
          e.preventDefault();
          openComposer();
        } else if (e.key === 'j' || e.key === 'ArrowDown') {
          if (visibleMails.length > 0) {
            e.preventDefault();
            const curIdx = visibleMails.findIndex(m => m.id === selectedId);
            if (curIdx >= 0 && curIdx < visibleMails.length - 1) {
              setSelectedId(visibleMails[curIdx + 1].id);
            } else if (curIdx < 0) {
              setSelectedId(visibleMails[0].id);
            }
          }
        } else if (e.key === 'k' || e.key === 'ArrowUp') {
          if (visibleMails.length > 0) {
            e.preventDefault();
            const curIdx = visibleMails.findIndex(m => m.id === selectedId);
            if (curIdx > 0) {
              setSelectedId(visibleMails[curIdx - 1].id);
            }
          }
        }
      }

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

  const localUnreadCount = inboxMails.filter(m => m.unread).length;
  const detectedDeadlinesCount = useMemo(() => {
    const regex = /avant le|deadline|échéance|echeance|pour le|jusqu'au|urgent|asap|facture|paiement/i;
    return mails.filter(m => regex.test(m.subject) || regex.test(m.preview) || m.category === 'Urgent' || m.category === 'Factures').length;
  }, [mails]);
  const unreadCount = isDesktopApp && selectedMailboxId
    ? (folderCounts['INBOX_UNREAD'] ?? folderCounts['Non lus'] ?? localUnreadCount)
    : localUnreadCount;
  const inboxTotalCount = isDesktopApp && selectedMailboxId
    ? (folderCounts['Boîte de réception'] ?? folderCounts['INBOX'] ?? inboxMails.length)
    : inboxMails.length;
  const priorityMails = inboxMails.filter(m => m.category === 'Urgent');
  const invoices = inboxMails.filter(m => m.category === 'Factures');
  const responseMails = inboxMails.filter(m => m.category === 'Personnel');
  const workspaceCounts = {
    personal: isDesktopApp && selectedMailboxId ? (folderCounts['WORKSPACE_PERSONAL'] ?? inboxTotalCount) : inboxMails.length,
    professional: isDesktopApp && selectedMailboxId ? (folderCounts['WORKSPACE_PROFESSIONAL'] ?? 0) : 0,
    finance: isDesktopApp && selectedMailboxId ? (folderCounts['WORKSPACE_FINANCE'] ?? invoices.length) : invoices.length,
    watch: isDesktopApp && selectedMailboxId ? (folderCounts['WORKSPACE_WATCH'] ?? 0) : 0,
  };
  const countForFolder = (f: string): number => {
    if (f === 'Brouillons') {
      return Math.max(folderCounts['Brouillons'] ?? 0, _drafts.length);
    }
    if (isDesktopApp && selectedMailboxId) {
      if (folderCounts[f] !== undefined) return folderCounts[f];
      const lowerF = f.toLowerCase();
      const matchedKey = Object.keys(folderCounts).find(k => k.toLowerCase() === lowerF);
      if (matchedKey !== undefined) return folderCounts[matchedKey];
    }
    if (f === 'Boîte de réception' || f === 'INBOX') return inboxMails.length;
    if (f === 'Tout le courrier') return mails.filter(m => m.status !== 'trash' && m.status !== 'spam').length;
    if (f === 'Non lus') return localUnreadCount;
    if (f === 'Favoris') return mails.filter(m => m.starred && m.status !== 'trash').length;
    if (f === 'Envoyés') return visibleSentMails.length;
    if (f === 'Corbeille') return trashMails.length;
    if (f === 'Archivés') return archivedMails.length;
    if (f === 'Spam') return spamMails.length;
    return mails.filter(m => m.imapFolder === f || mailFolders[m.id] === f).length;
  };
  const activeFolderTotalCount = debouncedQuery || activeWorkspace !== 'personal' || view === 'deadlines' || view === 'calendar' || view === 'snoozed'
    ? visibleMails.length
    : Math.max(countForFolder(folder), totalFolderCount ?? 0, visibleMails.length);
  const displayedViewName =
    view === 'inbox' ? folder
    : view === 'deadlines' ? 'Échéances'
    : view === 'calendar' ? 'Calendrier'
    : view === 'snoozed' ? 'En attente'
    : view === 'dashboard' ? 'Vue d’ensemble'
    : view === 'swipe' ? 'Nettoyage zen'
    : view === 'copilot' ? 'Aura Copilot'
    : view === 'contacts' ? 'Carnet d’adresses'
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
        authBusy={authBusy}
        authReady={authReady}
        authError={authError}
        isDesktopApp={isDesktopApp}
        chooseProvider={chooseProvider}
        handlePresetSelect={handlePresetSelect}
        handleEmailChange={handleEmailChange}
        setAuthError={setAuthError}
        saveCustomMailbox={saveCustomMailbox}
        finishOnboarding={finishOnboarding}
        onStartOAuth={handleOAuthLogin}
      />
    );
  }

  return (
    <div className={`app-shell ${isDesktopApp ? 'desktop-shell' : 'web-shell'}`}>
      <div
        className="window-chrome"
        data-tauri-drag-region
        onDoubleClick={(e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest('.traffic-lights, .window-actions, button')) return;
          getCurrentWindow().toggleMaximize().catch(() => {});
        }}
      >
        <div className="traffic-lights">
          <i
            role="button"
            tabIndex={0}
            aria-label="Fermer"
            title="Fermer"
            style={{ cursor: 'pointer' }}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              getCurrentWindow().close().catch(() => {});
            }}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
              <path d="M3.75 3.75L8.25 8.25M8.25 3.75L3.75 8.25" stroke="#4d0000" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </i>
          <i
            role="button"
            tabIndex={0}
            aria-label="Réduire"
            title="Réduire"
            style={{ cursor: 'pointer' }}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              getCurrentWindow().minimize().catch(() => {});
            }}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
              <path d="M3.25 6H8.75" stroke="#995700" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </i>
          <i
            role="button"
            tabIndex={0}
            aria-label="Agrandir"
            title="Agrandir"
            style={{ cursor: 'pointer' }}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              getCurrentWindow().toggleMaximize().catch(() => {});
            }}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
              <path d="M3.5 6.2V8.5H5.8M8.5 5.8V3.5H6.2" stroke="#006500" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </i>
        </div>
        <div className="v2-window-title" data-tauri-drag-region>
          <img src="/icons/icon-dark.svg" alt="" className="v2-window-logo" />
          <span>AuraMail</span>
        </div>
        <div className="v2-window-status">
          <div className="v2-sync-pill" title={mailboxSyncing ? 'Synchronisation en cours…' : 'Boîte aux lettres synchronisée'}>
            <i className={`v2-sync-dot ${mailboxSyncing ? 'syncing' : 'online'}`} />
            <span>{mailboxSyncing ? 'Synchronisation…' : 'Synchronisé'}</span>
          </div>
          <button
            type="button"
            className="v2-window-settings-btn"
            onClick={() => setView('settings')}
            aria-label="Paramètres"
            title="Paramètres de l'application"
          >
            <Icon name="settings" size={15} />
          </button>
        </div>
      </div>
      <div className="app-body">
        <Sidebar
          themeMode={themeMode}
          view={view}
          changeView={setView}
          unreadCount={unreadCount}
          openComposer={() => openComposer()}
          activeWorkspace={activeWorkspace}
          setActiveWorkspace={ws => {
            setActiveWorkspace(ws);
            if (ws !== 'personal') {
              setFolder('Tout le courrier');
            }
          }}
          folder={folder}
          setFolder={setFolder}
          inboxCount={inboxTotalCount}
          workspaceCounts={workspaceCounts}
          customFolders={customFolders}
          gmailLabels={gmailLabels}
          imapFolders={imapFolders}
          mailFolders={mailFolders}
          mailsCountForFolder={countForFolder}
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
            setActiveWorkspace('personal');
            setFolder(name);
            notify(`Dossier « ${name} » créé.`);
          }}
          onRenameFolder={renameFolder}
          onDeleteFolder={deleteFolder}
          onSelectFolder={f => {
            setActiveWorkspace('personal');
            setFolder(f);
            setView('inbox');
          }}
          currentMailbox={currentMailbox}
          connectedMailboxes={connectedMailboxes}
          selectedMailboxId={selectedMailboxId}
          setSelectedMailboxId={id => {
            if (id !== selectedMailboxId) {
              setActiveWorkspace('personal');
              setFolder('Tout le courrier');
            }
            setSelectedMailboxId(id);
            setShowAccountSwitcher(false);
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
              setActiveWorkspace('personal');
              setFolder('Boîte de réception');
              setView('inbox');
            }}
            onHelpClick={() => setView('copilot')}
            onBellClick={() => notify(`${unreadCount} message(s) non lu(s)`)}
            quotaExceeded={quotaExceeded}
            onDismissQuota={() => setQuotaExceeded(false)}
            smartSearchActive={smartSearchActive}
            onToggleSmartSearch={() => setSmartSearchActive(v => !v)}
            searchInputRef={searchInputRef}
          />
          {smartSearchActive && smartSearchFilter && debouncedQuery && (
            <div
              style={{
                background: 'var(--accent-soft, rgba(156, 81, 73, 0.08))',
                borderBottom: '1px solid var(--accent, #9c5149)',
                padding: '8px 16px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontSize: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontWeight: 700, color: 'var(--accent, #9c5149)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Icon name="search" size={13} /> Recherche IA :
                </span>
                <span>{smartSearchFilter.explanation}</span>
                <span style={{ opacity: 0.6 }}>({mails.length} résultat{mails.length > 1 ? 's' : ''})</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setSmartSearchActive(false);
                  setSmartSearchFilter(null);
                }}
                style={{
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: 11,
                  textDecoration: 'underline',
                  color: 'var(--accent, #9c5149)',
                }}
              >
                Effacer la recherche IA
              </button>
            </div>
          )}
          {(view === 'inbox' || view === 'deadlines' || view === 'calendar' || view === 'snoozed' || view === 'starred' || view === 'sent' || view === 'drafts' || view === 'trash') && (
            <div
              ref={inboxLayoutRef}
              className={`inbox-layout ${readerExpanded ? 'reader-expanded' : ''}`}
              style={{ gridTemplateColumns: readerExpanded
                ? 'minmax(0, 1fr)'
                : readerPanelWidth !== null
                  ? `minmax(320px, 1fr) 8px minmax(340px, ${readerPanelWidth}px)`
                  : 'minmax(320px, 43fr) 8px minmax(340px, 57fr)' }}
            >
              {!readerExpanded && <div className="message-column">
                <div className="page-title-row">
                  <div>
                    <div className="eyebrow">{view === 'deadlines' || view === 'calendar' || view === 'snoozed' ? 'VUE INTELLIGENTE' : 'MESSAGERIE'}</div>
                    <h1>{displayedViewName}</h1>
                    <p className="page-subtitle">
                      {mailboxLoading ? 'Chargement du cache local…' : `${activeFolderTotalCount} message(s)`}{mailboxSyncing ? ' · Synchronisation en arrière-plan…' : mailboxLoadError ? ` · ${mailboxLoadError}` : ''}
                    </p>
                  </div>
                  <button className="round-action" onClick={() => void syncMailbox()} aria-label="Synchroniser">
                    ↻
                  </button>
                </div>
                <MailListView
                  hasMore={Boolean(nextMailPageToken)}
                  onLoadMore={loadMoreMails}
                  loadingMore={mailboxLoading}
                  folder={folder}
                  totalCount={activeFolderTotalCount}
                  archiveMail={archiveMail}
                  removeMail={removeMail}
                  restoreMail={restoreMail}
                  deletePermanently={deleteMailPermanently}
                  emptyTrash={emptyTrash}
                  markAsSpam={markAsSpam}
                  openComposer={openComposer}
                  onOpenDraft={mail => {
                    const matchedDraft = mail.draftId ? _drafts.find(d => d.id === mail.draftId) : undefined;
                    if (matchedDraft) {
                      openComposer({
                        draft: matchedDraft,
                        to: matchedDraft.to,
                        cc: matchedDraft.cc,
                        bcc: matchedDraft.bcc,
                        subject: matchedDraft.subject,
                        body: matchedDraft.body,
                        bodyHtml: matchedDraft.bodyHtml,
                        attachments: matchedDraft.attachments,
                      });
                    } else {
                      openComposer({
                        draft: mail.draftId ? {
                          id: mail.draftId,
                          to: mail.to || mail.email || '',
                          cc: mail.cc,
                          bcc: mail.bcc,
                          subject: mail.subject || '',
                          body: mail.body || '',
                          bodyHtml: mail.bodyHtml || undefined,
                          updatedAt: mail.internalDate || new Date().toISOString(),
                        } : undefined,
                        to: mail.to || mail.email,
                        cc: mail.cc,
                        bcc: mail.bcc,
                        subject: mail.subject,
                        body: mail.body,
                        bodyHtml: mail.bodyHtml || undefined,
                        threadId: mail.threadId,
                        replyToMessageId: mail.messageId,
                      });
                    }
                  }}
                  mailViewMode={mailViewMode}
                  viewScope={`${selectedMailboxId}:${folder}:${debouncedQuery}`}
                  visibleMails={visibleMails}
                  visibleCategories={visibleCategories}
                  selectedId={selectedId}
                  setSelectedId={setSelectedId}
                  updateMail={updateMail}
                  onNotify={notify}
                  onResetView={() => {
                    setActiveWorkspace('personal');
                    setFolder('Tout le courrier');
                    setQuery('');
                  }}
                  onViewModeChange={mode => {
                    setMailViewMode(mode);
                    try { localStorage.setItem('auramail-view-mode', mode); } catch {}
                  }}
                />
              </div>}
              {!readerExpanded && (
                <div
                  className="reader-resize-handle"
                  role="separator"
                  aria-label="Redimensionner le panneau de lecture"
                  aria-orientation="vertical"
                  title="Glisser pour redimensionner"
                  onPointerDown={event => {
                    event.currentTarget.setPointerCapture(event.pointerId);
                  }}
                  onPointerMove={event => {
                    if (!event.currentTarget.hasPointerCapture(event.pointerId) || !inboxLayoutRef.current) return;
                    const layout = inboxLayoutRef.current;
                    const bounds = layout.getBoundingClientRect();
                    const styles = getComputedStyle(layout);
                    const paddingLeft = parseFloat(styles.paddingLeft) || 0;
                    const paddingRight = parseFloat(styles.paddingRight) || 0;
                    const availableWidth = bounds.width - paddingLeft - paddingRight - 8;
                    const requestedWidth = bounds.right - paddingRight - event.clientX;
                    setReaderPanelWidth(Math.max(340, Math.min(requestedWidth, availableWidth - 320)));
                  }}
                />
              )}
              <ReaderPanel
                folder={folder}
                restoreMail={restoreMail}
                deletePermanently={deleteMailPermanently}
                markAsSpam={markAsSpam}
                selected={selected}
                selectedMailboxId={selectedMailboxId}
                gmailLabels={gmailLabels}
                imapFolders={imapFolders}
                customFolders={customFolders}
                showMoveMenu={showMoveMenu}
                setShowMoveMenu={setShowMoveMenu}
                archiveMail={archiveMail}
                removeMail={removeMail}
                updateMail={updateMail}
                moveMailToFolder={moveMailToFolder}
                openComposer={openComposer}
                expanded={readerExpanded}
                onToggleExpanded={() => setReaderExpanded(value => !value)}
                desktop={isDesktopApp}
                onNotify={notify}
              />
            </div>
          )}
          {view === 'home' && (
            <HomeBriefingView
              unreadCount={unreadCount}
              totalCount={mails.length}
              deadlineCount={detectedDeadlinesCount || 3}
              onOpenInbox={() => {
                setFolder('Boîte de réception');
                setView('inbox');
              }}
              onOpenTopo={() => {
                setView('copilot');
              }}
              onViewDeadlines={() => {
                setFolder('Tout le courrier');
                setView('deadlines');
              }}
            />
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
              accountId={selectedMailboxId}
            />
          )}
          {view === 'copilot' && (
            <CopilotView
              selectedMail={selected}
              accountId={selectedMailboxId}
              onSelectMail={(id, mailObj) => {
                if (mailObj) {
                  setMails(prev => prev.some(m => m.id === id) ? prev : [mailObj, ...prev]);
                }
                setSelectedId(id);
                setView('inbox');
              }}
              onOpenComposer={(opts) => {
                openComposer(opts);
              }}
              onSmartSearch={(q) => {
                setQuery(q);
                setSmartSearchActive(true);
                setView('inbox');
              }}
            />
          )}
          {view === 'contacts' && (
            <ContactsView
              selectedMailboxId={selectedMailboxId}
              onOpenComposer={opts => openComposer(opts)}
              onNotify={notify}
            />
          )}
          {view === 'settings' && (
            <SettingsView
              settingsTab={settingsTab}
              setSettingsTab={setSettingsTab}
              connectedMailboxes={connectedMailboxes}
              selectedMailboxId={selectedMailboxId}
              onAddAccount={() => {
                setAuthError('');
                setOnboardingStep('provider');
                setShowAddAccountModal(true);
              }}
              onRemoveMailbox={onRemoveMailbox}
              themeMode={themeMode}
              setThemeMode={setThemeMode}
              themePalette={themePalette}
              setThemePalettes={setThemePalettes}
              onNotify={notify}
              onSignatureChange={(accountId, signature) =>
                setConnectedMailboxes(cur => cur.map(m => m.id === accountId ? { ...m, signature } : m))
              }
              syncSettings={syncSettings}
              onUpdateSyncSettings={updateSyncSettings}
              lastSyncTime={lastSyncTime}
              onResetAllTags={handleResetAllTags}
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
              authBusy={authBusy}
              authReady={authReady}
              authError={authError}
              isDesktopApp={isDesktopApp}
              chooseProvider={chooseProvider}
              handlePresetSelect={handlePresetSelect}
              handleEmailChange={handleEmailChange}
              setAuthError={setAuthError}
              saveCustomMailbox={saveCustomMailbox}
              finishOnboarding={() => setShowAddAccountModal(false)}
              onStartOAuth={handleOAuthLogin}
            />
          </div>
        </div>
      )}
      <ComposerModal
        show={showCompose}
        onClose={closeComposer}
        onSend={sendMessage}
        onSaveDraft={saveDraft}
        initialDraftId={composeDraftId ?? undefined}
        initialTo={composeInitialTo}
        initialCc={composeInitialCc}
        initialBcc={composeInitialBcc}
        initialSubject={composeInitialSubject}
        initialBody={composeInitialBody}
        initialBodyHtml={composeInitialBodyHtml}
        initialAttachments={composeInitialAttachments}
        saving={composeSaving}
        error={composeError}
        accountSignature={currentMailbox?.signature}
        selectedMailboxId={selectedMailboxId}
      />
      {toast && <div className="toast-notification"><span>{toast}</span>{undoMail && <button type="button" onClick={restoreLastMail} style={{marginLeft:8,textDecoration:"underline",background:"none",border:0,color:"inherit",cursor:"pointer"}}>Annuler</button>}</div>}
    </div>
  );
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(<App />);
}
