import React, { useState, useEffect, useRef, useMemo } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Icon } from '../coolicons';
import {
  type Mail,
  type TriageCategory,
  type ReclassifyInput,
  type ReclassifyResult,
  DEFAULT_TRIAGE_CATEGORIES,
} from '../types';

export interface CategoryPickerMenuProps {
  mail: Mail;
  currentCategory: string;
  onCategoryChanged: (newCategory: string, learnedRule?: string) => void;
  onClose: () => void;
  onNotify?: (msg: string) => void;
  anchorPosition?: { top?: number; left?: number; bottom?: number; right?: number };
}

const PUBLIC_WEBMAILS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.fr', 'hotmail.com',
  'hotmail.fr', 'outlook.com', 'outlook.fr', 'live.com', 'live.fr',
  'icloud.com', 'me.com', 'orange.fr', 'wanadoo.fr', 'free.fr', 'sfr.fr',
  'laposte.net', 'proton.me', 'protonmail.com',
]);

export function CategoryPickerMenu({
  mail,
  currentCategory,
  onCategoryChanged,
  onClose,
  onNotify,
  anchorPosition,
}: CategoryPickerMenuProps) {
  const [categories, setCategories] = useState<TriageCategory[]>(DEFAULT_TRIAGE_CATEGORIES);
  const [learnRule, setLearnRule] = useState<boolean>(true);
  const [ruleType, setRuleType] = useState<'domain' | 'sender'>('domain');
  const [customKeyword, setCustomKeyword] = useState<string>('');
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  // Extract clean email and domain
  const { cleanEmail, domain, isPublicWebmail } = useMemo(() => {
    const raw = mail.email || mail.sender || '';
    let extracted = raw.trim().toLowerCase();
    const match = raw.match(/<([^>]+)>/);
    if (match && match[1]) {
      extracted = match[1].trim().toLowerCase();
    }
    let d: string | null = null;
    if (extracted.includes('@')) {
      d = extracted.split('@').pop()?.toLowerCase() || null;
    }
    const isPublic = d ? PUBLIC_WEBMAILS.has(d) : false;
    return {
      cleanEmail: extracted,
      domain: d,
      isPublicWebmail: isPublic,
    };
  }, [mail.email, mail.sender]);

  // Load custom categories from SQLite
  useEffect(() => {
    let active = true;
    invoke<TriageCategory[]>('list_triage_categories')
      .then(res => {
        if (active && res && res.length > 0) {
          setCategories(res);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Set default ruleType: if public webmail, use 'sender', otherwise 'domain'
  useEffect(() => {
    if (isPublicWebmail) {
      setRuleType('sender');
    } else {
      setRuleType('domain');
    }
  }, [isPublicWebmail]);

  // Close on Escape or click outside
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    const handleClickOutside = (e: MouseEvent) => {
      if ((e.target as Element).closest?.('[data-category-trigger]')) return;

      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('scroll', onClose, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('scroll', onClose, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);

  const handleSelectCategory = async (newCat: string) => {
    if (isSubmitting) return;
    setIsSubmitting(true);

    const input: ReclassifyInput = {
      accountId: mail.accountId || '',
      messageId: mail.messageId || String(mail.id),
      threadId: mail.threadId || null,
      sender: mail.sender || mail.email,
      emailAddress: cleanEmail,
      subject: mail.subject || null,
      snippet: mail.preview || null,
      oldCategory: currentCategory,
      newCategory: newCat,
      learnRule,
      ruleType: learnRule ? ruleType : undefined,
      customKeyword: learnRule && customKeyword.trim() ? customKeyword.trim() : null,
    };

    try {
      const res = await invoke<ReclassifyResult>('reclassify_email_and_learn', { input });
      try {
        const updatedCats = await invoke<TriageCategory[]>('list_triage_categories');
        if (Array.isArray(updatedCats) && updatedCats.length > 0) {
          localStorage.setItem('auramail-custom-categories', JSON.stringify(updatedCats));
        }
      } catch {}
      onCategoryChanged(newCat, res.learnedRule || undefined);
      if (res.learnedRule) {
        onNotify?.(`Reclassé en #${newCat} — ${res.learnedRule}`);
      } else {
        onNotify?.(`Reclassé en #${newCat}`);
      }
      onClose();
    } catch (err) {
      console.error('reclassify_email_and_learn error:', err);
      onNotify?.(`Erreur lors du reclassement en #${newCat}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const popoverStyle: React.CSSProperties = {
    position: anchorPosition ? 'fixed' : 'absolute',
    top: anchorPosition?.top !== undefined ? Math.min(anchorPosition.top, window.innerHeight - 380) : '100%',
    left: anchorPosition?.left !== undefined ? Math.min(anchorPosition.left, Math.max(10, window.innerWidth - 350)) : 0,
    zIndex: 9999,
    minWidth: 280,
    maxWidth: 340,
    background: 'var(--theme-surface, #ffffff)',
    borderRadius: 12,
    border: '1px solid var(--theme-border, #e2e8f0)',
    boxShadow: '0 12px 36px rgba(0,0,0,0.18), 0 4px 12px rgba(0,0,0,0.08)',
    padding: '12px',
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
    backdropFilter: 'blur(10px)',
  };

  return (
    <div ref={popoverRef} style={popoverStyle} role="dialog" aria-label="Reclasser le courriel">
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--theme-border, #f1f5f9)', paddingBottom: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Icon name="tag" size={14} />
          <b style={{ fontSize: 13, color: 'var(--theme-text)' }}>Changer la catégorie</b>
        </div>
        <button
          type="button"
          onClick={onClose}
          style={{ background: 'none', border: 'none', cursor: 'pointer', opacity: 0.6, padding: 2, display: 'flex', alignItems: 'center' }}
          title="Fermer"
        >
          <Icon name="close" size={14} />
        </button>
      </div>

      {/* Categories Grid */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 220, overflowY: 'auto' }}>
        {categories.map(cat => {
          const isCurrent = cat.name.toLowerCase() === currentCategory.toLowerCase();
          return (
            <button
              key={cat.id || cat.name}
              type="button"
              disabled={isSubmitting}
              onClick={() => void handleSelectCategory(cat.name)}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '7px 10px',
                borderRadius: 8,
                background: isCurrent ? `${cat.color}20` : 'transparent',
                border: isCurrent ? `1px solid ${cat.color}50` : '1px solid transparent',
                cursor: 'pointer',
                textAlign: 'left',
                transition: 'all 0.12s ease',
              }}
              onMouseEnter={e => {
                if (!isCurrent) {
                  e.currentTarget.style.background = 'var(--theme-raised, rgba(0,0,0,0.04))';
                }
              }}
              onMouseLeave={e => {
                if (!isCurrent) {
                  e.currentTarget.style.background = 'transparent';
                }
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: '50%',
                    backgroundColor: cat.color,
                    flexShrink: 0,
                  }}
                />
                <span style={{ fontSize: 13, fontWeight: isCurrent ? 700 : 500, color: 'var(--theme-text)' }}>
                  {cat.name}
                </span>
              </div>
              {isCurrent && (
                <span style={{ fontSize: 11, color: cat.color, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 3 }}>Actuel <Icon name="check" size={12} /></span>
              )}
            </button>
          );
        })}
      </div>

      {/* Laya Precision / Learning Section */}
      <div
        style={{
          borderTop: '1px solid var(--theme-border, #f1f5f9)',
          paddingTop: 8,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
        }}
      >
        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 12,
            fontWeight: 600,
            cursor: 'pointer',
            color: 'var(--theme-text)',
          }}
        >
          <input
            type="checkbox"
            checked={learnRule}
            onChange={e => setLearnRule(e.target.checked)}
            style={{ accentColor: 'var(--theme-accent, #d97706)', cursor: 'pointer' }}
          />
          <span>Mémoriser pour Laya IA</span>
        </label>

        {learnRule && (
          <div
            style={{
              background: 'rgba(217, 119, 6, 0.08)',
              border: '1px solid rgba(217, 119, 6, 0.22)',
              borderRadius: 8,
              padding: '6px 8px',
              fontSize: 11,
              color: 'var(--theme-text)',
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
            }}
          >
            <div style={{ lineHeight: 1.4, opacity: 0.9 }}>
              Laya appliquera automatiquement cette catégorie aux prochains courriels de{' '}
              <b>{ruleType === 'domain' && domain ? `@${domain}` : cleanEmail || mail.sender}</b>.
            </div>

            {/* Precision options toggle */}
            {!showAdvanced ? (
              <button
                type="button"
                onClick={() => setShowAdvanced(true)}
                style={{
                  background: 'none',
                  border: 'none',
                  padding: 0,
                  color: 'var(--theme-accent, #d97706)',
                  fontSize: 11,
                  textAlign: 'left',
                  cursor: 'pointer',
                  textDecoration: 'underline',
                  marginTop: 2,
                }}
              >
                <Icon name="settings" size={13} /> Ajuster la portée de la règle…
              </button>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer', fontSize: 11 }}>
                    <input
                      type="radio"
                      name="ruleType"
                      value="domain"
                      checked={ruleType === 'domain'}
                      onChange={() => setRuleType('domain')}
                      disabled={isPublicWebmail}
                    />
                    <span>Domaine ({domain ? `@${domain}` : 'N/A'})</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer', fontSize: 11 }}>
                    <input
                      type="radio"
                      name="ruleType"
                      value="sender"
                      checked={ruleType === 'sender'}
                      onChange={() => setRuleType('sender')}
                    />
                    <span>Adresse exacte</span>
                  </label>
                </div>
                {isPublicWebmail && (
                  <small style={{ color: '#ef4444', fontSize: 10 }}>
                    ℹ️ Expéditeur public ({domain}) : l'adresse exacte est utilisée pour ne pas affecter les autres emails.
                  </small>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span style={{ fontSize: 10, opacity: 0.7 }}>Mot-clé supplémentaire (optionnel) :</span>
                  <input
                    type="text"
                    placeholder="Ex: facture, récapitulatif…"
                    value={customKeyword}
                    onChange={e => setCustomKeyword(e.target.value)}
                    style={{
                      padding: '3px 6px',
                      borderRadius: 4,
                      border: '1px solid var(--theme-border)',
                      fontSize: 11,
                      background: 'var(--theme-surface)',
                      color: 'var(--theme-text)',
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
