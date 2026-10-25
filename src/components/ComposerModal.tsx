import React, { useState, useEffect } from 'react';
import { Icon } from '../coolicons';

export interface ComposerModalProps {
  show: boolean;
  onClose: () => void;
  onSend: (to: string, subject: string, body: string) => Promise<void>;
  onSaveDraft: (to: string, subject: string, body: string) => Promise<void>;
  initialTo?: string;
  initialSubject?: string;
  initialBody?: string;
  saving: boolean;
  error: string;
}

export function ComposerModal({
  show,
  onClose,
  onSend,
  onSaveDraft,
  initialTo = '',
  initialSubject = '',
  initialBody = '',
  saving,
  error,
}: ComposerModalProps) {
  const [to, setTo] = useState(initialTo);
  const [subject, setSubject] = useState(initialSubject);
  const [body, setBody] = useState(initialBody);

  useEffect(() => {
    setTo(initialTo);
    setSubject(initialSubject);
    setBody(initialBody);
  }, [initialTo, initialSubject, initialBody, show]);

  if (!show) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void onSend(to, subject, body);
  };

  return (
    <div className="modal-backdrop" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="compose-modal" onSubmit={handleSubmit}>
        <div className="compose-header">
          <b>{subject.startsWith('Re:') ? 'Répondre' : 'Nouveau message'}</b>
          <button type="button" onClick={onClose}><Icon name="close-sm" size={18} /></button>
        </div>
        <label>À <input value={to} onChange={e => setTo(e.target.value)} placeholder="destinataire@exemple.fr" type="email" required /></label>
        <label>Objet <input value={subject} onChange={e => setSubject(e.target.value)} placeholder="Objet du message" required /></label>
        <textarea value={body} onChange={e => setBody(e.target.value)} placeholder="Votre message..." required />
        {error && <p className="google-auth-error">{error}</p>}
        <div className="compose-footer">
          <button type="button" className="save-draft-button" disabled={saving} onClick={() => void onSaveDraft(to, subject, body)}>
            <Icon name="file-blank" size={13} /> {saving ? 'Enregistrement…' : 'Enregistrer brouillon'}
          </button>
          <button type="submit" className="primary-button" disabled={!to.trim() || saving}>
            {saving ? 'Envoi…' : 'Envoyer'} <Icon name="paper-plane" size={13} />
          </button>
        </div>
      </form>
    </div>
  );
}