import React, { useState, useEffect, useMemo } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Icon } from '../coolicons';
import { type Contact } from '../types';

export interface ContactsViewProps {
  selectedMailboxId: string;
  onOpenComposer: (opts: { to?: string }) => void;
  onNotify: (msg: string) => void;
}

export function ContactsView({
  selectedMailboxId,
  onOpenComposer,
  onNotify,
}: ContactsViewProps) {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [editingContact, setEditingContact] = useState<Contact | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  // Form fields
  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formCompany, setFormCompany] = useState('');
  const [formNotes, setFormNotes] = useState('');

  const loadContacts = async () => {
    setLoading(true);
    try {
      const data = await invoke<Contact[]>('gmail_get_contacts', {
        accountId: selectedMailboxId || null,
      });
      setContacts(data);
    } catch (err) {
      console.error(err);
      onNotify('Erreur lors du chargement des contacts');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadContacts();
  }, [selectedMailboxId]);

  const filteredContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(
      c =>
        c.name.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        (c.company && c.company.toLowerCase().includes(q)) ||
        (c.phone && c.phone.toLowerCase().includes(q))
    );
  }, [contacts, searchQuery]);

  const handleOpenCreate = () => {
    setEditingContact(null);
    setFormName('');
    setFormEmail('');
    setFormPhone('');
    setFormCompany('');
    setFormNotes('');
    setIsCreating(true);
  };

  const handleOpenEdit = (c: Contact) => {
    setEditingContact(c);
    setFormName(c.name);
    setFormEmail(c.email);
    setFormPhone(c.phone || '');
    setFormCompany(c.company || '');
    setFormNotes(c.notes || '');
    setIsCreating(true);
  };

  const handleSaveContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim() || !formEmail.trim()) {
      onNotify('Le nom et l’adresse email sont obligatoires.');
      return;
    }

    const accountIdToSave =
      selectedMailboxId && selectedMailboxId !== 'ALL_ACCOUNTS' && selectedMailboxId !== 'UNIFIED'
        ? selectedMailboxId
        : undefined;

    const contactToSave: Contact = {
      id: editingContact ? editingContact.id : '',
      accountId: accountIdToSave,
      name: formName.trim(),
      email: formEmail.trim(),
      phone: formPhone.trim() || undefined,
      company: formCompany.trim() || undefined,
      notes: formNotes.trim() || undefined,
      createdAt: editingContact ? editingContact.createdAt : '',
      updatedAt: '',
    };

    try {
      await invoke('gmail_save_contact', { contact: contactToSave });
      onNotify(editingContact ? 'Contact mis à jour' : 'Contact ajouté avec succès');
      setIsCreating(false);
      await loadContacts();
    } catch (err: unknown) {
      console.error('Erreur sauvegarde contact:', err);
      const msg = err instanceof Error ? err.message : String(err);
      onNotify(`Erreur: ${msg}`);
    }
  };

  const handleDeleteContact = async (id: string, name: string) => {
    if (!window.confirm(`Supprimer le contact « ${name} » ?`)) return;
    try {
      await invoke('gmail_delete_contact', { id });
      onNotify('Contact supprimé');
      await loadContacts();
    } catch (err) {
      console.error(err);
      onNotify('Erreur lors de la suppression');
    }
  };

  const handleExportVCard = async () => {
    try {
      const vcard = await invoke<string>('gmail_export_vcard', {
        accountId: selectedMailboxId || null,
      });
      const blob = new Blob([vcard], { type: 'text/vcard;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `contacts-auramail-${new Date().toISOString().slice(0, 10)}.vcf`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify('Contacts exportés en format vCard (.vcf)');
    } catch (err) {
      console.error(err);
      onNotify('Erreur lors de l’export des contacts');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    try {
      const count = await invoke<number>('gmail_import_vcard', {
        accountId: selectedMailboxId || null,
        content: text,
      });
      onNotify(`${count} contact(s) importé(s) avec succès !`);
      await loadContacts();
    } catch (err) {
      console.error(err);
      onNotify('Erreur lors de l’import du fichier');
    }
    e.target.value = '';
  };

  const colorForName = (name: string) => {
    const colors = ['#7161df', '#45a064', '#5392d4', '#ea7790', '#f3af52', '#a275e5'];
    let hash = 0;
    for (let i = 0; i < name.length; i++) hash += name.charCodeAt(i);
    return colors[Math.abs(hash) % colors.length];
  };

  return (
    <section className="content-page contacts-page" style={{ maxWidth: 1100, margin: '0 auto' }}>
      <div className="eyebrow">CARNET D'ADRESSES</div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 20 }}>
        <div>
          <h1 style={{ margin: '4px 0' }}>Vos Contacts ({contacts.length})</h1>
          <p className="page-subtitle">Gérez vos relations personnelles et professionnelles en toute simplicité.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <label
            className="settings-primary-action"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              cursor: 'pointer',
              background: 'var(--theme-surface, #fff)',
              color: 'var(--theme-text, #252638)',
              border: '1px solid var(--theme-border, #ececf2)',
              fontSize: 11,
              padding: '6px 12px',
              borderRadius: 8,
            }}
          >
            <Icon name="upload" size={14} /> Importer vCard / CSV
            <input type="file" accept=".vcf,.vcard,.csv" style={{ display: 'none' }} onChange={handleImportFile} />
          </label>
          <button
            type="button"
            className="settings-primary-action"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              background: 'var(--theme-surface, #fff)',
              color: 'var(--theme-text, #252638)',
              border: '1px solid var(--theme-border, #ececf2)',
              fontSize: 11,
              padding: '6px 12px',
              borderRadius: 8,
            }}
            onClick={handleExportVCard}
          >
            <Icon name="download" size={14} /> Exporter (.vcf)
          </button>
          <button
            type="button"
            className="settings-primary-action"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              background: 'var(--accent, #7161df)',
              color: '#fff',
              border: 0,
              fontSize: 11,
              padding: '7px 14px',
              borderRadius: 8,
              cursor: 'pointer',
              fontWeight: 600,
            }}
            onClick={handleOpenCreate}
          >
            <Icon name="add-plus" size={14} /> Nouveau contact
          </button>
        </div>
      </div>

      <div style={{ marginBottom: 16, display: 'flex', alignItems: 'center', gap: 10 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            flex: 1,
            maxWidth: 380,
            padding: '6px 12px',
            borderRadius: 8,
            border: '1px solid var(--theme-border, #ececf2)',
            background: 'var(--theme-surface, #fff)',
          }}
        >
          <Icon name="search" size={15} />
          <input
            type="text"
            placeholder="Rechercher par nom, email, entreprise..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            style={{ border: 0, outline: 'none', background: 'transparent', width: '100%', fontSize: 12, color: 'inherit' }}
          />
          {searchQuery && (
            <button type="button" onClick={() => setSearchQuery('')} style={{ border: 0, background: 'none', cursor: 'pointer', color: 'inherit', padding: 0, display: 'grid', placeItems: 'center' }} aria-label="Effacer">
              <Icon name="close" size={13} />
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <p style={{ color: 'var(--theme-muted, #9394a5)', fontSize: 12 }}>Chargement des contacts...</p>
      ) : filteredContacts.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '40px 20px', border: '1px dashed var(--theme-border, #ececf2)', borderRadius: 12, background: 'var(--theme-raised, #fff)' }}>
          <div style={{ width: 52, height: 52, borderRadius: '50%', background: 'var(--accent-soft, #f0edff)', color: 'var(--accent, #7161df)', display: 'grid', placeItems: 'center', margin: '0 auto 12px' }}>
            <Icon name="users" size={24} />
          </div>
          <b style={{ fontSize: 14 }}>{searchQuery ? 'Aucun contact correspondant' : 'Aucun contact enregistré'}</b>
          <p style={{ fontSize: 11, color: 'var(--theme-muted, #9394a5)', margin: '6px 0 16px' }}>
            {searchQuery ? 'Modifiez vos termes de recherche.' : 'Ajoutez vos contacts réguliers ou importez un fichier .vcf/.csv pour les retrouver ici.'}
          </p>
          {!searchQuery && (
            <button
              type="button"
              className="settings-primary-action"
              style={{ background: 'var(--accent, #7161df)', color: '#fff', border: 0, padding: '8px 16px', borderRadius: 8, cursor: 'pointer', fontSize: 11 }}
              onClick={handleOpenCreate}
            >
              Créer mon premier contact
            </button>
          )}
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
            gap: 12,
          }}
        >
          {filteredContacts.map(c => {
            const initials = c.name.trim().slice(0, 2).toUpperCase() || c.email.slice(0, 2).toUpperCase();
            const avatarColor = colorForName(c.name || c.email);
            return (
              <div
                key={c.id}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 12,
                  padding: 14,
                  borderRadius: 12,
                  border: '1px solid var(--theme-border, #ececf2)',
                  background: 'var(--theme-raised, #fff)',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.02)',
                  position: 'relative',
                }}
              >
                <div
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: '50%',
                    background: avatarColor,
                    color: '#fff',
                    display: 'grid',
                    placeItems: 'center',
                    fontWeight: 700,
                    fontSize: 13,
                    flexShrink: 0,
                  }}
                >
                  {initials}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <b style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--theme-text, #252638)' }}>
                      {c.name}
                    </b>
                    {c.company && (
                      <span
                        style={{
                          fontSize: 9,
                          fontWeight: 600,
                          padding: '2px 6px',
                          borderRadius: 6,
                          background: 'var(--accent-soft, #f0edff)',
                          color: 'var(--accent, #7161df)',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {c.company}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--theme-muted, #9394a5)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {c.email}
                  </div>
                  {c.phone && (
                    <div style={{ fontSize: 11, color: 'var(--theme-muted, #9394a5)', marginTop: 3, display: 'flex', alignItems: 'center', gap: 5 }}>
                      <Icon name="phone" size={12} style={{ flexShrink: 0 }} /> {c.phone}
                    </div>
                  )}
                  {c.notes && (
                    <p style={{ fontSize: 10, color: 'var(--theme-text, #555467)', marginTop: 6, marginBottom: 0, lineHeight: 1.4, fontStyle: 'italic' }}>
                      « {c.notes} »
                    </p>
                  )}
                  <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
                    <button
                      type="button"
                      title="Écrire un message"
                      onClick={() => onOpenComposer({ to: c.email })}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        fontSize: 10,
                        fontWeight: 600,
                        padding: '4px 8px',
                        borderRadius: 6,
                        border: '1px solid var(--theme-border, #ececf2)',
                        background: 'var(--theme-surface, #fff)',
                        color: 'var(--accent, #7161df)',
                        cursor: 'pointer',
                      }}
                    >
                      <Icon name="paper-plane" size={12} /> Écrire
                    </button>
                    <button
                      type="button"
                      title="Modifier le contact"
                      onClick={() => handleOpenEdit(c)}
                      style={{
                        padding: '4px 8px',
                        fontSize: 10,
                        borderRadius: 6,
                        border: '1px solid var(--theme-border, #ececf2)',
                        background: 'var(--theme-surface, #fff)',
                        color: 'inherit',
                        cursor: 'pointer',
                      }}
                    >
                      <Icon name="edit" size={12} />
                    </button>
                    <button
                      type="button"
                      title="Supprimer le contact"
                      onClick={() => handleDeleteContact(c.id, c.name)}
                      style={{
                        padding: '4px 8px',
                        fontSize: 10,
                        borderRadius: 6,
                        border: '1px solid #fee2e2',
                        background: 'var(--theme-surface, #fff)',
                        color: '#ef4444',
                        cursor: 'pointer',
                      }}
                    >
                      <Icon name="trash-full" size={12} />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Création / Édition */}
      {isCreating && (
        <div
          className="modal-backdrop"
          onClick={e => {
            if (e.target === e.currentTarget) setIsCreating(false);
          }}
        >
          <div
            style={{
              width: 'min(480px, 92vw)',
              background: 'var(--theme-raised, #fff)',
              borderRadius: 14,
              padding: 22,
              boxShadow: 'var(--shadow, 0 16px 48px rgba(0,0,0,0.2))',
              border: '1px solid var(--theme-border, #ececf2)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                {editingContact ? 'Modifier le contact' : 'Nouveau contact'}
              </h3>
              <button
                type="button"
                onClick={() => setIsCreating(false)}
                style={{ border: 0, background: 'none', cursor: 'pointer', color: 'var(--theme-muted, #9394a5)', padding: 4, display: 'grid', placeItems: 'center' }}
                aria-label="Fermer"
              >
                <Icon name="close" size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveContact} style={{ display: 'grid', gap: 12 }}>
              <div>
                <label style={{ fontSize: 11, fontWeight: 600, display: 'block', marginBottom: 4 }}>Nom complet *</label>
                <input
                  type="text"
                  required
                  autoFocus
                  placeholder="Jean Dupont"
                  value={formName}
                  onChange={e => setFormName(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 7, border: '1px solid var(--theme-border, #ececf2)', background: 'var(--theme-surface, #fff)', color: 'inherit', fontSize: 12, boxSizing: 'border-box' }}
                />
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 600, display: 'block', marginBottom: 4 }}>Adresse e-mail *</label>
                <input
                  type="email"
                  required
                  placeholder="jean.dupont@example.com"
                  value={formEmail}
                  onChange={e => setFormEmail(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 7, border: '1px solid var(--theme-border, #ececf2)', background: 'var(--theme-surface, #fff)', color: 'inherit', fontSize: 12, boxSizing: 'border-box' }}
                />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label style={{ fontSize: 11, fontWeight: 600, display: 'block', marginBottom: 4 }}>Téléphone</label>
                  <input
                    type="tel"
                    placeholder="+33 6 12 34 56 78"
                    value={formPhone}
                    onChange={e => setFormPhone(e.target.value)}
                    style={{ width: '100%', padding: '8px 10px', borderRadius: 7, border: '1px solid var(--theme-border, #ececf2)', background: 'var(--theme-surface, #fff)', color: 'inherit', fontSize: 12, boxSizing: 'border-box' }}
                  />
                </div>
                <div>
                  <label style={{ fontSize: 11, fontWeight: 600, display: 'block', marginBottom: 4 }}>Entreprise / Organisation</label>
                  <input
                    type="text"
                    placeholder="Acme Corp"
                    value={formCompany}
                    onChange={e => setFormCompany(e.target.value)}
                    style={{ width: '100%', padding: '8px 10px', borderRadius: 7, border: '1px solid var(--theme-border, #ececf2)', background: 'var(--theme-surface, #fff)', color: 'inherit', fontSize: 12, boxSizing: 'border-box' }}
                  />
                </div>
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 600, display: 'block', marginBottom: 4 }}>Notes / Commentaires</label>
                <textarea
                  rows={3}
                  placeholder="Informations utiles, rôle, contexte..."
                  value={formNotes}
                  onChange={e => setFormNotes(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 7, border: '1px solid var(--theme-border, #ececf2)', background: 'var(--theme-surface, #fff)', color: 'inherit', fontSize: 12, boxSizing: 'border-box' }}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                <button
                  type="button"
                  onClick={() => setIsCreating(false)}
                  style={{ padding: '7px 14px', borderRadius: 7, border: '1px solid var(--theme-border, #ececf2)', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 12 }}
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  style={{ padding: '7px 16px', borderRadius: 7, border: 0, background: 'var(--accent, #7161df)', color: '#fff', cursor: 'pointer', fontWeight: 600, fontSize: 12 }}
                >
                  {editingContact ? 'Enregistrer les modifications' : 'Créer le contact'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
