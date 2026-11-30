import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import {
  type AuraDateFormat,
  type TriageCard,
  type UserTagItem,
  Avatar,
  Icon,
  TagPickerDropdown,
  formatAuraDate,
  normalizeTagKey,
} from "../shared";

const PILE_SLOTS: Array<{ x: number; y: number; r: number; s: number }> = [
  { x: 152, y: 242, r: -18, s: 0.96 },
  { x: 192, y: 246, r: 24, s: 0.98 },
  { x: 228, y: 240, r: -12, s: 0.95 },
  { x: 170, y: 224, r: 42, s: 0.96 },
  { x: 210, y: 226, r: -30, s: 0.97 },
  { x: 136, y: 228, r: 15, s: 0.92 },
  { x: 244, y: 226, r: -24, s: 0.93 },
  { x: 154, y: 204, r: -44, s: 0.95 },
  { x: 190, y: 202, r: 18, s: 0.98 },
  { x: 224, y: 205, r: 36, s: 0.94 },
  { x: 174, y: 186, r: -22, s: 0.94 },
  { x: 208, y: 188, r: 28, s: 0.95 },
  { x: 144, y: 188, r: 10, s: 0.9 },
  { x: 236, y: 186, r: -38, s: 0.9 },
  { x: 190, y: 170, r: -14, s: 0.95 },
  { x: 164, y: 168, r: 34, s: 0.91 },
  { x: 216, y: 169, r: -26, s: 0.92 },
  { x: 190, y: 152, r: 12, s: 0.93 },
];

function CrumpledPaperGraphic({
  variant = 0,
  tint = "#F8FAFC",
  shadow = "#CBD5E1",
}: {
  variant?: number;
  tint?: string;
  shadow?: string;
}) {
  const v = ((variant % 3) + 3) % 3;
  if (v === 0) {
    return (
      <g>
        <polygon points="-22,-8 -10,-22 10,-20 22,-4 16,16 -4,22 -20,10" fill={tint} stroke="#64748B" strokeWidth="1.2" strokeLinejoin="round" />
        <polygon points="-10,-22 10,-20 2,-2 -12,-6" fill="#FFFFFF" opacity="0.9" />
        <polygon points="2,-2 22,-4 16,16 -4,22" fill={shadow} opacity="0.72" />
        <polygon points="-22,-8 -12,-6 -4,22 -20,10" fill={shadow} opacity="0.45" />
        <polyline points="-22,-8 -12,-6 2,-2 10,-20" fill="none" stroke="#64748B" strokeWidth="1.1" strokeLinejoin="round" />
        <polyline points="-12,-6 -4,22 16,16 2,-2 22,-4" fill="none" stroke="#64748B" strokeWidth="1.1" strokeLinejoin="round" />
        <line x1="-10" y1="-22" x2="2" y2="-2" stroke="#64748B" strokeWidth="1" />
      </g>
    );
  }
  if (v === 1) {
    return (
      <g>
        <polygon points="-20,-14 0,-23 18,-12 21,8 6,21 -14,18 -22,2" fill={tint} stroke="#64748B" strokeWidth="1.2" strokeLinejoin="round" />
        <polygon points="-20,-14 0,-23 4,-4 -10,0" fill="#FFFFFF" opacity="0.88" />
        <polygon points="4,-4 18,-12 21,8 6,21" fill={shadow} opacity="0.7" />
        <polygon points="-22,2 -10,0 6,21 -14,18" fill={shadow} opacity="0.48" />
        <polyline points="-20,-14 -10,0 4,-4 18,-12" fill="none" stroke="#64748B" strokeWidth="1.1" strokeLinejoin="round" />
        <polyline points="-10,0 -14,18 6,21 4,-4 21,8" fill="none" stroke="#64748B" strokeWidth="1.1" strokeLinejoin="round" />
        <line x1="0" y1="-23" x2="4" y2="-4" stroke="#64748B" strokeWidth="1" />
      </g>
    );
  }
  return (
    <g>
      <polygon points="-18,-16 6,-22 22,-6 18,14 -2,22 -19,12 -21,-4" fill={tint} stroke="#64748B" strokeWidth="1.2" strokeLinejoin="round" />
      <polygon points="-18,-16 6,-22 0,-3 -14,-2" fill="#FFFFFF" opacity="0.92" />
      <polygon points="0,-3 22,-6 18,14 -2,22" fill={shadow} opacity="0.74" />
      <polygon points="-21,-4 -14,-2 -2,22 -19,12" fill={shadow} opacity="0.42" />
      <polyline points="-18,-16 -14,-2 0,-3 22,-6" fill="none" stroke="#64748B" strokeWidth="1.1" strokeLinejoin="round" />
      <polyline points="-14,-2 -2,22 18,14 0,-3 6,-22" fill="none" stroke="#64748B" strokeWidth="1.1" strokeLinejoin="round" />
      <line x1="-19" y1="12" x2="0" y2="-3" stroke="#64748B" strokeWidth="1" />
    </g>
  );
}

