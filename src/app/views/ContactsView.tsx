import { useCallback, useEffect, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../../i18n";
import {
  type BrandName,
  Avatar,
  Icon,
  getAvatarColor,
  getInitials,
} from "../shared";

type UiContact = {
  id: string;
  name: string;
  initials: string;
  color: string;
  email: string;
  role: string;
  company: string;
  group: string;
  lastContact: string;
  messages: number;
  note: string;
  isPersisted?: boolean;
};

export default function ContactsView({
  accountId,
  accountEmail,
  notify,
  onCompose,
}: {
  accountId: string;
  accountEmail?: string;
  notify: (message: string) => void;
  onCompose: (recipientEmail?: string) => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("Tous");
  const [contactList, setContactList] = useState<UiContact[]>([]);
  const [selectedContact, setSelectedContact] = useState<string>("");
  const [addingContact, setAddingContact] = useState(false);
  const [formName, setFormName] = useState("");
  const [formEmail, setFormEmail] = useState("");
  const [formRole, setFormRole] = useState("");
  const [formCompany, setFormCompany] = useState("");
  const [formGroup, setFormGroup] = useState("Équipe");
  const [formNote, setFormNote] = useState("");

  const loadRealContacts = useCallback(async () => {
    if (!accountId) {
      setContactList([]);
      setSelectedContact("");
      return;
    }
    try {
      const [saved, known] = await Promise.all([
        invoke<
          Array<{
            id: string;
            accountId?: string | null;
            name: string;
            email: string;
            phone?: string | null;
            company?: string | null;
            notes?: string | null;
          }>
        >("gmail_get_contacts", { accountId }).catch(() => []),
        invoke<Array<{ name: string; address: string; count: number }>>("get_known_contacts", {
          accountId,
        }).catch(() => []),
      ]);

      const merged: UiContact[] = [];
      const seenEmails = new Set<string>();

      for (const c of saved || []) {
        const key = (c.email || "").toLowerCase();
        if (key) seenEmails.add(key);
        merged.push({
          id: c.id,
          name: c.name || c.email,
          initials: getInitials(c.name || c.email),
          color: getAvatarColor(c.email || c.name),
          email: c.email,
          role: c.phone || t("views.contacts.savedRole"),
          company: c.company || (c.email.split("@")[1] ?? t("views.contacts.externalCompany")),
          group: c.company ? "Partenaires" : "Personnel",
          lastContact: t("views.contacts.savedStatus"),
          messages: 1,
          note: c.notes || t("views.contacts.savedNote"),
          isPersisted: true,
        });
      }

      for (const k of known || []) {
        const key = (k.address || "").toLowerCase();
        if (!key || seenEmails.has(key)) continue;
        seenEmails.add(key);
        const display = k.name && k.name.trim() ? k.name.trim() : k.address.split("@")[0];
        const domain = k.address.split("@")[1] || "";
        merged.push({
          id: `known-${key}`,
          name: display,
          initials: getInitials(display),
          color: getAvatarColor(k.address),
          email: k.address,
          role: t("views.contacts.frequentRole"),
          company: domain,
          group: domain.includes("gmail") || domain.includes("outlook") ? "Personnel" : "Partenaires",
          lastContact: t("views.contacts.syncedStatus"),
          messages: k.count || 1,
          note: t("views.contacts.autoExtractedNote", { count: k.count || 1 }),
          isPersisted: false,
        });
      }

      setContactList(merged);
      setSelectedContact((prev) =>
        merged.some((item) => item.id === prev) ? prev : merged[0]?.id || "",
      );
    } catch {
      setContactList([]);
      setSelectedContact("");
    }
  }, [accountId, t]);

  useEffect(() => {
    void loadRealContacts();
  }, [loadRealContacts]);

  const handleSaveNewContact = async (event: FormEvent) => {
    event.preventDefault();
    if (!formName.trim() || !formEmail.trim()) return;
    try {
      const saved = await invoke<{
        id: string;
        name: string;
        email: string;
        phone?: string | null;
        company?: string | null;
        notes?: string | null;
      }>("gmail_save_contact", {
        contact: {
          id: "",
          accountId: accountId || null,
          name: formName.trim(),
          email: formEmail.trim(),
          phone: formRole.trim() || null,
          company: formCompany.trim() || null,
          notes: formNote.trim() || null,
          createdAt: "",
          updatedAt: "",
        },
      });
      const newEntry: UiContact = {
        id: saved.id || `contact-${Date.now()}`,
        name: saved.name,
        initials: getInitials(saved.name),
        color: getAvatarColor(saved.email),
        email: saved.email,
        role: formRole.trim() || t("views.contacts.savedRole"),
        company: saved.company || formGroup,
        group: formGroup,
        lastContact: t("views.contacts.justNow"),
        messages: 0,
        note: saved.notes || t("views.contacts.manualNote"),
        isPersisted: true,
      };
      setContactList((prev) => [newEntry, ...prev.filter((c) => c.email !== newEntry.email)]);
      setSelectedContact(newEntry.id);
      setAddingContact(false);
      setFormName("");
      setFormEmail("");
      setFormRole("");
      setFormCompany("");
      setFormNote("");
      notify(t("views.contacts.notifySaved"));
    } catch {
      notify(t("views.contacts.notifySaveError"));
    }
  };

  const handleDeleteCurrentContact = async (target: UiContact) => {
    if (target.isPersisted) {
      await invoke("gmail_delete_contact", { id: target.id }).catch(() => {});
    }
    setContactList((prev) => {
      const next = prev.filter((c) => c.id !== target.id);
      if (next.length > 0) setSelectedContact(next[0].id);
      return next;
    });
    notify(t("views.contacts.notifyDeleted"));
  };

  const groups = ["Tous", "Équipe", "Partenaires", "Personnel"];
  const groupLabel = (key: string) => {
    switch (key) {
      case "Tous":
        return t("views.contacts.groupAll");
      case "Équipe":
        return t("views.contacts.groupTeam");
      case "Partenaires":
        return t("views.contacts.groupPartners");
      case "Personnel":
        return t("views.contacts.groupPersonal");
      default:
        return key;
    }
  };
  const visibleContacts = contactList.filter(
    (contact) =>
      (group === "Tous" || contact.group === group) &&
      `${contact.name} ${contact.email} ${contact.company}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const current =
    contactList.find((contact) => contact.id === selectedContact) ||
    visibleContacts[0] ||
    contactList[0];

  return (
    <section className="contacts-view">
      <header className="contacts-header">
        <div>
          <span className="section-kicker">
            <Icon name="users" size={13} />
            {t("views.contacts.kicker")}
          </span>
          <h1>{t("views.contacts.title")}</h1>
          <p>{t("views.contacts.subtitle", { count: contactList.length })}</p>
        </div>
        <button className="add-contact-button" onClick={() => setAddingContact(true)}>
          <span>+</span>
          {t("views.contacts.newContact")}
        </button>
      </header>

      <div className="contacts-layout">
        <aside className="contact-groups">
          <div className="contact-search">
            <Icon name="search" size={15} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("views.contacts.searchPlaceholder")}
            />
            {query && (
              <button onClick={() => setQuery("")}>
                <Icon name="close" size={13} />
              </button>
            )}
          </div>
          <nav>
            {groups.map((item) => (
              <button
                key={item}
                className={group === item ? "active" : ""}
                onClick={() => setGroup(item)}
              >
                <span className={`contact-group-dot group-${item.toLowerCase()}`} />
                {groupLabel(item)}
                <b>
                  {item === "Tous"
                    ? contactList.length
                    : contactList.filter((contact) => contact.group === item).length}
                </b>
              </button>
            ))}
          </nav>
          <div className="contact-sync">
            <span>
              <i />
              {t("views.contacts.syncActive")}
            </span>
            <small>{accountEmail || t("views.contacts.localSqlite")}</small>
          </div>
        </aside>

        <div className="contacts-list">
          <div className="contacts-list-head">
            <span>{t("views.contacts.count", { count: visibleContacts.length })}</span>
            <button onClick={() => void loadRealContacts()}>
              <Icon name="refresh" size={13} />
              {t("views.contacts.refresh")}
            </button>
          </div>
          <div className="contacts-list-scroll">
            {visibleContacts.map((contact) => (
              <button
                key={contact.id}
                className={selectedContact === contact.id ? "active" : ""}
                onClick={() => setSelectedContact(contact.id)}
              >
                <Avatar initials={contact.initials} color={contact.color} />
                <span>
                  <b>{contact.name}</b>
                  <small>
                    {contact.role} · {contact.company}
                  </small>
                </span>
                <time>{contact.lastContact}</time>
              </button>
            ))}
            {visibleContacts.length === 0 && (
              <div className="contacts-empty">
                <Icon name="users" size={22} />
                <b>{t("views.contacts.emptyTitle")}</b>
                <span>{t("views.contacts.emptyDesc")}</span>
              </div>
            )}
          </div>
        </div>

        {current && (
          <article className="contact-detail">
            <div className="contact-detail-top">
              <button
                aria-label={t("views.contacts.deleteAria")}
                title={t("views.contacts.deleteAria")}
                onClick={() => void handleDeleteCurrentContact(current)}
              >
                <Icon name="trash" size={16} />
              </button>
              <Avatar
                initials={current.initials}
                color={current.color}
                brand={(current as { brand?: BrandName }).brand}
              />
              <h2>{current.name}</h2>
              <p>{current.role}</p>
              <span>{current.company}</span>
              <div className="contact-actions">
                <button onClick={() => onCompose(current.email)}>
                  <Icon name="mail" size={16} />
                  {t("views.contacts.write")}
                </button>
                <button onClick={() => onCompose(current.email)}>
                  <Icon name="calendar" size={16} />
                  {t("views.contacts.schedule")}
                </button>
              </div>
            </div>

            <div className="contact-detail-section">
              <h3>{t("views.contacts.details")}</h3>
              <button className="contact-info-row" onClick={() => onCompose(current.email)}>
                <span>
                  <Icon name="at" size={15} />
                </span>
                <div>
                  <small>{t("views.contacts.emailAddress")}</small>
                  <b>{current.email}</b>
                </div>
                <Icon name="compose" size={14} />
              </button>
              <div className="contact-info-row">
                <span>
                  <Icon name="users" size={15} />
                </span>
                <div>
                  <small>{t("views.contacts.group")}</small>
                  <b>{groupLabel(current.group)}</b>
                </div>
              </div>
            </div>

            <div className="contact-detail-section">
              <h3>{t("views.contacts.note")}</h3>
              <p className="contact-note">{current.note}</p>
            </div>

            <div className="contact-detail-section contact-history">
              <div>
                <h3>{t("views.contacts.recentActivity")}</h3>
                <span>{t("views.contacts.messagesExchanged", { count: current.messages })}</span>
              </div>
              <button onClick={() => onCompose(current.email)}>
                <span>
                  <Icon name="mail" size={14} />
                </span>
                <div>
                  <b>{t("views.contacts.contactDirectly")}</b>
                  <small>{current.lastContact} · {current.email}</small>
                </div>
                <Icon name="arrowLeft" size={14} />
              </button>
            </div>
          </article>
        )}
      </div>
      {addingContact && (
        <div className="contact-form-backdrop" onMouseDown={() => setAddingContact(false)}>
          <form
            className="contact-form-modal"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={(event) => void handleSaveNewContact(event)}
          >
            <header>
              <div>
                <span>+</span>
                <b>{t("views.contacts.newContact")}</b>
              </div>
              <button type="button" onClick={() => setAddingContact(false)}>
                <Icon name="close" size={17} />
              </button>
            </header>
            <div className="contact-form-body">
              <div className="contact-avatar-placeholder">
                <Icon name="users" size={21} />
                <button type="button">{t("views.contacts.sqliteBook")}</button>
              </div>
              <label>
                <span>{t("views.contacts.fullName")}</span>
                <input
                  required
                  autoFocus
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder={t("views.contacts.fullNamePlaceholder")}
                />
              </label>
              <label>
                <span>{t("views.contacts.emailAddress")}</span>
                <input
                  required
                  type="email"
                  value={formEmail}
                  onChange={(e) => setFormEmail(e.target.value)}
                  placeholder={t("views.contacts.emailPlaceholder")}
                />
              </label>
              <div className="contact-form-split">
                <label>
                  <span>{t("views.contacts.rolePhone")}</span>
                  <input
                    value={formRole}
                    onChange={(e) => setFormRole(e.target.value)}
                    placeholder={t("views.contacts.rolePlaceholder")}
                  />
                </label>
                <label>
                  <span>{t("views.contacts.company")}</span>
                  <input
                    value={formCompany}
                    onChange={(e) => setFormCompany(e.target.value)}
                    placeholder={t("views.contacts.company")}
                  />
                </label>
              </div>
              <label>
                <span>{t("views.contacts.group")}</span>
                <select value={formGroup} onChange={(e) => setFormGroup(e.target.value)}>
                  <option value="Équipe">{t("views.contacts.groupTeam")}</option>
                  <option value="Partenaires">{t("views.contacts.groupPartners")}</option>
                  <option value="Personnel">{t("views.contacts.groupPersonal")}</option>
                </select>
              </label>
              <label>
                <span>{t("views.contacts.note")}</span>
                <textarea
                  value={formNote}
                  onChange={(e) => setFormNote(e.target.value)}
                  placeholder={t("views.contacts.notePlaceholder")}
                />
              </label>
            </div>
            <footer>
              <button type="button" onClick={() => setAddingContact(false)}>
                {t("views.contacts.cancel")}
              </button>
              <button type="submit">{t("views.contacts.create")}</button>
            </footer>
          </form>
        </div>
      )}
    </section>
  );
}

