import { useState, useEffect, useMemo } from 'react';
import { Icon } from '../coolicons';
import {
  type Mail,
  type TriageCategory,
  type LayaScoreResult,
  DEFAULT_TRIAGE_CATEGORIES,
} from '../types';

export interface GrillMeOverlayProps {
  mail: Mail;
  scoreResult: LayaScoreResult;
  categories?: TriageCategory[];
  onResolve: (categoryName: string, teachHarness: boolean) => void;
  onSkip: () => void;
}

export function GrillMeOverlay({
  mail,
  scoreResult,
  categories: propCategories,
  onResolve,
  onSkip,
}: GrillMeOverlayProps) {
  // Always guarantee non-empty categories
  const categories = useMemo(() => {
    return propCategories && propCategories.length > 0 ? propCategories : DEFAULT_TRIAGE_CATEGORIES;
  }, [propCategories]);

  const [selectedCat, setSelectedCat] = useState<string>(
    scoreResult.category || categories[0]?.name || 'Urgent'
  );
  const [teachHarness, setTeachHarness] = useState<boolean>(true);

  // Extract domain from sender email for harness rule suggestion
  const senderEmail = mail.email || mail.sender;
  const senderDomain = senderEmail.includes('@')
    ? senderEmail.split('@')[1].replace(/[>)]/g, '').trim()
    : '';

  useEffect(() => {
    if (scoreResult.category) {
      setSelectedCat(scoreResult.category);
    } else if (categories[0]?.name) {
      setSelectedCat(categories[0].name);
    }
  }, [scoreResult, categories]);

  // Keyboard navigation: 1-9 to select categories, Enter to confirm, Escape to skip
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onSkip();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        onResolve(selectedCat, teachHarness);
        return;
      }
      const num = parseInt(e.key, 10);
      if (!isNaN(num) && num >= 1 && num <= categories.length) {
        e.preventDefault();
        const cat = categories[num - 1];
        if (cat) {
          setSelectedCat(cat.name);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [categories, selectedCat, teachHarness, onResolve, onSkip]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Arbitrage IA Laya"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: 'rgba(15, 23, 42, 0.65)',
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
        animation: 'fadeIn 0.2s ease',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: 580,
          background: 'var(--theme-surface, #ffffff)',
          color: 'var(--theme-text, #0f172a)',
          borderRadius: 20,
          border: '1px solid var(--theme-border, #cbd5e1)',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.35)',
          padding: '24px 28px',
          display: 'flex',
          flexDirection: 'column',
          maxHeight: '90vh',
          overflowY: 'auto',
        }}
      >
        {/* Header with Grill-Me Badge */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 34,
                height: 34,
                borderRadius: 10,
                background: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
                color: '#ffffff',
                boxShadow: '0 4px 12px rgba(245, 158, 11, 0.35)',
              }}
            >
              <Icon name="search-magnifying-glass" size={18} />
            </span>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span
                  style={{
                    fontSize: 10,
                    fontWeight: 700,
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                    color: '#d97706',
                    background: 'rgba(245, 158, 11, 0.12)',
                    padding: '2px 6px',
                    borderRadius: 4,
                  }}
                >
                  Grill-Me IA
                </span>
                <span style={{ fontSize: 11, opacity: 0.6 }}>Arbitrage requis</span>
              </div>
              <h2 style={{ margin: '2px 0 0', fontSize: 17, fontWeight: 700 }}>
                Laya hésite : où ranger ce courriel ?
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onSkip}
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              color: 'var(--theme-muted, #64748b)',
              padding: 6,
              borderRadius: 8,
            }}
            title="Passer (Échap)"
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        {/* Email Snapshot Card */}
        <div
          style={{
            background: 'var(--theme-raised, #f8fafc)',
            border: '1px solid var(--theme-border, #e2e8f0)',
            borderRadius: 14,
            padding: '14px 16px',
            marginBottom: 16,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--accent, #9c5149)' }}>
              {mail.sender} {mail.email ? `<${mail.email}>` : ''}
            </span>
            <span style={{ fontSize: 11, opacity: 0.6 }}>{mail.time}</span>
          </div>
          <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 6 }}>
            {mail.subject || '(Sans objet)'}
          </div>
          <p
            style={{
              margin: 0,
              fontSize: 12,
              lineHeight: 1.5,
              opacity: 0.85,
              maxHeight: 70,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              display: '-webkit-box',
              WebkitLineClamp: 3,
              WebkitBoxOrient: 'vertical',
            }}
          >
            {mail.preview || mail.body?.slice(0, 200)}
          </p>
        </div>

        {/* Laya Hesitation Breakdown */}
        <div
          style={{
            background: 'rgba(245, 158, 11, 0.08)',
            border: '1px solid rgba(245, 158, 11, 0.25)',
            borderRadius: 12,
            padding: '12px 16px',
            marginBottom: 18,
            fontSize: 12,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ color: '#d97706', fontWeight: 700 }}>Dilemme identifié :</span>
            <span>
              <b>{scoreResult.category}</b> ({Math.round(scoreResult.confidence * 100)}%)
              {scoreResult.secondCategory && (
                <> vs <b>{scoreResult.secondCategory}</b> ({Math.round(Math.max(10, (scoreResult.confidence - scoreResult.margin) * 100))}%)</>
              )}
            </span>
          </div>
          <span style={{ fontSize: 11, opacity: 0.7, fontStyle: 'italic' }}>
            {scoreResult.margin <= 0.05
              ? 'Égalité presque parfaite'
              : `Écart serré (${Math.round(scoreResult.margin * 100)}% de marge)`}
          </span>
        </div>

        {/* Categories Selection Grid */}
        <div style={{ marginBottom: 18 }}>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 10, opacity: 0.9 }}>
            Choisissez la bonne destination (ou tapez le chiffre au clavier) :
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))',
              gap: 10,
            }}
          >
            {categories.map((cat, idx) => {
              const isSelected = selectedCat.toLowerCase() === cat.name.toLowerCase();
              return (
                <button
                  key={cat.id || cat.name}
                  type="button"
                  onClick={() => setSelectedCat(cat.name)}
                  onDoubleClick={() => onResolve(cat.name, teachHarness)}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-start',
                    gap: 6,
                    padding: '10px 14px',
                    borderRadius: 12,
                    border: isSelected
                      ? `2px solid ${cat.color || 'var(--accent, #9c5149)'}`
                      : '1px solid var(--theme-border, #cbd5e1)',
                    background: isSelected
                      ? `${cat.color || 'var(--accent, #9c5149)'}18`
                      : 'var(--theme-surface, #ffffff)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    boxShadow: isSelected ? `0 0 0 3px ${cat.color}22` : 'none',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                    <span
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: '50%',
                        backgroundColor: cat.color || '#94a3b8',
                      }}
                    />
                    <kbd
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        padding: '2px 6px',
                        borderRadius: 4,
                        background: isSelected ? cat.color : 'var(--theme-raised, #e2e8f0)',
                        color: isSelected ? '#ffffff' : 'inherit',
                      }}
                    >
                      {idx + 1}
                    </kbd>
                  </div>
                  <strong style={{ fontSize: 13, color: isSelected ? cat.color : 'inherit' }}>
                    {cat.name}
                  </strong>
                </button>
              );
            })}
          </div>
        </div>

        {/* Teach Harness Checkbox */}
        <label
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 10,
            padding: '12px 14px',
            borderRadius: 10,
            background: 'var(--theme-raised, #f1f5f9)',
            border: '1px solid var(--theme-border, #e2e8f0)',
            cursor: 'pointer',
            fontSize: 12,
            marginBottom: 20,
            userSelect: 'none',
          }}
        >
          <input
            type="checkbox"
            checked={teachHarness}
            onChange={e => setTeachHarness(e.target.checked)}
            style={{ marginTop: 2, cursor: 'pointer' }}
          />
          <div>
            <b>Mémoriser dans le harnais de règles de triage</b>
            <div style={{ opacity: 0.75, fontSize: 11, marginTop: 2 }}>
              Ajoute automatiquement {senderDomain ? `le domaine @${senderDomain}` : mail.sender} aux règles de <b>{selectedCat}</b>. Laya ne demandera plus jamais pour ce correspondant.
            </div>
          </div>
        </label>

        {/* Actions Footer */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button
            type="button"
            onClick={onSkip}
            style={{
              padding: '9px 18px',
              borderRadius: 10,
              border: '1px solid var(--theme-border, #cbd5e1)',
              background: 'transparent',
              color: 'var(--theme-text)',
              fontSize: 13,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Passer (Échap)
          </button>
          <button
            type="button"
            onClick={() => onResolve(selectedCat, teachHarness)}
            style={{
              padding: '9px 22px',
              borderRadius: 10,
              border: 'none',
              background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
              color: '#ffffff',
              fontSize: 13,
              fontWeight: 700,
              cursor: 'pointer',
              boxShadow: '0 4px 14px rgba(16, 185, 129, 0.35)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <Icon name="check" size={16} />
            <span>Valider {selectedCat} (Entrée)</span>
          </button>
        </div>
      </div>
    </div>
  );
}
