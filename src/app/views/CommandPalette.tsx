import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../../i18n";
import {
  type BackendGmailThreadPage,
  type Email,
  type IconName,
  Icon,
  mapThreadToEmail,
} from "../shared";

export default function CommandPalette({
  accountId,
  emails,
  onClose,
  onNavigate,
  onSelectEmail,
  onCompose,
  onAura,
}: {
  accountId: string;
  emails: Email[];
  onClose: () => void;
  onNavigate: (destination: string) => void;
  onSelectEmail: (email: Email) => void;
  onCompose: () => void;
  onAura: () => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [dbResults, setDbResults] = useState<Email[]>([]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed || !accountId) {
      setDbResults([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const page = await invoke<BackendGmailThreadPage>("gmail_list_threads", {
          accountId,
          folder: "Tout le courrier",
          query: trimmed,
          pageToken: null,
          labelId: null,
          includeBodies: false,
        });
        if (!cancelled && page?.threads) {
          setDbResults(page.threads.slice(0, 6).map(mapThreadToEmail));
        }
      } catch {
        // fallback to in-memory filter
      }
    }, 140);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, accountId]);

  const commands = [
    {
      label: t("views.cmd.compose"),
      detail: t("views.cmd.composeDetail"),
      icon: "compose" as IconName,
      run: onCompose,
    },
    {
      label: t("views.cmd.askAura"),
      detail: t("views.cmd.askAuraDetail"),
      icon: "sparkles" as IconName,
      run: onAura,
    },
    {
      label: t("views.cmd.inbox"),
      detail: t("views.cmd.inboxDetail"),
      icon: "inbox" as IconName,
      run: () => onNavigate("Boîte de réception"),
    },
    {
      label: t("views.cmd.archive"),
      detail: t("views.cmd.archiveDetail"),
      icon: "archive" as IconName,
      run: () => onNavigate("Archives"),
    },
    {
      label: t("views.cmd.trash"),
      detail: t("views.cmd.trashDetail"),
      icon: "trash" as IconName,
      run: () => onNavigate("Corbeille"),
    },
    {
      label: t("views.cmd.deadlines"),
      detail: t("views.cmd.deadlinesDetail"),
      icon: "clock" as IconName,
      run: () => onNavigate("Échéances"),
    },
    {
      label: t("views.cmd.calendar"),
      detail: t("views.cmd.calendarDetail"),
      icon: "calendar" as IconName,
      run: () => onNavigate("Calendrier"),
    },
    {
      label: t("views.cmd.contacts"),
      detail: t("views.cmd.contactsDetail"),
      icon: "users" as IconName,
      run: () => onNavigate("Contacts"),
    },
    {
      label: t("views.cmd.settings"),
      detail: t("views.cmd.settingsDetail"),
      icon: "settings" as IconName,
      run: () => onNavigate("Paramètres"),
    },
  ];
  const visibleCommands = commands.filter((command) =>
    `${command.label} ${command.detail}`.toLowerCase().includes(query.toLowerCase()),
  );
  const matchingEmails = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const localMatches = emails
      .filter((e) =>
        `${e.sender} ${e.emailAddress || ""} ${e.subject} ${e.preview} ${e.tag}`
          .toLowerCase()
          .includes(q),
      )
      .slice(0, 6);
    const seen = new Set(localMatches.map((m) => m.id));
    for (const r of dbResults) {
      if (!seen.has(r.id) && localMatches.length < 8) {
        seen.add(r.id);
        localMatches.push(r);
      }
    }
    return localMatches;
  }, [query, emails, dbResults]);

  const allItems = [
    ...visibleCommands.map((c) => ({
      key: `cmd-${c.label}`,
      label: c.label,
      detail: c.detail,
      icon: c.icon,
      run: c.run,
    })),
    ...matchingEmails.map((m) => ({
      key: `mail-${m.id}`,
      label: m.subject,
      detail: `${m.sender} · ${m.tag} · ${m.time}`,
      icon: "mail" as IconName,
      run: () => onSelectEmail(m),
    })),
  ];

  return (
    <div className="command-backdrop" onMouseDown={onClose}>
      <section className="command-palette" onMouseDown={(event) => event.stopPropagation()}>
        <div className="command-search">
          <Icon name="search" size={18} />
          <input
            autoFocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setActiveIndex((index) => Math.min(index + 1, Math.max(0, allItems.length - 1)));
              }
              if (event.key === "ArrowUp") {
                event.preventDefault();
                setActiveIndex((index) => Math.max(index - 1, 0));
              }
              if (event.key === "Enter" && allItems[activeIndex]) {
                event.preventDefault();
                allItems[activeIndex].run();
              }
            }}
            placeholder={t("views.cmd.placeholder")}
          />
          <kbd>esc</kbd>
        </div>
        <div className="command-results">
          <span>
            {matchingEmails.length > 0 ? t("views.cmd.resultsFound") : t("views.cmd.quickActions")}
          </span>
          {allItems.map((item, index) => (
            <button
              key={item.key}
              className={index === activeIndex ? "active" : ""}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={item.run}
            >
              <i>
                <Icon name={item.icon} size={16} />
              </i>
              <span>
                <b>{item.label}</b>
                <small>{item.detail}</small>
              </span>
              <kbd>↵</kbd>
            </button>
          ))}
          {allItems.length === 0 && <p>{t("views.cmd.noResults")}</p>}
        </div>
        <footer>
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd>
            {t("views.cmd.navigateHint")}
          </span>
          <span>
            <kbd>↵</kbd>
            {t("views.cmd.openHint")}
          </span>
        </footer>
      </section>
    </div>
  );
}