export default function TriageView({
  cards,
  index,
  action,
  trashedCards,
  dateFormat,
  hasAccount,
  onConnectAccount,
  onAction,
  onReset,
  onOpenTrashModal,
  tagChoices = [],
  onReclassifyTag,
}: {
  cards: TriageCard[];
  index: number;
  action: "archive" | "keep" | "trash" | null;
  trashedCards: TriageCard[];
  dateFormat: AuraDateFormat;
  hasAccount: boolean;
  onConnectAccount: () => void;
  onAction: (action: "archive" | "keep" | "trash") => void;
  onReset: () => void;
  onOpenTrashModal: () => void;
  tagChoices?: UserTagItem[];
  onReclassifyTag?: (emailId: number, tagName: string) => void;
}) {
  const { t } = useI18n();
  const card = cards[index];
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const [fallingBall, setFallingBall] = useState<{
    phase: "crumple" | "drop";
    variant: number;
  } | null>(null);
  const [inFlightCardId, setInFlightCardId] = useState<number | null>(null);
  const [binImpact, setBinImpact] = useState(false);
  const animTimersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      animTimersRef.current.forEach((id) => window.clearTimeout(id));
      animTimersRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (action === "trash") {
      animTimersRef.current.forEach((id) => window.clearTimeout(id));
      animTimersRef.current = [];

      const newestCard = trashedCards[trashedCards.length - 1];
      if (newestCard) {
        setInFlightCardId(newestCard.id);
      }

      setFallingBall({
        phase: "crumple",
        variant: Math.max(0, trashedCards.length - 1),
      });

      const tDrop = window.setTimeout(() => {
        setFallingBall((prev) => (prev ? { ...prev, phase: "drop" } : null));
      }, 35);

      const tLand = window.setTimeout(() => {
        setFallingBall(null);
        setInFlightCardId(null);
        setBinImpact(true);
      }, 250);

      const tRelax = window.setTimeout(() => {
        setBinImpact(false);
      }, 460);

      animTimersRef.current = [tDrop, tLand, tRelax];
    }
  }, [action, trashedCards]);

  const crumpledPile =
    inFlightCardId !== null
      ? trashedCards.filter((c) => c.id !== inFlightCardId)
      : trashedCards;

  useEffect(() => {
    if (!card || action) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) {
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        onAction("archive");
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        onAction("keep");
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        onAction("trash");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [card, action, onAction]);

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (action) return;
    if ((e.target as HTMLElement).closest("button")) return;
    dragStartRef.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!dragStartRef.current || action) return;
    setDragOffset({
      x: e.clientX - dragStartRef.current.x,
      y: Math.max(-30, e.clientY - dragStartRef.current.y),
    });
  };

  const handlePointerUp = () => {
    if (!dragStartRef.current) return;
    const { x, y } = dragOffset;
    dragStartRef.current = null;
    setDragOffset({ x: 0, y: 0 });
    if (y > 75 && Math.abs(y) > Math.abs(x)) {
      onAction("trash");
    } else if (x < -85) {
      onAction("archive");
    } else if (x > 85) {
      onAction("keep");
    }
  };

  const dragStyle =
    !action && (dragOffset.x !== 0 || dragOffset.y !== 0)
      ? {
          transform: `translate(${dragOffset.x}px, ${dragOffset.y}px) rotate(${dragOffset.x * 0.05}deg)`,
          transition: "none",
        }
      : undefined;

  return (
    <div className="triage-view">
      <div className="triage-header">
        <span>
          <Icon name="sparkles" size={18} />
        </span>
        <div>
          <h1>{t("views.triage.title")}</h1>
          <p>{t("views.triage.prepared", { count: cards.length })}</p>
        </div>
        <b>
          {cards.length > 0 ? Math.min(index + 1, cards.length) : 0} / {cards.length}
        </b>
      </div>
      <div className="triage-stage">
        {card ? (
          <>
            <div className="triage-card-stack">
              <div className="card-shadow second" />
              <div className="card-shadow first" />
              <article
                className={`triage-card ${action ? `swipe-${action}` : ""}`}
                style={dragStyle}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
              >
                <div className="triage-sender">
                  <Avatar initials={card.initials} color={card.color} brand={card.brand} />
                  <div>
                    <strong>{card.sender}</strong>
                    <span>{card.meta}</span>
                  </div>
                  <button>
                    <Icon name="more" size={18} />
                  </button>
                </div>
                <div className="triage-copy">
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span className="ai-chip">
                      <Icon name="sparkles" size={13} />
                      Aura · {card.tag}
                    </span>
                    {card.deadline && (
                      <span className="deadline-tag">
                        <Icon name="calendar" size={10} />
                        {formatAuraDate(card.deadline, dateFormat)}
                      </span>
                    )}
                  </div>
                  <h2>{card.subject}</h2>
                  <p>{card.text}</p>
                </div>
                <div className="triage-reason">
                  <div className="triage-reason-meta">
                    <span>{t("views.triage.decisionSource")}</span>
                    <b>
                      {card.reason.startsWith("Règle locale") || card.reason.startsWith("Local rule")
                        ? t("views.triage.localRule")
                        : "auradecision-v3"}
                    </b>
                  </div>
                  {tagChoices.length > 0 && onReclassifyTag && (
                    <div className="triage-reclassify-row">
                      <span>{t("views.triage.fixTag")}</span>
                      <TagPickerDropdown
                        tags={tagChoices}
                        value={
                          tagChoices.find(
                            (tagItem) => normalizeTagKey(tagItem.name) === normalizeTagKey(card.tag),
                          )?.name ?? ""
                        }
                        placeholder={t("views.triage.chooseTag")}
                        ariaLabel={t("views.triage.fixTagAria")}
                        allowClear
                        align="right"
                        onChange={(tagName) => onReclassifyTag(card.id, tagName)}
                      />
                    </div>
                  )}
                  <div>
                    <span>{t("views.triage.whySuggestion")}</span>
                    <p>{card.reason}</p>
                  </div>
                </div>
              </article>
            </div>
            <div className="swipe-actions">
              <button className="archive-action" onClick={() => onAction("archive")}>
                <Icon name="archive" size={21} />
                <span>
                  {t("views.triage.archive")}<kbd>←</kbd>
                </span>
              </button>
              <button className="keep-action" onClick={() => onAction("keep")}>
                <Icon name="inbox" size={21} />
                <span>
                  {t("views.triage.keep")}<kbd>→</kbd>
                </span>
              </button>
            </div>
            <div className="swipe-trash-row">
              <button className="trash-action" onClick={() => onAction("trash")}>
                <Icon name="trash" size={18} />
                <span>
                  {t("views.triage.trash")}<kbd>↓</kbd>
                </span>
              </button>
            </div>
            <p className="swipe-help">{t("views.triage.swipeHelp")}</p>
          </>
        ) : !hasAccount ? (
          <div className="triage-done">
            <span>
              <Icon name="mail" size={28} />
            </span>
            <h2>{t("views.triage.noAccountTitle")}</h2>
            <p>{t("views.triage.noAccountDesc")}</p>
            <button onClick={onConnectAccount}>{t("views.triage.connectMailbox")}</button>
          </div>
        ) : (
          <div className="triage-done">
            <span>
              <Icon name="check" size={28} />
            </span>
            <h2>{t("views.triage.doneTitle")}</h2>
            <p>{t("views.triage.doneDesc")}</p>
            <button onClick={onReset}>{t("views.triage.restart")}</button>
          </div>
        )}

        <div className="triage-bin-dock">
          {fallingBall && (
            <div
              className={`falling-paper-ball ${fallingBall.phase === "drop" ? "drop" : ""}`}
            >
              <svg width="48" height="48" viewBox="-26 -26 52 52" aria-hidden="true">
                <CrumpledPaperGraphic variant={fallingBall.variant} />
              </svg>
            </div>
          )}
          <button
            type="button"
            className={`triage-bin-3d ${binImpact ? "bin-impact" : ""}`}
            onClick={onOpenTrashModal}
            title={t("views.triage.binTitle")}
            aria-label={t("views.triage.binAria")}
          >
            <svg viewBox="0 0 380 330" className="bin-3d-svg" aria-hidden="true">
              <defs>
                <linearGradient id="binInteriorGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#94A3B8" stopOpacity="0.45" />
                  <stop offset="45%" stopColor="#64748B" stopOpacity="0.62" />
                  <stop offset="100%" stopColor="#334155" stopOpacity="0.82" />
                </linearGradient>
                <linearGradient id="binFrontWallGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#CBD5E1" stopOpacity="0.62" />
                  <stop offset="18%" stopColor="#FFFFFF" stopOpacity="0.34" />
                  <stop offset="45%" stopColor="#F1F5F9" stopOpacity="0.16" />
                  <stop offset="78%" stopColor="#E2E8F0" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="#94A3B8" stopOpacity="0.58" />
                </linearGradient>
                <linearGradient id="binSpecularHighlight" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
                  <stop offset="50%" stopColor="#FFFFFF" stopOpacity="0.55" />
                  <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
                </linearGradient>
                <linearGradient id="rimMetallicGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#64748B" />
                  <stop offset="25%" stopColor="#CBD5E1" />
                  <stop offset="55%" stopColor="#F8FAFC" />
                  <stop offset="85%" stopColor="#94A3B8" />
                  <stop offset="100%" stopColor="#475569" />
                </linearGradient>
                <pattern id="wireMeshPattern" width="8" height="8" patternUnits="userSpaceOnUse">
                  <path d="M 0 4 L 4 0 L 8 4 L 4 8 Z" fill="none" stroke="#64748B" strokeWidth="0.55" strokeOpacity="0.24" />
                </pattern>
                <radialGradient id="floorShadowGrad" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#0F172A" stopOpacity="0.28" />
                  <stop offset="65%" stopColor="#0F172A" stopOpacity="0.1" />
                  <stop offset="100%" stopColor="#0F172A" stopOpacity="0" />
                </radialGradient>
                <clipPath id="binInnerClip">
                  <path d="M 76 102 L 304 102 L 284 265 A 94 28 0 0 1 96 265 Z" />
                </clipPath>
              </defs>

              {/* 1. Ombre portée réaliste sous la corbeille */}
              <ellipse cx="190" cy="296" rx="128" ry="24" fill="url(#floorShadowGrad)" />

              {/* 2. Corps arrière et fond intérieur du cylindre */}
              <path d="M 74 102 L 96 265 A 94 28 0 0 0 284 265 L 306 102 Z" fill="url(#binInteriorGrad)" />
              <ellipse cx="190" cy="265" rx="94" ry="28" fill="#334155" fillOpacity="0.35" />
              <path d="M 74 102 A 116 32 0 0 1 306 102" fill="none" stroke="url(#rimMetallicGrad)" strokeWidth="7" strokeLinecap="round" />

              {/* 3. Couche intermédiaire : boules de papier froissé */}
              <g clipPath="url(#binInnerClip)">
                {crumpledPile.slice(0, PILE_SLOTS.length).map((c, idx) => {
                  const slot = PILE_SLOTS[idx];
                  const isBottom = idx < 6;
                  return (
                    <g
                      key={c.id}
                      transform={`translate(${slot.x}, ${slot.y}) rotate(${slot.r}) scale(${slot.s})`}
                    >
                      {isBottom && <circle cx="0" cy="4" r="20" fill="#0F172A" opacity="0.22" />}
                      <CrumpledPaperGraphic
                        variant={idx}
                        tint={isBottom ? "#E2E8F0" : "#F8FAFC"}
                        shadow={isBottom ? "#94A3B8" : "#CBD5E1"}
                      />
                    </g>
                  );
                })}
              </g>

              {/* 4. Couche avant translucide + maille + reflet + contours + arc avant du rebord */}
              <path d="M 74 102 L 96 265 A 94 28 0 0 0 284 265 L 306 102 Z" fill="url(#binFrontWallGrad)" />
              <path d="M 74 102 L 96 265 A 94 28 0 0 0 284 265 L 306 102 Z" fill="url(#wireMeshPattern)" />
              <path d="M 88 106 L 108 262 L 138 268 L 120 108 Z" fill="url(#binSpecularHighlight)" />
              <path d="M 74 102 L 96 265 A 94 28 0 0 0 284 265 L 306 102" fill="none" stroke="#475569" strokeWidth="2.2" strokeLinejoin="round" />
              <path d="M 74 102 A 116 32 0 0 0 306 102" fill="none" stroke="url(#rimMetallicGrad)" strokeWidth="7.5" strokeLinecap="round" />
            </svg>
            <span className="bin-floating-pill">
              {trashedCards.length === 0
                ? t("views.triage.binEmpty")
                : trashedCards.length === 1
                  ? t("views.triage.binOne")
                  : t("views.triage.binMany", { count: trashedCards.length })}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

