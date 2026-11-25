import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Icon } from '../coolicons';
import {
  type Mail,
  type TriageCategory,
  type MailCategory,
  type LayaScoreResult,
  type LayaScoreInput,
  type DeepTriageStats,
  type DeepTriageEmail,
  type DeepBatchTriageResult,
  categoryColors,
  DEFAULT_TRIAGE_CATEGORIES,
} from '../types';
import { GrillMeOverlay } from './GrillMeOverlay';

const DEFAULT_CATEGORY_COLORS: Record<string, string> = {
  Urgent: '#ef4444',
  Factures: '#10b981',
  Newsletters: '#6366f1',
  Dev: '#0ea5e9',
  Personnel: '#d97706',
};

export function SwipeView({
  swipeMail,
  inboxMails,
  swipeAction,
  onNotify,
  accountId,
}: {
  swipeMail: Mail | null | undefined;
  inboxMails: Mail[];
  swipeAction: (action: 'archive' | 'delete' | 'later', tag?: string, mailId?: number) => void;
  onNotify?: (msg: string) => void;
  accountId?: string;
}) {
  const [viewMode, setViewMode] = useState<'unprocessed' | 'all'>('unprocessed');
  const [filter, setFilter] = useState<string>('Tous');
  const [showQuickTags, setShowQuickTags] = useState(false);
  const [selectedTag, setSelectedTag] = useState<string>('Urgent');
  const [exitAnimation, setExitAnimation] = useState<'delete' | 'archive' | 'later' | null>(null);

  // Deep triage scope: all folders (mailbox total) vs inbox only
  const [includeAllFolders, setIncludeAllFolders] = useState<boolean>(true);
  const [deepStats, setDeepStats] = useState<DeepTriageStats | null>(null);
  const [deepCards, setDeepCards] = useState<Mail[]>([]);
  const [isLoadingDeepCards, setIsLoadingDeepCards] = useState(false);

  // Persistence: set of triaged message IDs loaded from SQLite
  const [triagedIds, setTriagedIds] = useState<Set<string>>(new Set());

  // Dynamic custom categories from SQLite
  const [categories, setCategories] = useState<TriageCategory[]>(DEFAULT_TRIAGE_CATEGORIES);
  const [newCatName, setNewCatName] = useState('');
  const [showAddCat, setShowAddCat] = useState(false);

  // Laya neural triage state & Grill-Me overlay
  const [layaRunning, setLayaRunning] = useState(false);
  const [smartDeleteRunning, setSmartDeleteRunning] = useState(false);
  const [layaProgress, setLayaProgress] = useState<{ current: number; total: number } | null>(null);
  const [currentSuggestion, setCurrentSuggestion] = useState<LayaScoreResult | null>(null);
  const [grillMeItem, setGrillMeItem] = useState<{
    mail: Mail;
    scoreResult: LayaScoreResult;
  } | null>(null);

  // Queue ref for batch triage
  const layaQueueRef = useRef<Mail[]>([]);
  const cardRef = useRef<HTMLElement | null>(null);
  const exitTimerRef = useRef<number | null>(null);

  // Drag state for gesture-driven manual triage
  const [dragState, setDragState] = useState<{
    active: boolean;
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
    pointerId: number | null;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    currentX: 0,
    currentY: 0,
    pointerId: null,
  });

  // Load triaged IDs from SQLite to guarantee no redundancy
  const loadTriagedIds = useCallback(async () => {
    try {
      const ids = await invoke<string[]>('get_triaged_message_ids', { accountId: accountId || '' });
      setTriagedIds(new Set(ids));
    } catch (e) {
      console.warn('get_triaged_message_ids error:', e);
    }
  }, [accountId]);

  // Load categories from SQLite
  const loadCategories = useCallback(async () => {
    try {
      const list = await invoke<TriageCategory[]>('list_triage_categories');
      if (list && list.length > 0) {
        setCategories(list);
      } else {
        const defaults: TriageCategory[] = [
          { id: 'urgent', name: 'Urgent', color: '#ef4444', description: 'Urgences', strictSenders: '[]', strictKeywords: '[]', priority: 1, suggestedAction: 'inbox', isSystem: true },
          { id: 'factures', name: 'Factures', color: '#10b981', description: 'Factures', strictSenders: '[]', strictKeywords: '[]', priority: 2, suggestedAction: 'archive', isSystem: true },
          { id: 'newsletters', name: 'Newsletters', color: '#6366f1', description: 'Newsletters', strictSenders: '[]', strictKeywords: '[]', priority: 3, suggestedAction: 'archive', isSystem: true },
          { id: 'dev', name: 'Dev', color: '#0ea5e9', description: 'Développement', strictSenders: '[]', strictKeywords: '[]', priority: 2, suggestedAction: 'inbox', isSystem: true },
          { id: 'personnel', name: 'Personnel', color: '#d97706', description: 'Personnel', strictSenders: '[]', strictKeywords: '[]', priority: 2, suggestedAction: 'inbox', isSystem: true },
        ];
        setCategories(defaults);
      }
    } catch (e) {
      console.warn('list_triage_categories error:', e);
    }
  }, []);

  // Load deep mailbox stats across all folders
  const loadDeepStats = useCallback(async () => {
    try {
      const stats = await invoke<DeepTriageStats>('get_deep_triage_stats', {
        accountId: accountId || null,
        includeAllFolders,
      });
      setDeepStats(stats);
    } catch (e) {
      console.warn('get_deep_triage_stats error:', e);
    }
  }, [accountId, includeAllFolders]);

  // Load unprocessed emails from SQLite in depth
  const loadDeepCards = useCallback(async (reset = false, modeOverride?: 'unprocessed' | 'all') => {
    const activeMode = modeOverride ?? viewMode;
    try {
      setIsLoadingDeepCards(true);
      const emails = await invoke<DeepTriageEmail[]>('load_deep_unprocessed_emails', {
        onlyUnprocessed: activeMode === 'unprocessed',
        accountId: accountId || null,
        includeAllFolders,
        limit: 80,
        offset: 0,
      });
      const mapped: Mail[] = emails.map(e => ({
        id: e.id,
        sender: e.sender,
        email: e.email,
        subject: e.subject,
        preview: e.preview,
        body: e.body || e.preview,
        time: e.date,
        category: (e.category || 'Personnel') as MailCategory,
        initials: e.initials,
        color: e.color,
        unread: e.unread,
        messageId: e.messageId,
        threadId: e.threadId || undefined,
        accountId: e.accountId,
        imapFolder: e.folder,
      }));
      setDeepCards(prev => {
        if (reset) return mapped;
        const seen = new Set(prev.map(p => p.messageId || String(p.id)));
        const fresh = mapped.filter(m => !seen.has(m.messageId || String(m.id)));
        return [...prev, ...fresh];
      });
    } catch (e) {
      console.warn('load_deep_unprocessed_emails error:', e);
    } finally {
      setIsLoadingDeepCards(false);
    }
  }, [accountId, includeAllFolders, viewMode]);

  useEffect(() => {
    void loadTriagedIds();
    void loadCategories();
    void loadDeepStats();
    void loadDeepCards(true);
  }, [loadTriagedIds, loadCategories, loadDeepStats, loadDeepCards, viewMode]);

  // Base emails: use deep cards from all folders when in deep mode, otherwise inboxMails
  const baseMails = includeAllFolders ? deepCards : inboxMails;

  // View mode change handler: sets mode and clears deepCards so the effect reloads
  const handleViewModeChange = useCallback((mode: 'unprocessed' | 'all') => {
    setViewMode(mode);
    setDeepCards([]);
    // The existing loadDeepCards effect will reload with the new viewMode dependency
  }, [setViewMode]);

  // Filter out any emails that have already been triaged
  const unprocessedMails = useMemo(() => {
    return baseMails.filter(m => {
      const cleanMsgId = m.messageId ? m.messageId.replace(/^<|>$/g, '').trim() : '';
      const stringId = String(m.id);
      const cleanThread = m.threadId ? m.threadId.trim() : '';
      if (cleanMsgId && triagedIds.has(cleanMsgId)) return false;
      if (stringId && triagedIds.has(stringId)) return false;
      if (cleanThread && triagedIds.has(cleanThread)) return false;
      return true;
    });
  }, [baseMails, triagedIds]);

  // Filtered mails based on selected filter pill and view mode
  // In 'unprocessed' mode, only show unprocessed emails (triaged excluded already in baseMails)
  // In 'all' mode, show all emails from baseMails
  const filteredMails = useMemo(() => {
    const pool = viewMode === 'unprocessed' ? unprocessedMails : baseMails;
    if (filter === 'Tous') return pool;
    return pool.filter(m => m.category.toLowerCase() === filter.toLowerCase());
  }, [filter, unprocessedMails, baseMails, viewMode]);

  const currentCard = filteredMails.find(m => m.id === swipeMail?.id) ?? filteredMails[0] ?? null;
  const currentIndex = currentCard ? filteredMails.findIndex(m => m.id === currentCard.id) : -1;
  const nextCardOne = currentIndex >= 0 && currentIndex + 1 < filteredMails.length ? filteredMails[currentIndex + 1] : null;
  const nextCardTwo = currentIndex >= 0 && currentIndex + 2 < filteredMails.length ? filteredMails[currentIndex + 2] : null;

  // Deep metrics across the entire mailbox
  const totalEmailsCount = deepStats?.totalEmails ?? baseMails.length;
  const triagedEmailsCount = deepStats?.triagedCount ?? 0;
  const remainingEmailsCount = deepStats?.remainingCount ?? unprocessedMails.length;
  const zeroPercent = totalEmailsCount > 0 ? Math.min(100, Math.round((triagedEmailsCount / totalEmailsCount) * 100)) : 100;
  const totalFoldersCount = deepStats?.totalFolders ?? 0;

  // Persist email triage to SQLite & local state
  const recordTriagedEmail = useCallback(async (mail: Mail, category: string, _action: string) => {
    const cleanMsgId = mail.messageId ? mail.messageId.replace(/^<|>$/g, '').trim() : String(mail.id);
    try {
      if (category && category !== mail.category) {
        await invoke('reclassify_email_and_learn', {
          input: {
            accountId: accountId || mail.accountId || '',
            messageId: cleanMsgId,
            threadId: mail.threadId || null,
            sender: mail.sender || mail.email,
            emailAddress: mail.email,
            subject: mail.subject || null,
            snippet: mail.preview || null,
            oldCategory: mail.category,
            newCategory: category,
            learnRule: true,
            ruleType: 'domain',
          },
        });
      } else {
        await invoke('reclassify_email_and_learn', {
          input: {
            accountId: accountId || mail.accountId || '',
            messageId: cleanMsgId,
            threadId: mail.threadId || null,
            sender: mail.sender || mail.email,
            emailAddress: mail.email,
            subject: mail.subject || null,
            snippet: mail.preview || null,
            oldCategory: mail.category,
            newCategory: category || mail.category,
            learnRule: false,
            ruleType: 'domain',
          },
        });
      }
    } catch (e) {
      console.warn('recordTriagedEmail error:', e);
    }
    setTriagedIds(prev => {
      const next = new Set(prev);
      next.add(cleanMsgId);
      next.add(String(mail.id));
      if (mail.threadId) next.add(mail.threadId);
      return next;
    });
    setDeepStats(prev => {
      if (!prev) return null;
      return {
        ...prev,
        triagedCount: prev.triagedCount + 1,
        remainingCount: prev.remainingCount > 0 ? prev.remainingCount - 1 : 0,
      };
    });
    setDeepCards(prev => {
      const remaining = prev.filter(m => (m.messageId ? m.messageId !== cleanMsgId : m.id !== mail.id));
      if (remaining.length <= 6 && !isLoadingDeepCards) {
        setTimeout(() => void loadDeepCards(false), 50);
      }
      return remaining;
    });
  }, [accountId, isLoadingDeepCards, loadDeepCards]);

  // Trigger smooth card exit animation and apply action
  const triggerExit = useCallback((action: 'archive' | 'delete' | 'later', tag?: string) => {
    if (!currentCard || exitAnimation) return;
    const target = currentCard;
    setExitAnimation(action);

    if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
    exitTimerRef.current = window.setTimeout(() => {
      const chosenCat = action === 'later' ? (tag || selectedTag) : target.category;
      void recordTriagedEmail(target, chosenCat || 'Personnel', action);
      swipeAction(action, chosenCat, target.id);
      setExitAnimation(null);
      setDragState(prev => ({ ...prev, active: false }));
    }, 280);
  }, [currentCard, exitAnimation, selectedTag, recordTriagedEmail, swipeAction]);

  // Pointer drag gestures
  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (exitAnimation || !currentCard) return;
    if ((e.target as HTMLElement).closest('button, a, input, select')) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    setDragState({
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      currentX: e.clientX,
      currentY: e.clientY,
      pointerId: e.pointerId,
    });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!dragState.active || e.pointerId !== dragState.pointerId) return;
    setDragState(prev => ({
      ...prev,
      currentX: e.clientX,
      currentY: e.clientY,
    }));
  };

  const resetDrag = useCallback(() => {
    setDragState({
      active: false,
      startX: 0,
      startY: 0,
      currentX: 0,
      currentY: 0,
      pointerId: null,
    });
  }, []);

  const handlePointerUp = (e: React.PointerEvent<HTMLElement>) => {
    if (!dragState.active || e.pointerId !== dragState.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}

    const dx = dragState.currentX - dragState.startX;
    const dy = dragState.currentY - dragState.startY;

    if (dx < -110) {
      triggerExit('delete');
    } else if (dx > 110) {
      triggerExit('archive');
    } else if (dy < -90) {
      triggerExit('later', selectedTag);
    } else {
      resetDrag();
    }
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLElement>) => {
    if (dragState.active && e.pointerId === dragState.pointerId) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {}
      resetDrag();
    }
  };

  const handleTagSelect = (tag: string) => {
    setSelectedTag(tag);
    setShowQuickTags(false);
    onNotify?.(`Reclassé en #${tag}`);
    triggerExit('later', tag);
  };

  const handleCreateCategory = async () => {
    const trimmed = newCatName.trim();
    if (!trimmed) return;
    const colors = ['#8b5cf6', '#ec4899', '#14b8a6', '#f97316', '#06b6d4'];
    const color = colors[Math.floor(Math.random() * colors.length)];
    const newCat: TriageCategory = {
      id: `custom-${Date.now()}`,
      name: trimmed,
      color,
      description: `Règle personnalisée pour ${trimmed}`,
      strictSenders: '[]',
      strictKeywords: '[]',
      priority: 2,
      suggestedAction: 'inbox',
      isSystem: false,
    };
    try {
      await invoke('save_triage_category', { category: newCat });
      setCategories(prev => [...prev, newCat]);
      setSelectedTag(trimmed);
      setNewCatName('');
      setShowAddCat(false);
      onNotify?.(`Catégorie "${trimmed}" créée.`);
    } catch (e) {
      console.warn('Erreur création catégorie:', e);
    }
  };

  // Asynchronously compute lightweight Laya prediction for the active card
  useEffect(() => {
    if (!currentCard || layaRunning) {
      setCurrentSuggestion(null);
      return;
    }
    let isCancelled = false;
    const input: LayaScoreInput = {
      messageId: currentCard.messageId || null,
      sender: currentCard.sender || currentCard.email || '',
      subject: currentCard.subject || '',
      snippet: currentCard.preview || '',
      body: currentCard.body || null,
    };
    invoke<LayaScoreResult>('laya_score_email', { input })
      .then(res => {
        if (!isCancelled) setCurrentSuggestion(res);
      })
      .catch(() => {
        if (!isCancelled) setCurrentSuggestion(null);
      });
    return () => {
      isCancelled = true;
    };
  }, [currentCard?.id, currentCard?.messageId, layaRunning]);

  // Keyboard navigation shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (grillMeItem || (e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        triggerExit('delete');
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        triggerExit('archive');
      } else if (e.key === 'ArrowUp' || e.key === 's' || e.key === 'S') {
        e.preventDefault();
        triggerExit('later', selectedTag);
      } else if (e.key === ' ' && currentSuggestion) {
        e.preventDefault();
        handleTagSelect(currentSuggestion.category);
      } else {
        const num = parseInt(e.key, 10);
        if (!isNaN(num) && num >= 1 && num <= categories.length) {
          e.preventDefault();
          const targetCat = categories[num - 1];
          if (targetCat) {
            handleTagSelect(targetCat.name);
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [grillMeItem, selectedTag, categories, triggerExit, currentSuggestion]);

  const runLayaDeepBatchLoop = async () => {
    try {
      const initialTotal = deepStats?.totalEmails ?? baseMails.length;
      let keepGoing = true;

      while (keepGoing) {
        const res = await invoke<DeepBatchTriageResult>('run_deep_laya_batch', {
          accountId: accountId || null,
          includeAllFolders: true,
          batchSize: 150,
        });

        const currentTriaged = res.totalEmails ? (res.totalEmails - res.remainingCount) : res.triagedCount;
        setLayaProgress({ current: currentTriaged, total: res.totalEmails || initialTotal });

        if (res.triagedCount === 0 || res.remainingCount === 0) {
          keepGoing = false;
          break;
        }


      }

      onNotify?.(`Triage Laya en profondeur terminé ! Tous les courriels de la boîte ont été classés.`);
      await loadDeepStats();
      await loadDeepCards(true);
      await loadTriagedIds();
    } catch (err) {
      console.error('run_deep_laya_batch error:', err);
      onNotify?.('Erreur lors du triage Laya en profondeur.');
    } finally {
      setLayaRunning(false);
      setLayaProgress(null);
    }
  };

  const runSmartDelete = async () => {
    if (!currentCard || smartDeleteRunning) return;
    setSmartDeleteRunning(true);
    try {
      const result = await invoke<{ status: string; reason: string }>('smart_delete_email', {
        input: {
          accountId: accountId || currentCard.accountId || '',
          threadId: currentCard.threadId || String(currentCard.id),
          messageId: currentCard.messageId || null,
          sender: currentCard.sender || currentCard.email,
          subject: currentCard.subject || '',
          snippet: currentCard.preview || '',
          body: currentCard.body || null,
        },
      });
      if (result.status === 'deleted') {
        onNotify?.('Courriel déplacé vers la corbeille par la suppression intelligente.');
        triggerExit('delete');
      } else {
        onNotify?.(`Suppression mise en attente : ${result.reason}`);
      }
    } catch (error) {
      console.warn('smart_delete_email error:', error);
      onNotify?.('Suppression intelligente indisponible : vérifiez que Laya est activé.');
    } finally {
      setSmartDeleteRunning(false);
    }
  };

  // Laya neural batch triage
  const runLayaTriage = async () => {
    if (layaRunning) return;
    if (includeAllFolders) {
      if (deepStats && deepStats.remainingCount === 0) {
        onNotify?.('Tous les courriels de la boîte sont déjà triés !');
        return;
      }
      setLayaRunning(true);
      const total = deepStats?.totalEmails ?? baseMails.length;
      const remaining = deepStats?.remainingCount ?? unprocessedMails.length;
      setLayaProgress({ current: total - remaining, total });
      void runLayaDeepBatchLoop();
    } else {
      if (unprocessedMails.length === 0) return;
      setLayaRunning(true);
      layaQueueRef.current = [...unprocessedMails];
      setLayaProgress({ current: 0, total: unprocessedMails.length });
      void processNextInLayaQueue();
    }
  };

  const processNextInLayaQueue = async () => {
    const queue = layaQueueRef.current;
    if (queue.length === 0) {
      setLayaRunning(false);
      setLayaProgress(null);
      onNotify?.('Triage Laya terminé ! Tous les messages ont été traitées.');
      return;
    }

    const currentMail = queue.shift()!;
    setLayaProgress(prev => prev ? { ...prev, current: prev.total - queue.length } : null);

    const input: LayaScoreInput = {
      messageId: currentMail.messageId || null,
      sender: currentMail.sender || currentMail.email || '',
      subject: currentMail.subject || '',
      snippet: currentMail.preview || '',
      body: currentMail.body || null,
    };

    try {
      const score = await invoke<LayaScoreResult>('laya_score_email', { input });
      if (score.isAmbiguous) {
        // Ambiguous prediction: pause queue and open Grill-Me overlay
        setGrillMeItem({ mail: currentMail, scoreResult: score });
      } else {
        // High confidence: classify automatically
        const action = score.action === 'trash' ? 'delete' : score.action === 'archive' ? 'archive' : 'later';
        await recordTriagedEmail(currentMail, score.category, action);
        swipeAction(action, score.category, currentMail.id);
        setTimeout(() => {
          void processNextInLayaQueue();
        }, 80);
      }
    } catch (err) {
      console.warn('Laya triage error:', err);
      setTimeout(() => {
        void processNextInLayaQueue();
      }, 50);
    }
  };

  // User resolves the Grill-Me dilemma
  const handleResolveGrillMe = async (categoryName: string, teachHarness: boolean) => {
    if (!grillMeItem) return;
    const { mail } = grillMeItem;
    setGrillMeItem(null);

    if (teachHarness) {
      const senderVal = mail.email || mail.sender;
      try {
        await invoke('harness_teach_rule', {
          categoryId: categoryName.toLowerCase(),
          sender: senderVal || null,
          keyword: mail.subject ? mail.subject.slice(0, 30) : null,
        });
      } catch (e) {
        console.warn('harness_teach_rule error:', e);
      }
    }

    await recordTriagedEmail(mail, categoryName, 'later');
    swipeAction('later', categoryName, mail.id);

    setTimeout(() => {
      void processNextInLayaQueue();
    }, 120);
  };

  const handleSkipGrillMe = () => {
    setGrillMeItem(null);
    setTimeout(() => {
      void processNextInLayaQueue();
    }, 50);
  };

  const dx = dragState.active ? dragState.currentX - dragState.startX : 0;
  const dy = dragState.active ? dragState.currentY - dragState.startY : 0;
  const rotation = Math.max(-14, Math.min(14, dx * 0.08));

  const isLeftActive = dx < -40 || exitAnimation === 'delete';
  const isRightActive = dx > 40 || exitAnimation === 'archive';
  const isTopActive = dy < -35 || exitAnimation === 'later';

  const getCardStyle = (): React.CSSProperties => {
    if (exitAnimation) return {};
    if (dragState.active) {
      let boxShadow = 'var(--shadow, 0 14px 38px rgba(0,0,0,0.15))';
      let borderColor = 'var(--theme-border, #dce2eb)';
      if (dx < -30) {
        borderColor = '#ef4444';
        boxShadow = '0 0 0 5px #ef444420, 0 18px 45px #ef444433';
      } else if (dx > 30) {
        borderColor = '#10b981';
        boxShadow = '0 0 0 5px #10b98120, 0 18px 45px #10b98133';
      } else if (dy < -30) {
        borderColor = '#f59e0b';
        boxShadow = '0 0 0 5px #f59e0b24, 0 18px 45px #f59e0b30';
      }
      return {
        transform: `translate(${dx}px, ${dy}px) rotate(${rotation}deg)`,
        transition: 'none',
        cursor: 'grabbing',
        borderColor,
        boxShadow,
      };
    }
    return {
      transform: 'translate(0px, 0px) rotate(0deg)',
      transition: 'transform 0.45s cubic-bezier(0.2, 0.78, 0.22, 1), box-shadow 0.3s ease, border-color 0.3s ease',
      cursor: 'grab',
    };
  };

  const getStampText = () => {
    if (dx < -45 || exitAnimation === 'delete') return 'SUPPRIMER • CORBEILLE';
    if (dx > 45 || exitAnimation === 'archive') return 'ARCHIVER • LU';
    if (dy < -40 || exitAnimation === 'later') return `RECLASSER → #${selectedTag.toUpperCase()}`;
    return '';
  };

  const stampText = getStampText();
  const stampOpacity = exitAnimation ? 1 : Math.min(1, Math.max(Math.abs(dx), Math.abs(dy)) / 100);

  const getCatColor = (cat: string) => {
    return DEFAULT_CATEGORY_COLORS[cat] || (categoryColors as Record<string, string>)[cat] || '#8b5cf6';
  };

  return (
    <section className="content-page swipe-page">
      <div className="eyebrow">UN PETIT GESTE À LA FOIS</div>
      <h1>Faisons un peu de place.</h1>
      <p className="page-subtitle">Un message, une décision, et l’esprit un peu plus léger.</p>

      {/* Zero Progress Bar */}
      <div
        className="zero-progress"
        role="progressbar"
        aria-valuenow={zeroPercent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-live="polite"
      >
        <div className="progress-icon"><Icon name="check" size={17} /></div>
        <div>
          <b>+{zeroPercent}% Inbox Zero • {remainingEmailsCount.toLocaleString()} restant{remainingEmailsCount > 1 ? 's' : ''}</b>
          <small>
            Ta boîte respire à {zeroPercent}% — {triagedEmailsCount.toLocaleString()} traité{triagedEmailsCount > 1 ? 's' : ''} sur {totalEmailsCount.toLocaleString()} au total ({totalFoldersCount} dossiers compris)
          </small>
        </div>
        <div className="progress-bar">
          <span style={{ width: `${zeroPercent}%` }} />
        </div>
      </div>

      {/* Header bar with Scope selector, filters and discrete AI triage button */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, margin: '14px 0', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {/* Scope Selector: All Folders vs Inbox Only */}
          <div className="swipe-filters" role="group" aria-label="Portée de tri" style={{ background: 'var(--theme-raised, rgba(0,0,0,0.04))', padding: '2px' }}>
            <button
              type="button"
              className={`filter-btn ${includeAllFolders ? 'active' : ''}`}
              onClick={() => setIncludeAllFolders(true)}
              title="Trier l'ensemble des courriels de la boîte dans tous les dossiers"
            >
              <Icon name="cloud" size={12} /> Boîte complète ({deepStats ? `${deepStats.totalEmails.toLocaleString()} courriels` : 'Tous dossiers'})
            </button>
            <button
              type="button"
              className={`filter-btn ${!includeAllFolders ? 'active' : ''}`}
              onClick={() => setIncludeAllFolders(false)}
              title="Trier uniquement les courriels de la boîte de réception"
            >
              <Icon name="mail" size={12} /> Boîte de réception uniquement
            </button>
          </div>

          <div className="swipe-filters" role="tablist" aria-label="Filtres de tri">
            {['Tous', ...categories.map(category => category.name)].map(tab => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={filter === tab}
                className={`filter-btn ${filter === tab ? 'active' : ''}`}
                onClick={() => setFilter(tab)}
              >
                {tab === 'Tous' ? 'Tout le courrier' : tab}
              </button>
            ))}
            {categories.map(c => (
              <button
                key={c.id}
                type="button"
                role="tab"
                aria-selected={filter === c.name}
                className={`filter-btn ${filter === c.name ? 'active' : ''}`}
                onClick={() => setFilter(c.name)}
              >
                {c.name}
              </button>
            ))}
          </div>
        </div>

        {/* View Mode Selector: Unprocessed vs All */}
        <div className="swipe-view-mode" role="group" aria-label="Mode d'affichage" style={{ background: 'var(--theme-raised, rgba(0,0,0,0.04))', padding: '2px' }}>
          <button
            type="button"
            className={`view-mode-btn ${viewMode === 'unprocessed' ? 'active' : ''}`}
            onClick={() => handleViewModeChange('unprocessed')}
            title="Afficher uniquement les courriels non triés (aucun filtre trié)"
          >
            <Icon name="shield-check" size={12} /> Non trié
          </button>
          <button
            type="button"
            className={`view-mode-btn ${viewMode === 'all' ? 'active' : ''}`}
            onClick={() => handleViewModeChange('all')}
            title="Afficher tous les courriels (tous dossiers inclus)"
          >
            <Icon name="cloud" size={12} /> Tout
          </button>
        </div>

        {/* Laya Neural Triage Button */}
        <button
          type="button"
          onClick={runLayaTriage}
          disabled={layaRunning || remainingEmailsCount === 0}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 7,
            padding: '7px 14px',
            borderRadius: 10,
            background: layaRunning
              ? 'var(--theme-raised, #e2e8f0)'
              : 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
            color: layaRunning ? 'var(--theme-muted, #64748b)' : '#ffffff',
            border: 'none',
            fontWeight: 600,
            fontSize: 12,
            cursor: layaRunning || remainingEmailsCount === 0 ? 'not-allowed' : 'pointer',
            boxShadow: layaRunning ? 'none' : '0 3px 12px rgba(245, 158, 11, 0.3)',
            transition: 'all 0.2s ease',
          }}
          title="Trier automatiquement les emails avec le modèle neuronal Laya"
        >
          <Icon name="search-magnifying-glass" size={14} />
          <span>{layaRunning ? `Triage Laya (${layaProgress?.current || 0}/${layaProgress?.total || 0})…` : 'Trier avec Laya IA'}</span>
        </button>
      </div>

      {/* Main Swipe Stage */}
      <div className="swipe-stage">
        <div className={`swipe-cue cue-left ${isLeftActive ? 'cue-active' : ''}`} aria-hidden="true">
          <span><Icon name="trash-full" size={18} /></span>
          <b>SUPPRIMER</b>
          <small>Touche A ou ←</small>
        </div>

        <div className={`swipe-cue cue-top ${isTopActive ? 'cue-active' : ''}`} aria-hidden="true">
          <span><Icon name="tag" size={18} /></span>
          <b>RECLASSER</b>
          <small>Touche S ou ↑</small>
        </div>

        <div className={`swipe-cue cue-right ${isRightActive ? 'cue-active' : ''}`} aria-hidden="true">
          <span><Icon name="folder-check" size={18} /></span>
          <b>ARCHIVER</b>
          <small>Touche D ou →</small>
        </div>

        {/* Quick Tags Popover */}
        {showQuickTags && (
          <div className="swipe-quick-tags" role="menu" aria-label="Choisir une catégorie pour reclasser">
            {categories.map(cat => (
              <button
                key={cat.id}
                type="button"
                className={`quick-tag-chip ${selectedTag === cat.name ? 'active' : ''}`}
                style={{ '--tag-color': cat.color } as React.CSSProperties}
                onClick={() => handleTagSelect(cat.name)}
              >
                <span className="quick-tag-dot" />
                {cat.name}
              </button>
            ))}
            {showAddCat ? (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: 'var(--theme-surface)', padding: '2px 6px', borderRadius: 8, border: '1px solid var(--theme-border)' }}>
                <input
                  type="text"
                  placeholder="Nom…"
                  value={newCatName}
                  onChange={e => setNewCatName(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') void handleCreateCategory();
                    if (e.key === 'Escape') setShowAddCat(false);
                  }}
                  autoFocus
                  style={{ width: 80, fontSize: 11, background: 'transparent', border: 'none', color: 'inherit', outline: 'none' }}
                />
                <button type="button" onClick={() => void handleCreateCategory()} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 2 }}>
                  <Icon name="check" size={12} />
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="quick-tag-chip"
                onClick={() => setShowAddCat(true)}
                style={{ borderStyle: 'dashed', opacity: 0.8 }}
                title="Ajouter une nouvelle catégorie"
              >
                <Icon name="plus" size={12} />
                Ajouter
              </button>
            )}
          </div>
        )}

        {/* Background stack cards */}
        {nextCardTwo && <article className="swipe-card swipe-card-back swipe-card-back-two" aria-hidden="true" />}
        {nextCardOne && (
          <article className="swipe-card swipe-card-back swipe-card-back-one" aria-hidden="true">
            <div className="swipe-card-top">
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <span className="category-chip" style={{ '--tag-color': getCatColor(nextCardOne.category) } as React.CSSProperties}>
                  {nextCardOne.category}
                </span>
                {nextCardOne.imapFolder && (
                  <span
                    className="category-chip"
                    style={{
                      background: 'var(--theme-raised, rgba(148, 163, 184, 0.15))',
                      color: 'var(--theme-text)',
                      border: '1px solid var(--theme-border, rgba(148, 163, 184, 0.3))',
                      fontSize: 11,
                    }}
                  >
                    <Icon name="folder" size={12} /> {nextCardOne.imapFolder}
                  </span>
                )}
              </div>
              <span>{nextCardOne.time}</span>
            </div>
            <span className="swipe-avatar" style={{ background: nextCardOne.color }}>{nextCardOne.initials}</span>
            <h2>{nextCardOne.sender}</h2>
            <span className="swipe-email">{nextCardOne.email}</span>
            <h3>{nextCardOne.subject || '(Sans objet)'}</h3>
            <p>{nextCardOne.preview || nextCardOne.body}</p>
          </article>
        )}

        {/* Current Active Card */}
        {currentCard ? (
          <article
            ref={cardRef}
            className={`swipe-card card-top ${exitAnimation ? `exit-${exitAnimation}` : ''}`}
            style={getCardStyle()}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            role="region"
            aria-label={`Courriel de ${currentCard.sender}`}
          >
            {stampText && (
              <div
                className="swipe-stamp"
                style={{
                  opacity: stampOpacity,
                  color: dx < -30 ? '#ef4444' : dx > 30 ? '#10b981' : '#f59e0b',
                  transform: `translate(-50%, -50%) rotate(${rotation > 0 ? 8 : -8}deg) scale(${0.75 + stampOpacity * 0.25})`,
                }}
              >
                {stampText}
              </div>
            )}
            <div className="swipe-card-top">
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <span className="category-chip" style={{ '--tag-color': getCatColor(currentCard.category) } as React.CSSProperties}>
                  {currentCard.category}
                </span>
                {currentCard.imapFolder && (
                  <span
                    className="category-chip"
                    style={{
                      background: 'var(--theme-raised, rgba(148, 163, 184, 0.15))',
                      color: 'var(--theme-text)',
                      border: '1px solid var(--theme-border, rgba(148, 163, 184, 0.3))',
                      fontSize: 11,
                    }}
                    title={`Dossier source : ${currentCard.imapFolder}`}
                  >
                    <Icon name="folder" size={12} /> {currentCard.imapFolder}
                  </span>
                )}
              </div>
              <span>{currentCard.time}</span>
            </div>
            <span className="swipe-avatar" style={{ background: currentCard.color }}>{currentCard.initials}</span>
            <h2>{currentCard.sender}</h2>
            <span className="swipe-email">{currentCard.email}</span>

            {/* In-place discrete Laya suggestion */}
            {currentSuggestion && (
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  width: '100%',
                  padding: '5px 10px',
                  borderRadius: 8,
                  background: 'rgba(217, 119, 6, 0.08)',
                  border: '1px solid rgba(217, 119, 6, 0.25)',
                  fontSize: 12,
                  marginTop: 6,
                  marginBottom: 8,
                  boxSizing: 'border-box',
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Icon name="shield-check" size={12} />
                  <span><b>Laya suggère :</b> {currentSuggestion.category}</span>
                  <span style={{ opacity: 0.65, fontSize: 11 }}>({Math.round(currentSuggestion.confidence * 100)}%)</span>
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleTagSelect(currentSuggestion.category);
                  }}
                  style={{
                    background: 'var(--theme-accent, #d97706)',
                    color: '#ffffff',
                    border: 'none',
                    borderRadius: 6,
                    padding: '3px 8px',
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                  title="Appliquer cette suggestion (ou appuyer sur Espace)"
                >
                  Appliquer (Espace)
                </button>
              </div>
            )}

            <h3>{currentCard.subject || '(Sans objet)'}</h3>
            <p>{currentCard.preview || currentCard.body}</p>
          </article>
        ) : (
          <div className="swipe-card swipe-empty" role="status">
            <span><Icon name="sun" size={28} /></span>
            <h2>Tout est à sa place !</h2>
            <p>
              {remainingEmailsCount === 0
                ? `L'intégralité des ${totalEmailsCount.toLocaleString()} courriels de la boîte (${totalFoldersCount} dossiers compris) a été triée. Bravo pour ce moment de clarté !`
                : `Aucun courriel pour ce filtre. ${remainingEmailsCount.toLocaleString()} courriel(s) restant(s) dans la boîte.`}
            </p>
          </div>
        )}
      </div>

      {/* Proposed categories for instant 1-click or 1-key triage */}
      {currentCard && (
        <div
          className="swipe-category-actions"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            flexWrap: 'wrap',
            margin: '16px auto 6px',
            maxWidth: 640,
          }}
        >
          <span style={{ fontSize: 11, fontWeight: 700, opacity: 0.6, marginRight: 2 }}>
            Reclasser en :
          </span>
          {categories.map((cat, idx) => (
            <button
              key={cat.id || cat.name}
              type="button"
              className="quick-tag-chip"
              style={{
                '--tag-color': cat.color,
                cursor: 'pointer',
                padding: '6px 12px',
                borderRadius: 8,
                fontSize: 12,
                fontWeight: 600,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                background: selectedTag === cat.name ? `${cat.color}22` : 'var(--theme-surface)',
                border: `1px solid ${selectedTag === cat.name ? cat.color : 'var(--theme-border)'}`,
                color: 'var(--theme-text)',
                transition: 'all 0.15s ease',
              } as React.CSSProperties}
              onClick={() => handleTagSelect(cat.name)}
              title={`Reclasser ce courriel en ${cat.name} (Touche ${idx + 1})`}
            >
              <span className="quick-tag-dot" style={{ backgroundColor: cat.color }} />
              <span>{cat.name}</span>
              {currentSuggestion?.category === cat.name && (
                <Icon name="shield-check" size={12} style={{ fontSize: 10, color: '#f59e0b' }} />
              )}
              {idx < 9 && (
                <kbd
                  style={{
                    fontSize: 10,
                    fontWeight: 700,
                    padding: '1px 5px',
                    borderRadius: 3,
                    background: 'var(--theme-raised, #e2e8f0)',
                    opacity: 0.7,
                  }}
                >
                  {idx + 1}
                </kbd>
              )}
            </button>
          ))}
        </div>
      )}

      {/* Manual Triage Control Buttons */}
      <footer className="swipe-controls">
        <button
          type="button"
          className="swipe-btn delete"
          onClick={() => triggerExit('delete')}
          disabled={!currentCard || !!exitAnimation}
          title="Supprimer (A ou ←)"
          aria-label="Supprimer"
        >
          <Icon name="trash-full" size={20} />
        </button>
        <button
          type="button"
          className={`swipe-btn later ${showQuickTags ? 'active' : ''}`}
          onClick={() => setShowQuickTags(v => !v)}
          disabled={!currentCard || !!exitAnimation}
          title="Reclasser avec un tag (S ou ↑)"
          aria-label="Reclasser"
        >
          <Icon name="tag" size={20} />
        </button>
        <button
          type="button"
          className="swipe-btn smart-delete"
          onClick={() => void runSmartDelete()}
          disabled={!currentCard || !!exitAnimation || smartDeleteRunning}
          title="Supprimer automatiquement uniquement si Laya est très sûre"
          aria-label="Suppression intelligente"
        >
          <Icon name="shield-check" size={20} />
        </button>
        <button
          type="button"
          className="swipe-btn archive"
          onClick={() => triggerExit('archive')}
          disabled={!currentCard || !!exitAnimation}
          title="Archiver (D ou →)"
          aria-label="Archiver"
        >
          <Icon name="check" size={20} />
        </button>

        {/* Empty-state controls: Review & Reset */}
        {filteredMails.length === 0 && (
          <>
            <button
              type="button"
              className="swipe-btn reset"
              onClick={async () => {
                try {
                  await invoke('deep_clear_all_triage_tags', { accountId: accountId || null });
                  setTriagedIds(new Set());
                  setDeepCards([]);
                  setViewMode('unprocessed');
                  setFilter('Tous');
                  await loadDeepStats();
                  await loadTriagedIds();
                  await loadDeepCards(true, 'unprocessed');
                  onNotify?.('Triage réinitialisé avec succès.');
                } catch (error) {
                  console.warn('deep_clear_all_triage_tags error:', error);
                  onNotify?.('Erreur lors de la réinitialisation du tri.');
                }
              }}
              disabled={layaRunning}
              title="Remettre à zéro la vue"
            >
              <Icon name="arrow-reload-02" size={20} /> Réinitialiser
            </button>
            <button
              type="button"
              className="swipe-btn review"
              onClick={() => handleViewModeChange('all')}
              disabled={layaRunning || deepCards.length === 0}
              title="Examiner les courriels non triés"
            >
              <Icon name="eye-off" size={20} /> Revoir
            </button>
          </>
        )}
      </footer>

      {/* Keyboard navigation hints */}
      <div className="keyboard-hints" aria-hidden="true">
        <span><kbd>A</kbd> Supprimer</span>
        <span><kbd>D</kbd> Archiver</span>
        <span><kbd>1</kbd>–<kbd>{Math.min(9, categories.length)}</kbd> Reclasser</span>
        {currentSuggestion && <span><kbd>Espace</kbd> Valider IA ({currentSuggestion.category})</span>}
      </div>

      {/* Grill-Me Ambiguity Overlay */}
      {grillMeItem && (
        <GrillMeOverlay
          mail={grillMeItem.mail}
          scoreResult={grillMeItem.scoreResult}
          categories={categories}
          onResolve={handleResolveGrillMe}
          onSkip={handleSkipGrillMe}
        />
      )}
    </section>
  );
}
