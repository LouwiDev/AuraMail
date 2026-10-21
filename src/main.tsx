import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { getCurrentWindow } from '@tauri-apps/api/window';
import './style.css';
import { Icon } from './coolicons';

type Mail = {
  id: number; sender: string; email: string; subject: string; preview: string; body: string;
  category: 'Urgent' | 'Factures' | 'Newsletters' | 'Dev' | 'Personnel';
  time: string; initials: string; color: string; unread?: boolean; starred?: boolean; amount?: number; status?: 'inbox' | 'archive' | 'trash' | 'sent';
};

const initialMails: Mail[] = [
  { id: 1, sender: 'Camille Laurent', email: 'camille@studio-nova.fr', subject: 'On valide le concept pour lundi ?', preview: 'J’ai rassemblé les retours de toute l’équipe. Le nouveau moodboard est superbe…', body: 'Bonjour Alex,\n\nJ’ai rassemblé les retours de toute l’équipe. Le nouveau moodboard est superbe, on est tous alignés sur la direction.\n\nTu peux nous envoyer la version finale d’ici lundi matin ? On la présentera au client dans la foulée.\n\nMerci et bon week-end !\nCamille', category: 'Urgent', time: '10:42', initials: 'CL', color: '#f2c6b8', unread: true, starred: true },
  { id: 2, sender: 'Notion', email: 'team@notion.so', subject: 'Votre semaine en un coup d’œil', preview: '12 tâches terminées · 3 nouveaux commentaires · L’espace Produit bouge…', body: 'Votre résumé hebdomadaire est prêt. 12 tâches terminées, 3 nouveaux commentaires et 2 pages consultées. Toute votre équipe avance dans la même direction.', category: 'Newsletters', time: '09:18', initials: 'N', color: '#151515', unread: true },
  { id: 3, sender: 'La Banque Postale', email: 'notifications@labanquepostale.fr', subject: 'Votre relevé mensuel est disponible', preview: 'Retrouvez dès maintenant votre relevé de compte du mois de septembre…', body: 'Bonjour, votre relevé mensuel de septembre est désormais disponible dans votre espace client sécurisé. Le montant total de vos opérations est de 2 480,32 €. Connectez-vous à votre espace pour consulter le détail.', category: 'Factures', time: 'Hier', initials: 'BP', color: '#f5ce4f', amount: 2480.32 },
  { id: 4, sender: 'Léa Martin', email: 'lea.martin@gmail.com', subject: 'Pour notre dîner de jeudi 🍷', preview: 'J’ai réservé cette petite adresse près du canal dont je t’avais parlé…', body: 'Coucou ! J’ai réservé cette petite adresse près du canal dont je t’avais parlé. 20 h jeudi, ça te dit ? La carte est dingue et ils ont une super terrasse (si le temps est avec nous cette fois 😅). À très vite !', category: 'Personnel', time: 'Hier', initials: 'LM', color: '#cdadf1' },
  { id: 5, sender: 'GitHub', email: 'notifications@github.com', subject: '[auramail] Pull request #48 prête', preview: 'Maya Chen souhaite fusionner 3 commits dans main…', body: 'Maya Chen propose de fusionner la branche feature/smart-categorization dans main. 3 commits, 14 fichiers modifiés. Les vérifications CI passent. Review demandée sur le module de classification.', category: 'Dev', time: 'Mar.', initials: 'GH', color: '#26252c', unread: true },
  { id: 6, sender: 'Air France', email: 'info@mail.airfrance.com', subject: 'Votre facture de voyage AF 1284', preview: 'Votre reçu électronique pour le vol Paris–Lisbonne est disponible…', body: 'Merci d’avoir choisi Air France. Retrouvez le reçu de votre voyage Paris–Lisbonne. Montant TTC : 186,40 €. Référence : AF-2025-1284.', category: 'Factures', time: 'Lun.', initials: 'AF', color: '#9cbcf5', amount: 186.40 },
  { id: 7, sender: 'Mélanie Petit', email: 'melanie@ateliercommun.fr', subject: 'Quelques idées pour notre atelier', preview: 'Je te partage le doc avec les inspirations que j’ai trouvées…', body: 'Hello ! Je te partage le doc avec les inspirations que j’ai trouvées ce week-end. Dis-moi ce que tu en penses et on en discute lors de notre point mercredi.', category: 'Personnel', time: 'Lun.', initials: 'MP', color: '#f2b4c7' },
  { id: 8, sender: 'The Gentlewoman', email: 'hello@thegentlewoman.co.uk', subject: 'A little something for your Sunday', preview: 'This week: on making things that last, with Margaret Howell…', body: 'This week in The Gentlewoman: an honest conversation about making things that last, our conversation with Margaret Howell, and a playlist for slower Sundays.', category: 'Newsletters', time: 'Dim.', initials: 'G', color: '#82a887' },
];
function readMails(): Mail[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem('auramail-mailbox') ?? 'null');
    if (Array.isArray(stored) && stored.every((mail: unknown) => typeof mail === 'object' && mail !== null && typeof (mail as Mail).id === 'number' && typeof (mail as Mail).sender === 'string' && typeof (mail as Mail).subject === 'string')) return stored as Mail[];
  } catch { /* Discard invalid or unavailable local storage; keep the sample inbox. */ }
  return initialMails;
}
function useOllama() {
  const [model, setModel] = useState('');
  const [available, setAvailable] = useState(false);
  const [cloudOnly, setCloudOnly] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const detect = async () => {
      try {
        const response = await fetch('/api/ollama/api/tags');
        if (!response.ok) throw new Error(`Ollama responded ${response.status}`);
        const result: unknown = await response.json();
        const models = typeof result === 'object' && result !== null && Array.isArray((result as { models?: unknown }).models) ? (result as { models: { name?: string }[] }).models : [];
        const localModels = models.filter(candidate => candidate.name && !candidate.name.toLowerCase().endsWith('-cloud'));
        if (!cancelled) {
          setAvailable(localModels.length > 0);
          setCloudOnly(models.length > 0 && localModels.length === 0);
          setModel(localModels[0]?.name ?? models[0]?.name ?? '');
        }
      } catch { if (!cancelled) { setAvailable(false); setCloudOnly(false); setModel(''); } }
    };
    void detect();
    return () => { cancelled = true; };
  }, []);
  const complete = async (prompt: string, emails: Mail[]) => {
    if (!available) throw new Error('Aucun modèle Ollama local installé. Pour protéger vos courriels, les modèles Ollama Cloud sont désactivés.');
    const context = emails.filter(mail => !mail.status || mail.status === 'inbox').map(mail => `De: ${mail.sender} <${mail.email}> | Sujet: ${mail.subject} | Catégorie: ${categoryNames[mail.category]} | Extrait: ${mail.body}`).join('\n');
    const response = await fetch('/api/ollama/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, stream: false, messages: [{ role: 'system', content: `Tu es Aura, assistant email bienveillant et privé. Réponds en français, de façon précise et concise, en t'appuyant uniquement sur la boîte de réception ci-dessous. Si tu ne trouves pas, dis-le clairement. Cite les expéditeurs pertinents.\\n\\nBOÎTE DE RÉCEPTION :\n${context}` }, { role: 'user', content: prompt }] }),
      signal: AbortSignal.timeout(90000),
    });
    if (!response.ok) throw new Error(`Ollama a répondu ${response.status}`);
    const result: unknown = await response.json();
    const content = typeof result === 'object' && result !== null && typeof (result as { message?: { content?: unknown } }).message?.content === 'string' ? (result as { message: { content: string } }).message.content : '';
    if (!content.trim()) throw new Error('Ollama a renvoyé une réponse vide.');
    return content.trim();
  };
  return { model, available, cloudOnly, complete };
}
const categoryColors: Record<Mail['category'], string> = { Urgent: '#f43f5e', Factures: '#10a981', Newsletters: '#a855f7', Dev: '#3b82f6', Personnel: '#f59e0b' };
const categoryNames: Record<Mail['category'], string> = { Urgent: 'Urgent', Factures: 'Factures', Newsletters: 'Newsletters', Dev: 'Dev & GitHub', Personnel: 'Personnel' };
const bentoCategories: Mail['category'][] = ['Urgent', 'Factures', 'Newsletters', 'Dev', 'Personnel'];
type MailViewMode = 'bento' | 'list';
const readMailViewMode = (): MailViewMode => {
  try { return localStorage.getItem('auramail-view-mode') === 'list' ? 'list' : 'bento'; }
  catch { return 'bento'; }
};
type View = 'inbox' | 'dashboard' | 'swipe' | 'copilot' | 'settings';
const navItems: { id: View; label: string; icon: string }[] = [
  { id: 'inbox', label: 'Boîte de réception', icon: 'mail-open' }, { id: 'dashboard', label: 'Vue d’ensemble', icon: 'chart-line' },
  { id: 'swipe', label: 'Nettoyage', icon: 'archive' }, { id: 'copilot', label: 'Aura Copilot', icon: 'chat-circle' },
];
function App() {
  const [isDesktopApp, setIsDesktopApp] = useState(false);
  const [isWindowMaximized, setIsWindowMaximized] = useState(false);
  const ollama = useOllama();
  const [mails, setMails] = useState<Mail[]>(readMails);
  const [view, setView] = useState<View>('inbox');
  const [selectedId, setSelectedId] = useState(1);
  const [folder, setFolder] = useState('Tout le courrier');
  const [mailViewMode, setMailViewMode] = useState<MailViewMode>(readMailViewMode);
  const [customFolders, setCustomFolders] = useState<string[]>(() => { try { const saved: unknown = JSON.parse(localStorage.getItem('auramail-folders') ?? '[]'); return Array.isArray(saved) ? saved.filter((name): name is string => typeof name === 'string') : []; } catch { return []; } });
  const [mailFolders, setMailFolders] = useState<Record<number, string>>(() => { try { const saved: unknown = JSON.parse(localStorage.getItem('auramail-mail-folders') ?? '{}'); return typeof saved === 'object' && saved !== null && !Array.isArray(saved) ? saved as Record<number, string> : {}; } catch { return {}; } });
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [showMoveMenu, setShowMoveMenu] = useState(false);
  const [query, setQuery] = useState('');
  const [showCompose, setShowCompose] = useState(false);
  const [toast, setToast] = useState('');
  const [chatInput, setChatInput] = useState('');
  const [chatMessages, setChatMessages] = useState<{ role: 'user' | 'assistant'; text: string }[]>([]);
  const [chatLoading, setChatLoading] = useState(false);
  const [filterCategory, setFilterCategory] = useState('Tous');
  const [drafts, setDrafts] = useState<{ to: string; subject: string; body: string; updatedAt: string }[]>(() => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem('auramail-drafts') ?? '[]');
      return Array.isArray(stored) && stored.every((draft: unknown) => typeof draft === 'object' && draft !== null && typeof (draft as { to?: unknown }).to === 'string') ? stored : [];
    } catch { return []; }
  });
  const [undoMail, setUndoMail] = useState<Mail | null>(null);
  const [mailboxBin, setMailboxBin] = useState<Mail[]>(() => { try { const bin: unknown = JSON.parse(localStorage.getItem('auramail-trash') ?? '[]'); return Array.isArray(bin) ? bin as Mail[] : []; } catch { return []; } });
  const [sentMails, setSentMails] = useState<Mail[]>(() => {
    try { const saved: unknown = JSON.parse(localStorage.getItem('auramail-sent') ?? '[]'); return Array.isArray(saved) ? saved as Mail[] : []; } catch { return []; }
  });
  const [settingsTab, setSettingsTab] = useState('Fournisseurs IA');
  const [isDarkTheme, setIsDarkTheme] = useState(() => {
    try { return localStorage.getItem('auramail-theme') === 'dark'; } catch { return false; }
  });
  useEffect(() => {
    document.documentElement.dataset.theme = isDarkTheme ? 'dark' : 'light';
    try { localStorage.setItem('auramail-theme', isDarkTheme ? 'dark' : 'light'); } catch { /* Theme remains active for this session. */ }
  }, [isDarkTheme]);
  const [composeTo, setComposeTo] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  useEffect(() => {
    let unlistenResize: (() => void) | undefined;
    let active = true;
    if (!(window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__) return;
    setIsDesktopApp(true);
    const appWindow = getCurrentWindow();
    void appWindow.isMaximized().then(value => { if (active) setIsWindowMaximized(value); });
    void appWindow.onResized(() => {
      void appWindow.isMaximized().then(value => { if (active) setIsWindowMaximized(value); });
    }).then(unlisten => { if (active) unlistenResize = unlisten; else unlisten(); });
    return () => { active = false; unlistenResize?.(); };
  }, []);
  const inboxMails = mails.filter(mail => !mail.status || mail.status === 'inbox');
  const swipeMail = filterCategory === 'Tous' ? inboxMails.find(mail => mail.id === selectedId) ?? inboxMails[0] : inboxMails.find(mail => filterCategory === 'Notifications' ? mail.category === 'Dev' : filterCategory === 'Promotions' ? mail.category === 'Newsletters' : mail.category === filterCategory) ?? null;
  const visibleMails = useMemo(() => (folder === 'Corbeille' ? mailboxBin : folder === 'Envoyés' ? sentMails : folder === 'Archivés' ? mails.filter(mail => mail.status === 'archive') : mails).filter(mail => {
    const isInbox = folder === 'Corbeille' ? true : !mail.status || mail.status === 'inbox';
    const folderMatch = folder === 'Tout le courrier' ? isInbox
      : folder === 'Non lus' ? isInbox && Boolean(mail.unread)
      : folder === 'Favoris' ? isInbox && Boolean(mail.starred)
      : folder === 'Envoyés' ? mail.status === 'sent'
      : folder === 'Corbeille' || folder === 'Archivés' ? true
      : customFolders.includes(folder) ? isInbox && mailFolders[mail.id] === folder
      : isInbox && mail.category === folder;
    const textMatch = `${mail.sender} ${mail.email} ${mail.subject} ${mail.preview}`.toLocaleLowerCase('fr').includes(query.toLocaleLowerCase('fr'));
    return folderMatch && textMatch;
  }), [mails, mailboxBin, sentMails, folder, query, customFolders, mailFolders]);
  const selected = visibleMails.find(mail => mail.id === selectedId) ?? visibleMails[0];
  const visibleCategories = folder === 'Tout le courrier' ? bentoCategories : bentoCategories.filter(category => visibleMails.some(mail => mail.category === category));
  const notify = (message: string) => { setToast(message); window.setTimeout(() => setToast(''), 2600); };
  const updateMail = (id: number, patch: Partial<Mail>) => setMails(current => current.map(mail => mail.id === id ? { ...mail, ...patch } : mail));
  useEffect(() => { try { localStorage.setItem('auramail-mailbox', JSON.stringify(mails)); } catch { notify('Stockage local indisponible · les changements ne seront pas conservés après fermeture'); } }, [mails]);
  useEffect(() => { try { localStorage.setItem('auramail-drafts', JSON.stringify(drafts)); } catch { notify('Impossible de conserver les brouillons localement'); } }, [drafts]);
  useEffect(() => { try { localStorage.setItem('auramail-trash', JSON.stringify(mailboxBin)); } catch { notify('Impossible de conserver la corbeille localement'); } }, [mailboxBin]);
  useEffect(() => { try { localStorage.setItem('auramail-sent', JSON.stringify(sentMails)); } catch { notify('Impossible de conserver les brouillons envoyés localement'); } }, [sentMails]);
  useEffect(() => { try { localStorage.setItem('auramail-folders', JSON.stringify(customFolders)); } catch { notify('Impossible de conserver les dossiers localement'); } }, [customFolders]);
  useEffect(() => { try { localStorage.setItem('auramail-view-mode', mailViewMode); } catch { notify('Préférence d’affichage conservée pour cette session uniquement'); } }, [mailViewMode]);
  useEffect(() => { try { localStorage.setItem('auramail-mail-folders', JSON.stringify(mailFolders)); } catch { notify('Impossible de conserver le classement localement'); } }, [mailFolders]);
  const createFolder = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = newFolderName.trim();
    if (!name) return;
    const reservedNames = ['Tout le courrier', 'Non lus', 'Favoris', 'Archivés', 'Envoyés', 'Corbeille', ...Object.values(categoryNames)];
    if ([...reservedNames, ...customFolders].some(folderName => folderName.toLocaleLowerCase('fr') === name.toLocaleLowerCase('fr'))) { notify('Ce nom de dossier est déjà utilisé'); return; }
    setCustomFolders(current => [...current, name]);
    setFolder(name);
    setView('inbox');
    setNewFolderName('');
    setShowNewFolder(false);
    notify(`Dossier « ${name} » créé sur cet appareil`);
  };
  const moveMailToFolder = (id: number, destination: string) => {
    setMailFolders(current => ({ ...current, [id]: destination }));
    setFolder(destination);
    setSelectedId(id);
    setView('inbox');
    setShowMoveMenu(false);
    notify(`Message déplacé dans « ${destination} » sur cet appareil`);
  };
  const removeMail = (id: number, message: string) => {
    const removed = mails.find(mail => mail.id === id);
    if (!removed) return;
    setUndoMail(removed);
    setMails(current => current.filter(mail => mail.id !== id));
    setMailboxBin(current => [...current.filter(mail => mail.id !== id), { ...removed, status: 'trash' }]);
    notify(message);
  };
  const archiveMail = (id: number) => {
    const mail = mails.find(item => item.id === id);
    if (!mail) return;
    setUndoMail(mail);
    setMails(current => current.map(item => item.id === id ? { ...item, status: 'archive' } : item));
    setSelectedId(visibleMails.find(item => item.id !== id)?.id ?? -1);
    notify('Courriel archivé · ⌘ Z pour annuler');
  };
  const restoreLastMail = () => {
    if (!undoMail) return;
    if (undoMail.status === 'trash') setMailboxBin(current => current.filter(mail => mail.id !== undoMail.id));
    setMails(current => current.some(mail => mail.id === undoMail.id) ? current.map(mail => mail.id === undoMail.id ? undoMail : mail) : [...current, undoMail].sort((a, b) => initialMails.findIndex(mail => mail.id === a.id) - initialMails.findIndex(mail => mail.id === b.id)));
    setSelectedId(undoMail.id);
    setUndoMail(null);
    notify('Action annulée · le message est de retour');
  };
  const changeView = (next: View) => { setView(next); if (next === 'inbox') { setFolder('Tout le courrier'); setSelectedId(inboxMails[0]?.id ?? 1); } };
  const sendChat = async (text = chatInput) => {
    if (!text.trim() || chatLoading) return;
    const question = text.trim();
    if (!ollama.available) { notify('Copilote local indisponible · démarrez Ollama pour poser une question.'); return; }
    setChatMessages(current => [...current, { role: 'user', text: question }]);
    setChatInput('');
    setChatLoading(true);
    try {
      const answer = await ollama.complete(question, mails);
      setChatMessages(current => [...current, { role: 'assistant', text: answer }]);
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Connexion à Ollama indisponible.';
      setChatMessages(current => [...current, { role: 'assistant', text: `${reason} Vérifiez que le serveur Ollama et un modèle local sont disponibles. Aucune réponse artificielle n’a été présentée comme venant de l’IA.` }]);
    } finally { setChatLoading(false); }
  };
  const swipeAction = (action: 'archive' | 'delete' | 'later') => {
    if (!swipeMail) { notify('Aucun message dans cette catégorie'); return; }
    if (action !== 'later') {
      setUndoMail(swipeMail);
      if (action === 'archive') setMails(current => current.map(mail => mail.id === swipeMail.id ? { ...mail, status: 'archive' } : mail));
      else {
        setMails(current => current.filter(mail => mail.id !== swipeMail.id));
        setMailboxBin(current => [...current, { ...swipeMail, status: 'trash' }]);
      }
      const nextMail = mails.find(mail => mail.id !== swipeMail.id && (!mail.status || mail.status === 'inbox'));
      setSelectedId(nextMail?.id ?? swipeMail.id);
    } else {
      setSelectedId(mails.find(mail => mail.id !== swipeMail.id && (!mail.status || mail.status === 'inbox'))?.id ?? swipeMail.id);
    }
    notify(action === 'archive' ? 'Bien rangé · ⌘ Z pour annuler' : action === 'delete' ? 'Courriel supprimé · ⌘ Z pour annuler' : 'Mis de côté pour plus tard');
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      const isTyping = target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
      const isModifier = event.metaKey || event.ctrlKey;
      if (isModifier && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        document.querySelector<HTMLInputElement>('.search-box input')?.focus();
        return;
      }
      if (isModifier && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        restoreLastMail();
        return;
      }
      if (event.key === 'Escape' && showCompose) { setShowCompose(false); return; }
      if (isTyping || showCompose || view !== 'swipe' || isModifier || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === 'a') swipeAction('archive');
      if (key === 'd') swipeAction('delete');
      if (key === 'k') swipeAction('later');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [view, showCompose, undoMail, mails, swipeMail, selectedId]);
  const unreadCount = inboxMails.filter(mail => mail.unread).length;
  const priorityMails = inboxMails.filter(mail => mail.category === 'Urgent');
  const responseMails = inboxMails.filter(mail => mail.category === 'Personnel');
  const invoices = inboxMails.filter(mail => mail.category === 'Factures');
  const invoiceTotal = invoices.reduce((sum, mail) => sum + (mail.amount ?? 0), 0);
  const displayedViewName = view === 'inbox' ? folder : view === 'dashboard' ? 'Vue d’ensemble' : view === 'swipe' ? 'Nettoyage zen' : view === 'copilot' ? 'Aura Copilot' : 'Paramètres';
  return    <div className={`app-shell ${isDesktopApp ? 'desktop-shell' : 'web-shell'}`}>
    <div className="app-body">
    <aside className="sidebar">
      <div className="sidebar-brand-row" data-tauri-drag-region><button className="brand" onClick={() => changeView('inbox')} aria-label="AuraMail, accueil"><img src="/aura-logo.png" /><span>Aura<span className="brand-light">Mail</span><small>VOTRE COURRIER, EN DOUCEUR</small></span></button>{isDesktopApp ? <div className="mac-window-controls" role="group" aria-label="Commandes de la fenêtre AuraMail" title="Commandes de fenêtre"><button type="button" className="mac-control mac-close" aria-label="Fermer la fenêtre" title="Fermer" onClick={() => { void getCurrentWindow().close(); }} /><button type="button" className="mac-control mac-minimize" aria-label="Réduire la fenêtre" title="Réduire" onClick={() => { void getCurrentWindow().minimize(); }} /><button type="button" className={`mac-control mac-zoom ${isWindowMaximized ? 'is-maximized' : ''}`} aria-label={isWindowMaximized ? 'Restaurer la fenêtre' : 'Agrandir la fenêtre'} title={isWindowMaximized ? 'Restaurer' : 'Agrandir'} onClick={() => { void getCurrentWindow().toggleMaximize().then(() => getCurrentWindow().isMaximized()).then(setIsWindowMaximized); }} /></div> : <div className="mac-window-controls" role="img" aria-label="Décoration de fenêtre style macOS" title="Décor de fenêtre"><span className="mac-control mac-close"/><span className="mac-control mac-minimize"/><span className="mac-control mac-zoom"/></div>}</div>
      <button className="compose-button" onClick={() => setShowCompose(true)}><Icon name="note-edit" size={17} /> Nouveau message</button>
      <div className="side-navigation-scroll">
      <div className="side-caption">ESPACE PERSONNEL</div>
      <nav className="primary-nav">{navItems.map(item => <button key={item.id} className={`nav-item ${view === item.id ? 'active' : ''}`} onClick={() => changeView(item.id)}><span className="nav-icon"><Icon name={item.icon} size={17} /></span>{item.label}{item.id === 'inbox' && unreadCount > 0 && <span className="nav-count">{unreadCount}</span>}</button>)}</nav>
      <div className="side-caption folder-caption">VOS ESPACES <button aria-label="Ajouter un espace" onClick={() => notify('Création d’espace disponible bientôt')}><Icon name="add-plus" size={16} /></button></div>
      <div className="workspace-list"><button className="workspace active-space" onClick={() => { setFolder('Tout le courrier'); setSelectedId(mails.find(mail => !mail.status || mail.status === 'inbox')?.id ?? 1); changeView('inbox'); }}><i className="workspace-dot personal"/>Personnel <span>{inboxMails.length}</span></button><button className="workspace" onClick={() => { setFolder('Tout le courrier'); notify('Connectez un compte professionnel dans Paramètres'); }}><i className="workspace-dot pro"/>Professionnel</button><button className="workspace" onClick={() => { setFolder('Factures'); setSelectedId(inboxMails.find(mail => mail.category === 'Factures')?.id ?? -1); setView('inbox'); }}><i className="workspace-dot finance"/>Finance</button><button className="workspace" onClick={() => { setFolder('Newsletters'); setSelectedId(inboxMails.find(mail => mail.category === 'Newsletters')?.id ?? -1); setView('inbox'); }}><i className="workspace-dot watch"/>Veille</button></div>
      <div className="side-caption folders-caption">BOÎTES AUX LETTRES <button aria-label="Créer un dossier" title="Créer un dossier" onClick={() => setShowNewFolder(value => !value)}><Icon name="add-plus" size={15} /></button></div>
      {showNewFolder && <form className="new-folder-form" onSubmit={createFolder}><input aria-label="Nom du dossier" autoFocus placeholder="Nom du dossier" value={newFolderName} onChange={event => setNewFolderName(event.target.value)} /><button type="submit" aria-label="Valider le dossier"><Icon name="check" size={14} /></button></form>}
      <div className="folder-list">{[['Tout le courrier','mail'],['Non lus','eye-off'],['Favoris','star'],['Archivés','archive'],['Envoyés','paper-plane'],['Corbeille','trash-full'],...customFolders.map(name => [name,'folder'])].map(([name, icon]) => <button key={name} className={`folder-item ${folder === name && view === 'inbox' ? 'folder-active' : ''}`} onClick={() => { setFolder(name); setSelectedId(name === 'Corbeille' ? mailboxBin[0]?.id ?? -1 : name === 'Envoyés' ? sentMails[0]?.id ?? -1 : name === 'Archivés' ? mails.find(mail => mail.status === 'archive')?.id ?? -1 : customFolders.includes(name) ? mails.find(mail => mailFolders[mail.id] === name)?.id ?? -1 : inboxMails[0]?.id ?? -1); setView('inbox'); }}><span><Icon name={icon} size={15} /></span>{name}{name === 'Non lus' && unreadCount > 0 && <b>{unreadCount}</b>}{customFolders.includes(name) && <small>{mails.filter(mail => mailFolders[mail.id] === name).length}</small>}</button>)}</div>
      </div>
      <div className="sidebar-bottom"><div className="profile"><span className="profile-avatar">AL</span><span className="profile-info"><b>Alex Laurent</b><small>profil de démonstration</small></span><span className="profile-local"><Icon name="computer" size={12} /> Local</span></div><button className={`nav-item settings-nav ${view === 'settings' ? 'active' : ''}`} onClick={() => changeView('settings')}><span className="nav-icon"><Icon name="settings" size={17} /></span>Paramètres</button></div>
    </aside>
    <main className="main-area">
      <header className="topbar"><div className="breadcrumb" data-tauri-drag-region><span data-tauri-drag-region>Espace personnel</span><i data-tauri-drag-region>›</i><b data-tauri-drag-region>{displayedViewName}</b></div><span className="demo-badge" data-tauri-drag-region>DÉMO LOCALE · AUCUN COMPTE CONNECTÉ</span><label className="search-box"><span className="search-icon"><Icon name="search-magnifying-glass" size={15} /></span><input placeholder="Rechercher un message…" value={query} onChange={event => setQuery(event.target.value)} /><kbd>⌘ K</kbd></label><button className="icon-button top-bell" aria-label="Notifications" onClick={() => notify(`${inboxMails.length} messages de démonstration · ${unreadCount} non lus · aucune boîte connectée.`)}><Icon name="bell-notification" size={17} /><i/></button><button className="help-button" onClick={() => { changeView('copilot'); setChatMessages(current => current.length ? current : [{ role: 'assistant', text: 'Bonjour Alex ! Je peux retrouver un message, résumer une conversation ou t’aider à rédiger. Tout reste sur ton appareil.' }]); }}><Icon name="circle-help" size={15} /> Besoin d’aide ?</button></header>
      {view === 'inbox' && <section className="inbox-layout"><div className="message-column"><div className="page-title-row"><div><div className="eyebrow">MARDI 20 OCTOBRE <span>·</span> UNE BELLE JOURNÉE POUR FAIRE DE LA PLACE</div><h1>{folder === 'Tout le courrier' ? 'Bonjour Alex, ☀️' : folder}</h1><p className="page-subtitle">Tu as <b>{unreadCount} nouveaux messages</b>. Le reste peut attendre.</p></div><button className="round-action" onClick={() => notify('Synchronisation terminée · il y a quelques secondes')} aria-label="Synchroniser"><Icon name="arrow-reload-02" size={16} /></button></div>
        <div className="inbox-toolbar"><div className="filter-tabs">{['Tout le courrier','Non lus','Favoris'].map(item => <button key={item} className={folder === item ? 'selected' : ''} onClick={() => setFolder(item)}>{item === 'Tout le courrier' ? 'Tout' : item === 'Non lus' ? 'Non lus' : 'Favoris'}{item === 'Non lus' && unreadCount > 0 && <sup>{unreadCount}</sup>}</button>)}</div><div className="inbox-toolbar-actions"><button className="sort-button" onClick={() => notify('Tri : les plus récents en premier')}><Icon name="filter" size={14} /> <span>Plus récents</span><Icon name="chevron-down" size={12} /></button><div className="view-switch" role="group" aria-label="Mode d’affichage des messages"><button type="button" className={mailViewMode === 'list' ? 'active' : ''} aria-label="Vue en liste" title="Vue en liste" aria-pressed={mailViewMode === 'list'} onClick={() => setMailViewMode('list')}><Icon name="view-list" size={15} /></button><button type="button" className={mailViewMode === 'bento' ? 'active' : ''} aria-label="Vue Bento par catégorie" title="Vue Bento par catégorie" aria-pressed={mailViewMode === 'bento'} onClick={() => setMailViewMode('bento')}><Icon name="view-grid" size={15} /></button></div></div></div>
        {mailViewMode === 'bento' ? <div className="mail-bento-grid">{visibleMails.length ? visibleCategories.map(category => { const categoryMails = visibleMails.filter(mail => mail.category === category); return categoryMails.length ? <section key={category} className="bento-card"><header className="bento-card-heading"><i style={{ background: categoryColors[category] }}/><span>{categoryNames[category]}</span><b>{categoryMails.length}</b></header><div className="bento-card-mails">{categoryMails.map(mail => <article key={mail.id} className={`bento-mail ${selectedId === mail.id ? 'bento-mail-selected' : ''} ${mail.unread ? 'unread' : ''}`}><button className="bento-mail-open" onClick={() => { setSelectedId(mail.id); updateMail(mail.id, { unread: false }); }}><span className="mail-avatar" style={{ background: mail.color, color: ['#151515','#26252c'].includes(mail.color) ? 'white' : '#433b51' }}>{mail.initials}</span><span className="bento-mail-copy"><b>{mail.sender}</b><strong>{mail.subject}</strong><small>{mail.preview}</small></span><time>{mail.time}</time></button><button className={`star-button ${mail.starred ? 'starred' : ''}`} aria-label={mail.starred ? 'Retirer des favoris' : 'Ajouter aux favoris'} onClick={() => updateMail(mail.id, { starred: !mail.starred })}><Icon name="star" size={14} /></button></article>)}</div></section> : null; }) : <div className="empty-list"><span>✧</span><b>Tout est à sa place.</b><p>Aucun message ne correspond à cette vue.</p><button onClick={() => { setFolder('Tout le courrier'); setQuery(''); setSelectedId(1); }}>Voir tous les messages</button></div>}</div> : <div className="mail-list">{visibleMails.length ? visibleMails.map(mail => <article key={mail.id} className={`mail-row ${selectedId === mail.id ? 'mail-selected' : ''} ${mail.unread ? 'unread' : ''}`} onClick={() => { setSelectedId(mail.id); updateMail(mail.id, { unread: false }); }}><span className="unread-dot"/><span className="mail-avatar" style={{ background: mail.color, color: ['#151515','#26252c'].includes(mail.color) ? 'white' : '#433b51' }}>{mail.initials}</span><div className="mail-content"><div className="mail-sender-line"><b>{mail.sender}</b><time>{mail.time}</time></div><div className="mail-subject">{mail.subject}</div><div className="mail-preview">{mail.preview}</div><span className="category-chip" style={{ '--tag-color': categoryColors[mail.category] } as React.CSSProperties}>{categoryNames[mail.category]}</span></div><button className={`star-button ${mail.starred ? 'starred' : ''}`} aria-label={mail.starred ? 'Retirer des favoris' : 'Ajouter aux favoris'} onClick={event => { event.stopPropagation(); updateMail(mail.id, { starred: !mail.starred }); }}><Icon name="star" size={15} /></button></article>) : <div className="empty-list"><span>✧</span><b>Tout est à sa place.</b><p>Aucun message ne correspond à cette vue.</p><button onClick={() => { setFolder('Tout le courrier'); setQuery(''); setSelectedId(1); }}>Voir tous les messages</button></div>}</div>}
        <div className="list-footer">Vous avez fait le tour ✨ <button onClick={() => notify('Aucun nouveau message à synchroniser')}>Vérifier les nouveaux messages <Icon name="arrow-reload-02" size={13} /></button></div></div>
        <section className="reader-panel">{selected ? <><div className="reader-toolbar"><button onClick={() => archiveMail(selected.id)} aria-label="Archiver" title="Archiver"><Icon name="archive" size={17} /></button><button onClick={() => removeMail(selected.id, 'Courriel déplacé dans la corbeille · ⌘ Z pour annuler')} aria-label="Supprimer" title="Supprimer"><Icon name="trash-full" size={17} /></button><div className="move-mail-control"><button onClick={() => setShowMoveMenu(value => !value)} aria-label="Déplacer vers un dossier" title="Déplacer vers un dossier" aria-expanded={showMoveMenu}><Icon name="folder" size={17} /></button>{showMoveMenu && <div className="move-mail-menu" role="menu" aria-label="Déplacer le message vers"><span>Dossiers personnels · locaux</span>{customFolders.length ? customFolders.map(name => <button type="button" role="menuitem" key={name} onClick={() => moveMailToFolder(selected.id, name)}>{name}</button>) : <small>Créez d’abord un dossier avec le bouton + dans la barre latérale.</small>}</div>}</div><span/><button onClick={() => updateMail(selected.id, { starred: !selected.starred })} aria-label="Favori"><Icon name="star" size={16} /></button><button onClick={() => updateMail(selected.id, { unread: !selected.unread })} aria-label={selected.unread ? 'Marquer comme lu' : 'Marquer comme non lu'} title={selected.unread ? 'Marquer comme lu' : 'Marquer comme non lu'}><Icon name={selected.unread ? 'mail-open' : 'mail'} size={16} /></button><button onClick={() => notify('Plus d’actions bientôt disponibles')} aria-label="Plus d’actions"><Icon name="more-horizontal" size={17} /></button></div><div className="reader-scroll"><div className="security-banner"><span className="security-check"><Icon name="shield-check" size={15} /></span><span><b>Votre tranquillité est protégée</b><small>Les pixels de suivi de ce message ont été bloqués.</small></span><span className="shield"><Icon name="shield-check" size={16} /></span></div><span className="reader-category" style={{ '--tag-color': categoryColors[selected.category] } as React.CSSProperties}>{categoryNames[selected.category]}</span><h2>{selected.subject}</h2><div className="sender-card"><span className="sender-avatar" style={{ background: selected.color }}>{selected.initials}</span><div><b>{selected.sender}</b><small>{selected.email} <button onClick={() => notify(`Adresse : ${selected.email}`)}>⌄</button></small></div><time>{selected.time}</time></div><div className="ai-summary"><div className="ai-summary-title"><span className="aura-sparkle"><Icon name="sun" size={15} /></span> Le petit résumé d’Aura <b><Icon name="check" size={14} /></b></div><p>{selected.category === 'Urgent' ? 'Camille valide la direction créative. La version finale est attendue lundi matin pour la présentation au client.' : selected.category === 'Newsletters' ? 'Votre semaine sur Notion : 12 tâches terminées et 3 nouveaux commentaires dans l’espace Produit.' : selected.category === 'Factures' ? `Votre relevé ou reçu est disponible. Montant identifié : ${(selected.amount ?? 0).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' })}.` : selected.preview}</p><div className="confidence"><span/> Compréhension sûre <span className="confidence-percent">98 %</span></div></div><div className="mail-body">{selected.body.split('\n').map((line, index) => <p key={index}>{line || '\u00a0'}</p>)}</div>{selected.id === 1 && <div className="attachment"><span className="attachment-icon"><Icon name="file-blank" size={17} /></span><span><b>Moodboard_final_v3.pdf</b><small>PDF · 4,2 Mo</small></span><button aria-label="Télécharger la pièce jointe" onClick={() => notify('Aperçu du moodboard disponible bientôt')}><Icon name="download" size={16} /></button></div>}<div className="reader-reply"><span>Une réponse, tout simplement</span><div className="reply-actions"><button onClick={() => { setShowCompose(true); setComposeTo(selected.email); setComposeSubject(`Re: ${selected.subject}`); setComposeBody('Bonjour,\n\n'); }}><Icon name="arrow-undo-down-left" size={13} /> Répondre</button><button onClick={() => { setShowCompose(true); setComposeTo(selected.email); setComposeSubject(`Re: ${selected.subject}`); setComposeBody(''); }}><Icon name="arrow-up-right-lg" size={13} /> Transférer</button></div></div></div></> : <div className="empty-reader"><span>✧</span><b>Boîte légère, esprit libre.</b><p>Choisissez un message pour le lire.</p></div>}</section></section>}
      {view === 'dashboard' && <section className="content-page dashboard-page"><div className="eyebrow">VOTRE ESPACE, EN UN REGARD</div><div className="dashboard-heading"><div><h1>Ça circule bien, Alex. 🌿</h1><p className="page-subtitle">Votre courrier est trié. Voici ce qui mérite un peu d’attention.</p></div><button className="date-pill" onClick={() => notify('Vue du mois d’octobre')}><Icon name="clock" size={14} /> Ce mois-ci <Icon name="chevron-down" size={12} /></button></div><div className="metric-grid"><div className="metric-card metric-main"><span className="metric-icon purple-icon"><Icon name="chart-line" size={16} /></span><span className="metric-label">MESSAGES TRIÉS · EXEMPLE</span><b>1 420</b><small><i>↗ 12 %</i> vs le mois dernier</small><div className="metric-chart">{[28,43,37,61,51,69,45,83,64,72,54,91,78,100].map((height, index) => <i key={index} style={{ height: `${height}%` }}/>)}</div></div><div className="metric-card"><span className="metric-icon red-icon"><Icon name="heart-01" size={16} /></span><span className="metric-label">À VOIR BIENTÔT</span><b>{String(priorityMails.length).padStart(2, '0')}</b><small>Messages urgents dans cette démonstration</small><button className="metric-link" onClick={() => { setFolder('Urgent'); setSelectedId(priorityMails[0]?.id ?? -1); setView('inbox'); }}>Voir les messages <Icon name="arrow-right-lg" size={12} /></button></div><div className="metric-card"><span className="metric-icon green-icon"><Icon name="credit-card-01" size={16} /></span><span className="metric-label">DÉPENSES REPÉRÉES</span><b>{invoiceTotal.toLocaleString('fr-FR')} €</b><small>Dans {invoices.length} factures · exemple local</small><button className="metric-link" onClick={() => { setFolder('Factures'); setSelectedId(invoices[0]?.id ?? -1); setView('inbox'); }}>Voir les factures <Icon name="arrow-right-lg" size={12} /></button></div><div className="metric-card"><span className="metric-icon blue-icon"><Icon name="chat-circle" size={16} /></span><span className="metric-label">UNE BONNE NOUVELLE</span><b>{responseMails.length} <span className="small-unit">conversations</span></b><small>messages personnels · données d’exemple</small><button className="metric-link" onClick={() => { setFolder('Personnel'); setSelectedId(responseMails[0]?.id ?? -1); setView('inbox'); }}>Les retrouver <Icon name="arrow-right-lg" size={12} /></button></div></div><div className="dashboard-lower"><div className="panel-card"><div className="panel-heading"><div><h3>Ce qui se passe dans votre boîte</h3><p>Répartition des messages reçus</p></div><button onClick={() => notify('Répartition mise à jour')}>Cette semaine ⌄</button></div><div className="category-chart">{(['Urgent','Factures','Newsletters','Dev','Personnel'] as Mail['category'][]).map(category => { const number = inboxMails.filter(mail => mail.category === category).length; return <button key={category} onClick={() => { setFolder(category); setView('inbox'); }}><span className="chart-name"><i style={{ '--tag-color': categoryColors[category] } as React.CSSProperties}/>{categoryNames[category]}</span><span className="bar-track"><i style={{ width: `${Math.max(8, number * 14)}%`, '--tag-color': categoryColors[category] } as React.CSSProperties}/></span><b>{number}</b></button>; })}</div></div><div className="panel-card clean-card"><div className="clean-illustration"><div className="orbit orbit-one"/><div className="orbit orbit-two"/><span><Icon name="sun" size={27} /></span></div><div><div className="eyebrow">UN PETIT MOMENT POUR VOUS</div><h3>Un peu d’air dans la boîte ?</h3><p>14 messages attendent votre petit coup de balai. Deux minutes et c’est plié.</p><button className="primary-button" onClick={() => changeView('swipe')}>Lancer le nettoyage <Icon name="arrow-right-lg" size={12} /></button></div></div></div><div className="training-card"><span className="training-icon"><Icon name="sun" size={16} /></span><div><b>Aidez Aura à mieux vous comprendre</b><p>Déplacez quelques messages pour affiner son intuition.</p></div><button onClick={() => changeView('swipe')}>Lui donner un coup de pouce <Icon name="arrow-right-lg" size={11} /></button></div></section>}
      {view === 'swipe' && <section className="content-page swipe-page"><div className="eyebrow">UN PETIT GESTE À LA FOIS</div><h1>Faisons un peu de place. 🌱</h1><p className="page-subtitle">Un message, une décision, et l’esprit un peu plus léger.</p><div className="zero-progress"><div className="progress-icon"><Icon name="check" size={17} /></div><div><b>Ta boîte respire à <strong>72 %</strong></b><small>Encore {inboxMails.length} messages et tu retrouveras ta tranquillité.</small></div><div className="progress-bar"><span style={{ width: `${Math.min(100, Math.max(8, 72 + (8 - inboxMails.length) * 3))}%` }}/></div></div><div className="swipe-filters">{['Tous','Newsletters','Notifications','Promotions'].map(label => <button key={label} className={filterCategory === label ? 'active' : ''} onClick={() => setFilterCategory(label)}>{label}</button>)}</div><div className="swipe-stage"><div className="swipe-cue cue-left"><span>←</span><b>ARCHIVER</b><small>On garde, mais ailleurs</small></div><div className="swipe-cue cue-right"><span>→</span><b>GARDER</b><small>À lire encore un peu</small></div><div className="swipe-cue cue-top"><span>↑</span><b>PLUS TARD</b></div>{swipeMail ? <article className="swipe-card"><div className="swipe-card-top"><span className="category-chip" style={{ '--tag-color': categoryColors[swipeMail.category] } as React.CSSProperties}>{categoryNames[swipeMail.category]}</span><span>{swipeMail.time}</span></div><span className="swipe-avatar" style={{ background: swipeMail.color }}>{swipeMail.initials}</span><h2>{swipeMail.sender}</h2><span className="swipe-email">{swipeMail.email}</span><h3>{swipeMail.subject}</h3><p>{swipeMail.preview}</p><div className="swipe-card-bottom"><span><Icon name="sun" size={13} /> Suggestion d’Aura</span><b>{swipeMail.category === 'Newsletters' ? 'Newsletter à lire plus tard' : swipeMail.category === 'Factures' ? 'À garder dans Factures' : 'Ce message a sa place dans votre boîte'}</b></div></article> : <div className="swipe-card swipe-empty"><span><Icon name="sun" size={28} /></span><h2>Tout est à sa place.</h2><p>La boîte peut attendre le prochain courrier.</p></div>}</div><div className="swipe-controls"><button className="swipe-delete" aria-label="Supprimer" onClick={() => swipeAction('delete')}><Icon name="trash-full" size={19} /></button><button className="swipe-later" aria-label="Plus tard" onClick={() => swipeAction('later')}><Icon name="arrow-undo-down-left" size={19} /></button><button className="swipe-archive" aria-label="Archiver" onClick={() => swipeAction('archive')}><Icon name="archive" size={19} /></button></div><div className="keyboard-hints"><span><kbd>A</kbd> archiver</span><span><kbd>D</kbd> supprimer</span><span><kbd>K</kbd> plus tard</span><span><kbd>⌘ Z</kbd> annuler</span></div></section>}
      {view === 'copilot' && <section className="content-page copilot-page"><div className="copilot-title"><div><div className="eyebrow">VOTRE PETIT COUP DE MAIN</div><h1>On cherche ensemble ? <span className="aura-sparkle"><Icon name="sun" size={20} /></span></h1><p className="page-subtitle">Vos messages restent ici. Promis, ils ne partent nulle part.</p></div><div className="local-status"><i/> <span><b>Aura local</b><small>{ollama.available ? `${ollama.model} · sur cet appareil` : ollama.cloudOnly ? 'Modèle Cloud bloqué · confidentialité' : 'Modèle local non connecté'}</small></span><span className="lock-icon"><Icon name="lock" size={15} /></span></div></div><div className="copilot-split"><section className="chat-pane"><div className="chat-header"><span className="copilot-avatar"><Icon name="sun" size={17} /></span><div><b>Aura Copilot</b><small>Votre aide-mémoire bienveillant</small></div><button onClick={() => setChatMessages([])} aria-label="Effacer la conversation"><Icon name="arrow-reload-02" size={16} /></button></div><div className="chat-messages">{chatMessages.length === 0 && <div className="chat-welcome"><span className="welcome-spark"><Icon name="sun" size={20} /></span><h2>Bonjour Alex !</h2><p>Je suis là pour retrouver un message, résumer une conversation ou t’aider à rédiger. Tout doucement, à ton rythme. {ollama.available ? `L’assistant utilisera le modèle local ${ollama.model} ; aucun courriel ne part chez un fournisseur distant.` : ollama.cloudOnly ? 'Le seul modèle Ollama disponible est Cloud : il est volontairement bloqué. Aucun contenu de courriel ne lui sera transmis. Installez un modèle local avec ollama pull gemma4:31b.' : 'Les suggestions sont prêtes sur cet appareil ; connectez un modèle local pour générer les réponses.'}</p><div className="suggestion-grid">{['Qu’est-ce qui demande mon attention ?', 'Combien ai-je dépensé ce mois-ci ?', 'J’ai rendez-vous jeudi soir ?', 'Résume mes derniers messages'].map(item => <button key={item} onClick={() => sendChat(item)}>{item}<Icon name="arrow-right-lg" size={13} /></button>)}</div></div>}{chatMessages.map((message, index) => <div key={index} className={`chat-message ${message.role}`}><span className="chat-message-avatar">{message.role === 'user' ? 'AL' : <Icon name="sun" size={13} />}</span><div><small>{message.role === 'user' ? 'Vous' : 'Aura'}</small><p>{message.text}</p>{message.role === 'assistant' && <button className="source-link" onClick={() => { setFolder('Tout le courrier'); setSelectedId(inboxMails.find(mail => mail.id === 1)?.id ?? inboxMails[0]?.id ?? -1); setView('inbox'); }}><Icon name="mail-open" size={13} /> Ouvrir un message <Icon name="arrow-up-right-lg" size={12} /></button>}</div></div>)}{chatLoading && <div className="chat-message assistant"><span className="chat-message-avatar"><Icon name="sun" size={13} /></span><div><small>Aura · {ollama.model}</small><p className="thinking-indicator">Je lis vos messages en local<span> · · ·</span></p></div></div>}</div><form className="chat-form" onSubmit={event => { event.preventDefault(); sendChat(); }}><input value={chatInput} onChange={event => setChatInput(event.target.value)} placeholder="Posez-moi une petite question…"/><button aria-label="Envoyer" type="submit" disabled={!chatInput.trim() || chatLoading}><Icon name="arrow-up-lg" size={15} /></button><small>{ollama.available ? `Généré par ${ollama.model} sur cet appareil ; vos messages ne sont pas envoyés à un fournisseur distant.` : ollama.cloudOnly ? 'Modèle Cloud bloqué : aucun message ne quitte cet appareil. Installez un modèle local avec ollama pull gemma4:31b.' : 'Ollama indisponible. Démarrez Ollama pour activer les réponses locales.'}</small></form></section><aside className="sources-pane"><div className="sources-heading"><div><h3>Dans vos messages</h3><p>Quelques pistes pour commencer</p></div><span>{inboxMails.length} messages</span></div>{inboxMails.slice(0, 3).map((mail, index) => <button key={mail.id} className="source-card" onClick={() => { setSelectedId(mail.id); setView('inbox'); }}><div className="source-card-top"><span className="source-avatar" style={{ background: mail.color }}>{mail.initials}</span><span><b>{mail.sender}</b><small>{mail.time}</small></span><span className="relevance">{['98','92','88'][index]} %</span></div><b className="source-subject">{mail.subject}</b><p>{mail.preview}</p><span className="source-category" style={{ '--tag-color': categoryColors[mail.category] } as React.CSSProperties}>{categoryNames[mail.category]}</span></button>)}<div className="privacy-note"><span><Icon name="lock" size={14} /></span><p><b>Votre jardin reste secret.</b><br/>Aucun message ne quitte votre appareil pour répondre à vos questions.</p></div></aside></div></section>}
      {view === 'settings' && <section className="content-page settings-page"><div className="eyebrow">À VOTRE IMAGE, TOUT SIMPLEMENT</div><h1>Les réglages, en douceur. <Icon name="settings" size={23} /></h1><p className="page-subtitle">Vous décidez de ce que Aura sait, voit et fait.</p><div className="settings-layout"><nav className="settings-nav-list">{['Comptes','Fournisseurs IA','Règles Few-Shot','Sécurité','Thème Zen'].map((item,index) => <button key={item} className={settingsTab === item ? 'active' : ''} onClick={() => setSettingsTab(item)}><span><Icon name={['folder','sun','note-edit','shield-check','sun'][index]} size={16} /></span>{item}</button>)}</nav><div className="settings-content"><div className="settings-header"><div><h2>{settingsTab}</h2><p>{settingsTab === 'Fournisseurs IA' ? 'Choisissez les modèles qui accompagnent vos journées.' : 'Vos préférences vous appartiennent, toujours.'}</p></div><span className="safe-pill"><i/> Tout est privé</span></div>{settingsTab === 'Fournisseurs IA' ? <><div className="provider-card provider-active"><span className="provider-logo ollama-logo"><Icon name="house-01" size={17} /></span><div><b>Ollama · sur cet appareil</b><p>Vos messages restent chez vous. Aucun appel à un service externe.</p><small>Modèle : <code>{ollama.model || 'aucun modèle détecté'}</code> · {ollama.available ? 'traitement local activé' : ollama.cloudOnly ? 'modèle distant désactivé : vos messages ne lui sont jamais transmis' : 'API locale indisponible'}</small></div><span className="provider-state" style={{ color: ollama.available ? '#55a477' : '#bb8a51' }}><i style={{ background: ollama.available ? '#4fba83' : '#dfae58' }}/>{ollama.available ? 'ACTIF · LOCAL' : ollama.cloudOnly ? 'BLOQUÉ · CLOUD' : 'HORS LIGNE'}</span><button className="provider-more" aria-label="Détails Ollama" onClick={() => notify(ollama.available ? `Ollama · ${ollama.model}` : ollama.cloudOnly ? `${ollama.model} est un modèle Cloud. Aucun courriel ne lui est transmis.` : 'Ollama est introuvable sur /api/ollama/api/tags')}><Icon name="more-horizontal" size={17} /></button></div><div className="provider-card"><span className="provider-logo openai-logo">✳</span><div><b>OpenAI</b><p>À utiliser avec votre propre clé API.</p></div><button className="connect-button" onClick={() => notify('Fournisseur désactivé : Aura ne transmet aucun contenu de courrier à OpenAI.')}>Désactivé</button><button className="provider-more" aria-label="Options du fournisseur" onClick={() => notify('Configuration facultative')}><Icon name="more-horizontal" size={17} /></button></div><div className="provider-card"><span className="provider-logo claude-logo">✦</span><div><b>Anthropic Claude</b><p>À utiliser avec votre propre clé API.</p></div><button className="connect-button" onClick={() => notify('Fournisseur désactivé : Aura ne transmet aucun contenu de courrier à Claude.')}>Désactivé</button><button className="provider-more" aria-label="Options du fournisseur" onClick={() => notify('Configuration facultative')}><Icon name="more-horizontal" size={17} /></button></div><div className="provider-card"><span className="provider-logo mistral-logo">✣</span><div><b>Mistral</b><p>À utiliser avec votre propre clé API.</p></div><button className="connect-button" onClick={() => notify('Fournisseur désactivé : Aura ne transmet aucun contenu de courrier à Mistral.')}>Désactivé</button><button className="provider-more" aria-label="Options du fournisseur" onClick={() => notify('Configuration facultative')}><Icon name="more-horizontal" size={17} /></button></div><div className="provider-card"><span className="provider-logo groq-logo">ϟ</span><div><b>Groq</b><p>À utiliser avec votre propre clé API.</p></div><button className="connect-button" onClick={() => notify('Fournisseur désactivé : Aura ne transmet aucun contenu de courrier à Groq.')}>Désactivé</button><button className="provider-more" aria-label="Options du fournisseur" onClick={() => notify('Configuration facultative')}><Icon name="more-horizontal" size={17} /></button></div><div className="settings-tip"><span><Icon name="sun" size={16} /></span><p><b>Votre vie privée, avant tout.</b> Aura privilégie les modèles locaux. Aucune clé API n’est requise pour utiliser Ollama.</p></div></> : settingsTab === 'Comptes' ? <div className="setting-detail-card"><div className="provider-card"><span className="provider-logo ollama-logo">AL</span><div><b>Alex Laurent</b><p>alex@auramail.fr · profil local (démonstration)</p></div><span className="provider-state" style={{ color: '#858393' }}>LOCAL</span></div><h3>Brouillons · {drafts.length} sur cet appareil</h3>{drafts.length === 0 && <p className="detail-copy">Les huit courriels et les métriques sont des exemples locaux. Aucun compte réel n’est connecté ; aucun courriel n’est reçu ni envoyé. Vos brouillons restent sur cet appareil.</p>}{drafts.map((draft, index) => <div key={`${draft.updatedAt}-${index}`} className="training-row"><span>{draft.subject || 'Sans objet'} · {draft.to || 'aucun destinataire'} <small> · {new Date(draft.updatedAt).toLocaleString('fr-FR')}</small></span><div className="draft-actions"><button onClick={() => { setComposeTo(draft.to); setComposeSubject(draft.subject); setComposeBody(draft.body); setShowCompose(true); }}>Reprendre ↗</button><button aria-label="Supprimer le brouillon" onClick={() => setDrafts(current => current.filter((_, draftIndex) => draftIndex !== index))}>Supprimer</button></div></div>)}<button className="connect-button" onClick={() => { setSettingsTab('Comptes'); notify('Démonstration locale : IMAP n’est pas encore connecté, aucun accès à votre boîte réelle.'); }}>＋ Connecter une boîte IMAP</button></div> : settingsTab === 'Thème Zen' ? <div className="setting-detail-card"><h3>Une ambiance qui vous ressemble</h3>{['Aurore claire','Indigo du soir','Automatique'].map((item,index)=><label className="theme-option" key={item}><input type="radio" name="theme" checked={index === (isDarkTheme ? 1 : 0)} onChange={() => { setIsDarkTheme(index === 1); notify(`Thème « ${item} » sélectionné`); }} /><span className={`theme-swatch swatch-${index}`}/><span><b>{item}</b><small>{index===0?'Une lumière douce pour vos journées':index===1?'Une palette du soir, appliquée à toute l’interface':'Suit le thème clair par défaut'}</small></span></label>)}</div> : settingsTab === 'Sécurité' ? <div className="setting-detail-card"><h3>Vous gardez les clés.</h3>{[['Bloquer les images distantes','Fonction disponible lorsque les vrais comptes seront connectés'],['Prévisualisation des images distantes','Désactivée dans les exemples actuels'],['Pixels de suivi','Bloqués automatiquement dans les exemples']].map(([title,subtitle])=><label key={title} className="toggle-row"><span><b>{title}</b><small>{subtitle}</small></span><input type="checkbox" defaultChecked/></label>)}<div className="settings-tip"><span><Icon name="shield-check" size={16} /></span><p><b>Confidentialité par défaut.</b> Aura protège vos données sans attendre que vous touchiez aux réglages.</p></div></div> : <div className="setting-detail-card"><h3>Aura apprend de vos petits gestes.</h3><p className="detail-copy">Quand vous déplacez un message, Aura retient votre préférence pour vous aider à mieux trier la prochaine fois.</p><button className="training-row" onClick={() => { try { localStorage.removeItem('auramail-learned-rules'); localStorage.removeItem('auramail-training'); } catch { notify('Stockage local indisponible.'); return; } notify('Préférences apprises réinitialisées sur cet appareil.'); }}>Réinitialiser les préférences apprises <span>→</span></button><div className="training-row"><span>Règles apprises à partir de vos actions</span><b>8 règles</b></div><div className="settings-tip"><span><Icon name="sun" size={16} /></span><p>Les règles d’apprentissage restent stockées uniquement sur votre appareil.</p></div></div>}</div></div></section>}
    </main>
    </div>
    {toast && <div className="toast"><span><Icon name="check" size={13} /></span>{toast}</div>}
    {showCompose && <div className="modal-backdrop" onClick={event => { if (event.target === event.currentTarget) setShowCompose(false); }}><form className="compose-modal" onSubmit={event => { event.preventDefault(); if (!composeTo.trim()) return; const sent: Mail = { id: Date.now(), sender: 'Alex Laurent', email: 'alex@auramail.fr', subject: composeSubject.trim() || '(Sans objet)', preview: composeBody.trim().split('\n')[0] || 'Aucun contenu', body: composeBody.trim(), category: 'Personnel', time: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }), initials: 'AL', color: '#eddfd9', status: 'sent' }; setSentMails(current => [sent, ...current]); setShowCompose(false); setComposeTo(''); setComposeSubject(''); setComposeBody(''); setFolder('Envoyés'); setView('inbox'); notify('Aucun compte connecté · message ajouté aux Envoyés locaux, pas envoyé sur Internet.'); }}><div className="compose-header"><b>{composeSubject.startsWith('Re:') ? 'Répondre' : 'Nouveau message'} <span>·</span> un mot à la fois</b><button type="button" aria-label="Fermer" onClick={() => setShowCompose(false)}><Icon name="close-sm" size={18} /></button></div><label>À <input value={composeTo} onChange={event => setComposeTo(event.target.value)} placeholder="destinataire@exemple.fr" type="email"/></label><label>Objet <input value={composeSubject} onChange={event => setComposeSubject(event.target.value)} placeholder="Un sujet, tout simplement"/></label><textarea value={composeBody} onChange={event => setComposeBody(event.target.value)} placeholder="Votre message…"/><div className="compose-footer"><span><Icon name="lock" size={13} /> Votre brouillon est gardé ici.</span><button type="button" className="save-draft-button" disabled={!composeTo.trim()} onClick={() => { if (!composeTo.trim()) return; const draft = { to: composeTo, subject: composeSubject, body: composeBody, updatedAt: new Date().toISOString() }; setDrafts(current => [draft, ...current]); setShowCompose(false); setComposeTo(''); setComposeSubject(''); setComposeBody(''); notify('Brouillon enregistré sur cet appareil — aucun courriel n’a été envoyé.'); }}><Icon name="file-blank" size={13} /> Enregistrer le brouillon</button><button type="submit" className="primary-button" disabled={!composeTo.trim()}>Envoyer <Icon name="paper-plane" size={13} /></button></div></form></div>}
  </div>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);
