import React from "react";

export interface SystemStatusBannerProps {
  networkError: string | null;
  aiError: string | null;
  onRetrySync: () => void;
  onContinueOffline: () => void;
  onRestartAiEngine: () => void;
  onContinueWithoutAi: () => void;
}

const bannerBaseStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "12px",
  padding: "8px 16px",
  fontSize: "12.5px",
  lineHeight: 1.4,
  borderBottom: "1px solid var(--appearance-border, rgba(128,128,128,0.22))",
  background: "var(--appearance-chrome, rgba(245, 158, 11, 0.12))",
  color: "var(--appearance-text, inherit)",
  flexWrap: "wrap",
};

const actionsStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "8px",
  flexShrink: 0,
};

const buttonBaseStyle: React.CSSProperties = {
  padding: "4px 10px",
  borderRadius: "6px",
  fontSize: "12px",
  fontWeight: 500,
  cursor: "pointer",
  border: "1px solid var(--appearance-border, rgba(128,128,128,0.3))",
  background: "transparent",
  color: "inherit",
};

const primaryButtonStyle: React.CSSProperties = {
  ...buttonBaseStyle,
  background: "rgba(217, 119, 6, 0.16)",
  borderColor: "rgba(217, 119, 6, 0.45)",
};

export function SystemStatusBanner({
  networkError,
  aiError,
  onRetrySync,
  onContinueOffline,
  onRestartAiEngine,
  onContinueWithoutAi,
}: SystemStatusBannerProps) {
  if (!networkError && !aiError) {
    return null;
  }

  return (
    <div role="status" aria-live="polite" className="system-status-banners">
      {networkError && (
        <div
          style={{
            ...bannerBaseStyle,
            background: "rgba(217, 119, 6, 0.10)",
          }}
        >
          <span>
            <strong>Synchronisation réseau interrompue :</strong> {networkError}
          </span>
          <div style={actionsStyle}>
            <button type="button" style={primaryButtonStyle} onClick={onRetrySync}>
              Réessayer
            </button>
            <button type="button" style={buttonBaseStyle} onClick={onContinueOffline}>
              Continuer hors-ligne
            </button>
          </div>
        </div>
      )}

      {aiError && (
        <div
          style={{
            ...bannerBaseStyle,
            background: "rgba(220, 38, 38, 0.10)",
          }}
        >
          <span>
            <strong>Moteur IA local indisponible :</strong> {aiError}
          </span>
          <div style={actionsStyle}>
            <button type="button" style={primaryButtonStyle} onClick={onRestartAiEngine}>
              Redémarrer le moteur
            </button>
            <button type="button" style={buttonBaseStyle} onClick={onContinueWithoutAi}>
              Continuer sans l&apos;IA
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
