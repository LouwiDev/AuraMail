import React, { useState, useEffect, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Icon } from '../coolicons';
import {
  type TriageCategory,
  type DeepTriageStats,
  type DeepClearResult,
  readCustomCategories,
  saveCustomCategories,
} from '../types';

const toList = (value: string | string[] | undefined | null): string =>
  Array.isArray(value) ? value.join(', ') : (value ?? '');

const BLANK_CAT: TriageCategory = {
  id: '',
  name: '',
  color: '#3b82f6',
  description: '',
  strictSenders: '',
  strictKeywords: '',
  priority: 3,
  suggestedAction: 'inbox',
  isSystem: false,
};

export interface CategoriesRulesTabProps {
  onNotify?: (msg: string) => void;
  onResetAllTags?: (accountId?: string) => Promise<void> | void;
  selectedAccountId?: string;
}

export const CategoriesRulesTab: React.FC<CategoriesRulesTabProps> = ({
  onNotify,
  onResetAllTags,
  selectedAccountId,
}) => {
  const [categories, setCategories] = useState<TriageCategory[]>(readCustomCategories());
  const [editing, setEditing] = useState<TriageCategory | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [confirmingReset, setConfirmingReset] = useState<'all' | 'account' | null>(null);
  const [isResetting, setIsResetting] = useState(false);
  const [deepStats, setDeepStats] = useState<DeepTriageStats | null>(null);

  const totalMails = deepStats?.totalEmails ?? deepStats?.totalEmailsInMailbox ?? 0;
  const foldersCount = deepStats?.totalFolders ?? deepStats?.folders?.length ?? 0;
  const triagedCount = deepStats?.triagedCount ?? 0;
  const remainingCount = deepStats?.remainingCount ?? 0;

  const loadStats = useCallback(async () => {
    try {
      const stats = await invoke<DeepTriageStats>('get_deep_triage_stats', {
        accountId: selectedAccountId || null,
        includeAllFolders: true,
      });
      setDeepStats(stats);
    } catch (e) {
      console.warn('get_deep_triage_stats error:', e);
    }
  }, [selectedAccountId]);

  useEffect(() => {
    invoke<TriageCategory[]>('list_triage_categories')
      .then(res => res?.length && setCategories(res))
      .catch(() => {});
    void loadStats();
  }, [loadStats]);

  const handleResetTags = async (scope: 'all' | 'account') => {
    setIsResetting(true);
    const targetAccountId = scope === 'account' ? selectedAccountId : undefined;
    try {
      const res = await invoke<DeepClearResult>('deep_clear_all_triage_tags', {
        accountId: targetAccountId || null,
      });
      if (onResetAllTags) {
        await onResetAllTags(targetAccountId);
      }
      const totalMailbox = res?.totalEmailsInMailbox || totalMails || 0;
      const totalFolders = res?.totalFolders || foldersCount || 0;
      onNotify?.(`${totalMailbox.toLocaleString()} courriel(s) détagué(s) avec succès dans les ${totalFolders} dossiers de la boîte ! Triage réinitialisé à zéro.`);
      setConfirmingReset(null);
      await loadStats();
    } catch (e) {
      console.error(e);
      onNotify?.('Erreur lors de la réinitialisation du triage.');
    } finally {
      setIsResetting(false);
    }
  };

  const save = (cat: TriageCategory) => {
    const toSave = { ...cat, id: cat.id || `cat-${Date.now()}` };
    const next = categories.some(c => c.id === toSave.id)
      ? categories.map(c => (c.id === toSave.id ? toSave : c))
      : [...categories, toSave];
    setCategories(next);
    saveCustomCategories(next);
    invoke('save_triage_category', { category: toSave }).catch(() => {});
    setEditing(null);
  };

  const remove = (cat: TriageCategory) => {
    if (cat.isSystem) {
      setErrorMsg('Impossible de supprimer une catégorie système.');
      setTimeout(() => setErrorMsg(''), 3000);
      return;
    }
    const next = categories.filter(c => c.id !== cat.id);
    setCategories(next);
    saveCustomCategories(next);
    invoke('delete_triage_category', { id: cat.id }).catch(() => {});
  };

  return (
    <div className="setting-detail-card">
      <h2>Catégories &amp; Règles strictes</h2>
      <p>Gérez vos catégories et leurs règles associées.</p>
      <button className="settings-primary-action" type="button" onClick={() => setEditing(BLANK_CAT)}>＋ Nouvelle catégorie</button>
      {errorMsg && <div className="settings-form-error" role="alert">{errorMsg}</div>}
      {editing && (
        <div className="edit-form">
          <input
            placeholder="Nom"
            value={editing.name}
            onChange={e => setEditing({ ...editing, name: e.target.value })}
          />
          <input
            type="color"
            value={editing.color}
            onChange={e => setEditing({ ...editing, color: e.target.value })}
          />
          <input
            placeholder="Description"
            value={editing.description}
            onChange={e => setEditing({ ...editing, description: e.target.value })}
          />
          <label className="edit-form-field">
            <span>Priorité</span>
            <select
            className="aura-native-select"
            value={editing.priority}
            onChange={e => setEditing({ ...editing, priority: Number(e.target.value) })}
          >
            {[1, 2, 3, 4, 5].map(p => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
            </select>
          </label>
          <label className="edit-form-field">
            <span>Action suggérée</span>
            <select
            className="aura-native-select"
            value={editing.suggestedAction}
            onChange={e => setEditing({ ...editing, suggestedAction: e.target.value as TriageCategory['suggestedAction'] })}
          >
            {['inbox', 'archive', 'pin', 'trash'].map(a => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
            </select>
          </label>
          <input
            placeholder="Expéditeurs stricts"
            value={editing.strictSenders}
            onChange={e => setEditing({ ...editing, strictSenders: e.target.value })}
          />
          <input
            placeholder="Mots-clés stricts"
            value={editing.strictKeywords}
            onChange={e => setEditing({ ...editing, strictKeywords: e.target.value })}
          />
          <div className="edit-form-actions">
            <button className="onboarding-primary compact-primary" type="button" onClick={() => editing && save(editing)}>Enregistrer</button>
            <button className="settings-secondary-action" type="button" onClick={() => setEditing(null)}>Annuler</button>
          </div>
        </div>
      )}
      <div className="category-list">
        {(Array.isArray(categories) ? categories : []).map(cat => {
          const sendersStr = toList(cat.strictSenders);
  const keywordsStr = toList(cat.strictKeywords);

          return (
            <article key={cat.id} className="category-rule-card">
              <span className="category-rule-dot" style={{ backgroundColor: cat.color || '#7161df' }} />
              <div className="category-rule-copy">
                <strong>{cat.name}</strong>
                {cat.description && <span>{cat.description}</span>}
                <small>Priorité {cat.priority ?? 3} · Action : {cat.suggestedAction || 'inbox'}</small>
                {(sendersStr || keywordsStr) && (
                  <small>{[sendersStr && `Expéditeurs : ${sendersStr}`, keywordsStr && `Mots-clés : ${keywordsStr}`].filter(Boolean).join(' · ')}</small>
                )}
              </div>
              <div className="category-rule-actions">
                <button className="settings-secondary-action" type="button" onClick={() => setEditing(cat)}>Modifier</button>
                <button className="settings-secondary-action danger" type="button" onClick={() => remove(cat)} disabled={cat.isSystem}>Supprimer</button>
              </div>
            </article>
          );
        })}
      </div>

      {/* Section Réinitialisation & Tout détaguer */}
      <div
        style={{
          marginTop: 28,
          padding: '16px 18px',
          borderRadius: 12,
          background: 'var(--theme-surface, #ffffff)',
          border: '1px solid var(--theme-border, #e2e8f0)',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        <div>
          <h3 style={{ margin: '0 0 4px', fontSize: 14, fontWeight: 700, color: 'var(--theme-text)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Icon name="arrow-reload-02" size={16} /> Réinitialisation &amp; Détagage en profondeur
          </h3>
          <p style={{ margin: 0, fontSize: 12, color: 'var(--theme-muted, #64748b)', lineHeight: 1.5 }}>
            Supprime tous les tags et étiquettes attribués lors du triage (manuel ou Laya) sur l'intégralité de vos courriels (dossiers compris), et replace l'ensemble de vos messages dans la file du mode Nettoyage pour recommencer le tri de zéro.
          </p>
        </div>

        {deepStats && (
          <div
            style={{
              display: 'flex',
              gap: 16,
              flexWrap: 'wrap',
              padding: '10px 14px',
              borderRadius: 8,
              background: 'rgba(59, 130, 246, 0.06)',
              border: '1px solid rgba(59, 130, 246, 0.2)',
              fontSize: 12,
              color: 'var(--theme-text)',
            }}
          >
            <div>
              Total boîte : <b>{totalMails.toLocaleString()}</b> courriels
            </div>
            <div>
              Dossiers : <b>{foldersCount}</b>
            </div>
            <div>
              Déjà triés : <b>{triagedCount.toLocaleString()}</b>
            </div>
            <div>
              Restants à trier : <b>{remainingCount.toLocaleString()}</b>
            </div>
          </div>
        )}

        {confirmingReset ? (
          <div
            style={{
              padding: 12,
              borderRadius: 8,
              background: 'rgba(239, 68, 68, 0.08)',
              border: '1px solid rgba(239, 68, 68, 0.25)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <p style={{ margin: 0, fontSize: 12, fontWeight: 600, color: '#ef4444' }}>
              Confirmer le détagage en profondeur {confirmingReset === 'account' ? 'du compte actif' : 'de TOUS les comptes'} ?
            </p>
            <small style={{ color: 'var(--theme-muted, #64748b)', fontSize: 11 }}>
              Cette action effacera l'intégralité des tags et assignations pour l'ensemble des{' '}
              <b>{totalMails.toLocaleString()}</b> courriels (tous les dossiers compris : Université, Factures, INBOX, Services-Tech, etc.). Vos règles de catégories ne seront pas supprimées.
            </small>
            <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
              <button
                type="button"
                className="settings-secondary-action danger"
                disabled={isResetting}
                onClick={() => void handleResetTags(confirmingReset)}
                style={{ background: '#ef4444', color: '#fff', border: 'none' }}
              >
                {isResetting ? 'Détagage en profondeur…' : 'Oui, tout détaguer en profondeur'}
              </button>
              <button
                type="button"
                className="settings-secondary-action"
                disabled={isResetting}
                onClick={() => setConfirmingReset(null)}
              >
                Annuler
              </button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {selectedAccountId && (
              <button
                type="button"
                className="settings-secondary-action"
                onClick={() => setConfirmingReset('account')}
                title="Détaguer en profondeur tous les dossiers du compte sélectionné"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <Icon name="arrow-reload-02" size={14} /> Détaguer le compte actif (tous dossiers)
              </button>
            )}
            <button
              type="button"
              className="settings-secondary-action danger"
              onClick={() => setConfirmingReset('all')}
              title="Détaguer l'ensemble des courriels de toutes vos boîtes et de tous les dossiers"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <Icon name="trash" size={14} /> Tout détaguer en profondeur ({totalMails > 0 ? `${totalMails.toLocaleString()} courriels` : 'Tous dossiers'})
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
