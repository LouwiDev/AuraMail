import { useCallback, useEffect, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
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
          role: c.phone || "Contact enregistré",
          company: c.company || (c.email.split("@")[1] ?? "Externe"),
          group: c.company ? "Partenaires" : "Personnel",
          lastContact: "Enregistré",
          messages: 1,
          note: c.notes || "Contact enregistré dans la base SQLite d’AuraMail.",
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
          role: "Correspondant fréquent",
          company: domain,
          group: domain.includes("gmail") || domain.includes("outlook") ? "Personnel" : "Partenaires",
          lastContact: "Synchronisé",
          messages: k.count || 1,
          note: `Extrait automatiquement de vos échanges (${k.count || 1} message(s)).`,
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
  }, [accountId]);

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
        role: formRole.trim() || "Contact enregistré",
        company: saved.company || formGroup,
        group: formGroup,
        lastContact: "À l’instant",
        messages: 0,
        note: saved.notes || "Contact ajouté manuellement.",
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
      notify("Contact enregistré dans le carnet d’adresses");
    } catch {
      notify("Erreur lors de l’enregistrement du contact");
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
    notify("Contact supprimé");
  };

  const groups = ["Tous", "Équipe", "Partenaires", "Personnel"];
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
            Carnet d’adresses
          </span>
          <h1>Contacts</h1>
          <p>{contactList.length} personnes · synchronisé avec vos comptes</p>
        </div>
        <button className="add-contact-button" onClick={() => setAddingContact(true)}>
          <span>+</span>
          Nouveau contact
        </button>
      </header>

      <div className="contacts-layout">
        <aside className="contact-groups">
          <div className="contact-search">
            <Icon name="search" size={15} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Rechercher"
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
                {item}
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
              Synchronisation active
            </span>
            <small>{accountEmail || "Base SQLite locale"}</small>
          </div>
        </aside>

        <div className="contacts-list">
          <div className="contacts-list-head">
            <span>{visibleContacts.length} contacts</span>
            <button onClick={() => void loadRealContacts()}>
              <Icon name="refresh" size={13} />
              Actualiser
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
                <b>Aucun contact trouvé</b>
                <span>Essayez un autre nom ou groupe.</span>
              </div>
            )}
          </div>
        </div>

        {current && (
          <article className="contact-detail">
            <div className="contact-detail-top">
              <button
                aria-label="Supprimer ce contact"
                title="Supprimer ce contact"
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
                  Écrire
                </button>
                <button onClick={() => onCompose(current.email)}>
                  <Icon name="calendar" size={16} />
                  Planifier
                </button>
              </div>
            </div>

            <div className="contact-detail-section">
              <h3>Coordonnées</h3>
              <button className="contact-info-row" onClick={() => onCompose(current.email)}>
                <span>
                  <Icon name="at" size={15} />
                </span>
                <div>
                  <small>Adresse e-mail</small>
                  <b>{current.email}</b>
                </div>
                <Icon name="compose" size={14} />
              </button>
              <div className="contact-info-row">
                <span>
                  <Icon name="users" size={15} />
                </span>
                <div>
                  <small>Groupe</small>
                  <b>{current.group}</b>
                </div>
              </div>
            </div>

            <div className="contact-detail-section">
              <h3>Note</h3>
              <p className="contact-note">{current.note}</p>
            </div>

            <div className="contact-detail-section contact-history">
              <div>
                <h3>Activité récente</h3>
                <span>{current.messages} messages échangés</span>
              </div>
              <button onClick={() => onCompose(current.email)}>
                <span>
                  <Icon name="mail" size={14} />
                </span>
                <div>
                  <b>Contacter directement</b>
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
                <b>Nouveau contact</b>
              </div>
              <button type="button" onClick={() => setAddingContact(false)}>
                <Icon name="close" size={17} />
              </button>
            </header>
            <div className="contact-form-body">
              <div className="contact-avatar-placeholder">
                <Icon name="users" size={21} />
                <button type="button">Carnet SQLite</button>
              </div>
              <label>
                <span>Nom complet</span>
                <input
                  required
                  autoFocus
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="Prénom et nom"
                />
              </label>
              <label>
                <span>Adresse e-mail</span>
                <input
                  required
                  type="email"
                  value={formEmail}
                  onChange={(e) => setFormEmail(e.target.value)}
                  placeholder="nom@entreprise.fr"
                />
              </label>
              <div className="contact-form-split">
                <label>
                  <span>Fonction / Téléphone</span>
                  <input
                    value={formRole}
                    onChange={(e) => setFormRole(e.target.value)}
                    placeholder="Ex. Product designer"
                  />
                </label>
                <label>
                  <span>Entreprise</span>
                  <input
                    value={formCompany}
                    onChange={(e) => setFormCompany(e.target.value)}
                    placeholder="Entreprise"
                  />
                </label>
              </div>
              <label>
                <span>Groupe</span>
                <select value={formGroup} onChange={(e) => setFormGroup(e.target.value)}>
                  <option>Équipe</option>
                  <option>Partenaires</option>
                  <option>Personnel</option>
                </select>
              </label>
              <label>
                <span>Note</span>
                <textarea
                  value={formNote}
                  onChange={(e) => setFormNote(e.target.value)}
                  placeholder="Ajouter un contexte ou une note…"
                />
              </label>
            </div>
            <footer>
              <button type="button" onClick={() => setAddingContact(false)}>
                Annuler
              </button>
              <button type="submit">Créer le contact</button>
            </footer>
          </form>
        </div>
      )}
    </section>
  );
}

