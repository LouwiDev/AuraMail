import React, { useEffect, useRef, useState } from 'react';
import { Icon } from './coolicons';
import {
  type ThemeMode,
  type ThemeColor,
  type ThemePalette,
  themeColorFields,
  isHexColor,
  hexToHsl,
  hslToHex,
} from './theme-palettes';

export function ThemePicker({
  mode,
  palette,
  onModeChange,
  onColorChange,
  onReset,
}: {
  mode: ThemeMode;
  palette: ThemePalette;
  onModeChange: (mode: ThemeMode) => void;
  onColorChange: (color: ThemeColor, value: string) => void;
  onReset: () => void;
}) {
  const [selectedColor, setSelectedColor] = useState<ThemeColor>('accent');
  const [previewScale, setPreviewScale] = useState(1);
  const [draftColors, setDraftColors] = useState<ThemePalette>({ ...palette });
  const previewCanvasRef = useRef<HTMLDivElement>(null);
  const draggingCanvasRef = useRef(false);

  useEffect(() => setDraftColors({ ...palette }), [palette]);

  const selectedField = themeColorFields.find(field => field.id === selectedColor)!;
  const selectedHsl = hexToHsl(palette[selectedColor]);

  const updateDraft = (color: ThemeColor, value: string) => {
    setDraftColors(current => ({ ...current, [color]: value }));
    if (isHexColor(value)) onColorChange(color, value.toLowerCase());
  };

  const updateTone = (tone: 'saturation' | 'lightness', value: number) => {
    onColorChange(
      selectedColor,
      hslToHex(selectedHsl.h, tone === 'saturation' ? value : selectedHsl.s, tone === 'lightness' ? value : selectedHsl.l)
    );
  };

  const selectRelativeColor = (direction: number) => {
    const current = themeColorFields.findIndex(field => field.id === selectedColor);
    setSelectedColor(themeColorFields[(current + direction + themeColorFields.length) % themeColorFields.length].id);
  };

  const updateFromCanvasPosition = (clientX: number, clientY: number) => {
    const bounds = previewCanvasRef.current?.getBoundingClientRect();
    if (!bounds) return;
    const x = Math.max(0, Math.min(1, (clientX - bounds.left - 14) / Math.max(1, bounds.width - 28)));
    const y = Math.max(0, Math.min(1, (clientY - bounds.top - 14) / Math.max(1, bounds.height - 28)));
    onColorChange(selectedColor, hslToHex(x * 360, (1 - y) * 100, selectedHsl.l));
  };

  const handleCanvasPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('button, input, label')) return;
    draggingCanvasRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    updateFromCanvasPosition(event.clientX, event.clientY);
  };

  const handleCanvasPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (draggingCanvasRef.current) updateFromCanvasPosition(event.clientX, event.clientY);
  };

  const handleCanvasPointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingCanvasRef.current) return;
    draggingCanvasRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const hue = selectedHsl.h;
  const saturation = selectedHsl.s;

  return (
    <div className="theme-editor">
      <div
        ref={previewCanvasRef}
        className="theme-preview-zone"
        style={
          {
            '--preview-background': palette.background,
            '--preview-dot': palette.border,
            '--preview-active': palette[selectedColor],
            '--preview-scale': previewScale,
            '--bubble-x': `${2 + (hue / 360) * 96}%`,
            '--bubble-y': `${2 + ((100 - saturation) / 100) * 96}%`,
          } as React.CSSProperties
        }
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerEnd}
        onPointerCancel={handleCanvasPointerEnd}
      >
        <div className="theme-mode-switch" role="group" aria-label="Ambiance du thème">
          <button type="button" aria-label="Réinitialiser la palette" title="Réinitialiser la palette" onClick={() => { setSelectedColor('accent'); onReset(); }}>
            <Icon name="sparkles" size={17} />
          </button>
          <button type="button" aria-pressed={mode === 'light'} aria-label="Thème clair" title="Thème clair" className={mode === 'light' ? 'active' : ''} onClick={() => onModeChange('light')}>
            <Icon name="sun" size={18} />
          </button>
          <button type="button" aria-pressed={mode === 'dark'} aria-label="Thème sombre" title="Thème sombre" className={mode === 'dark' ? 'active' : ''} onClick={() => onModeChange('dark')}>
            <Icon name="moon" size={18} />
          </button>
        </div>
        <button
          type="button"
          className="palette-color-bubble"
          style={{ '--bubble-color': palette[selectedColor] } as React.CSSProperties}
          role="slider"
          aria-label={`Teinte et saturation — ${selectedField.label}`}
          aria-valuetext={`Teinte ${Math.round(selectedHsl.h)} degrés, saturation ${Math.round(selectedHsl.s)} %, luminosité ${Math.round(selectedHsl.l)} %`}
          aria-valuemin={0}
          aria-valuemax={360}
          aria-valuenow={Math.round(selectedHsl.h)}
          title="Glissez le curseur · flèches gauche/droite : teinte · haut/bas : saturation"
          onPointerDown={event => {
            event.stopPropagation();
            event.currentTarget.setPointerCapture(event.pointerId);
            updateFromCanvasPosition(event.clientX, event.clientY);
          }}
          onPointerMove={event => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) updateFromCanvasPosition(event.clientX, event.clientY);
          }}
          onPointerUp={event => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onPointerCancel={event => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onKeyDown={event => {
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
              event.preventDefault();
              onColorChange(selectedColor, hslToHex((selectedHsl.h + (event.key === 'ArrowRight' ? 4 : 356)) % 360, selectedHsl.s, selectedHsl.l));
            }
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
              event.preventDefault();
              onColorChange(selectedColor, hslToHex(selectedHsl.h, Math.max(0, Math.min(100, selectedHsl.s + (event.key === 'ArrowUp' ? 3 : -3))), selectedHsl.l));
            }
            if (event.key === 'Home') {
              event.preventDefault();
              onColorChange(selectedColor, hslToHex(0, selectedHsl.s, selectedHsl.l));
            }
            if (event.key === 'End') {
              event.preventDefault();
              onColorChange(selectedColor, hslToHex(359, selectedHsl.s, selectedHsl.l));
            }
          }}
        />
        <div className="theme-preview-zoom" role="group" aria-label="Taille de l’aperçu">
          <button type="button" aria-label="Réduire l’aperçu" onClick={() => setPreviewScale(value => Math.max(0.75, Math.round((value - 0.15) * 100) / 100))}>−</button>
          <span>{Math.round(previewScale * 100)}%</span>
          <button type="button" aria-label="Agrandir l’aperçu" onClick={() => setPreviewScale(value => Math.min(1.6, Math.round((value + 0.15) * 100) / 100))}>＋</button>
        </div>
      </div>
      <div className="palette-swatch-row" role="group" aria-label="Couleurs de la palette">
        <button type="button" className="palette-swatch-arrow" aria-label="Couleur précédente" onClick={() => selectRelativeColor(-1)}>‹</button>
        {themeColorFields.map(field => (
          <button
            type="button"
            key={field.id}
            className={`palette-swatch ${selectedColor === field.id ? 'active' : ''}`}
            style={{ '--swatch-color': palette[field.id] } as React.CSSProperties}
            aria-label={field.label}
            title={`${field.label} · ${palette[field.id].toUpperCase()}`}
            aria-pressed={selectedColor === field.id}
            onClick={() => setSelectedColor(field.id)}
          >
            <span />
          </button>
        ))}
        <button type="button" className="palette-swatch-arrow" aria-label="Couleur suivante" onClick={() => selectRelativeColor(1)}>›</button>
      </div>
      <div className="palette-adjustments">
        <label className="palette-saturation-control">
          <span>Saturation <b>{selectedField.label}</b></span>
          <span className="palette-wave-track" style={{ '--wave-thumb': palette[selectedColor] } as React.CSSProperties}>
            <svg viewBox="0 0 240 44" preserveAspectRatio="none" aria-hidden="true">
              <path d="M3 22 C10 2 17 2 24 22 S38 42 45 22 S59 2 66 22 S80 42 87 22 S101 2 108 22 S122 42 129 22 S143 2 150 22 S164 42 171 22 S185 2 192 22 S206 42 213 22 S227 2 237 22" />
            </svg>
            <input type="range" min="0" max="100" aria-label={`Saturation de ${selectedField.label}`} aria-valuetext={`${Math.round(selectedHsl.s)} %`} value={Math.round(selectedHsl.s)} onChange={event => updateTone('saturation', Number(event.target.value))} />
          </span>
        </label>
        <label className="palette-brightness-control">
          <span>Luminosité</span>
          <span className="palette-brightness-dial" style={{ '--dial-color': palette[selectedColor] } as React.CSSProperties}>
            <i />
            <input type="range" min="8" max="92" aria-label={`Luminosité de ${selectedField.label}`} aria-valuetext={`${Math.round(selectedHsl.l)} %`} value={Math.round(selectedHsl.l)} onChange={event => updateTone('lightness', Number(event.target.value))} />
          </span>
        </label>
      </div>
      <details className="palette-advanced">
        <summary>Réglages hexadécimaux avancés <span>Palette {mode === 'dark' ? 'sombre' : 'claire'}</span></summary>
        <div className="palette-fields">
          {themeColorFields.map(field => (
            <label className="palette-color-row" key={field.id}>
              <span className="palette-color-copy">
                <b>{field.label}</b>
                <small>{field.description}</small>
              </span>
              <span className="palette-color-inputs">
                <input type="color" aria-label={`${field.label} — sélecteur de couleur`} value={isHexColor(draftColors[field.id]) ? draftColors[field.id] : palette[field.id]} onChange={event => updateDraft(field.id, event.target.value)} />
                <input type="text" aria-label={`${field.label} — code hexadécimal`} value={draftColors[field.id]} maxLength={7} spellCheck={false} onChange={event => setDraftColors(current => ({ ...current, [field.id]: event.target.value }))} onBlur={() => { if (isHexColor(draftColors[field.id])) onColorChange(field.id, draftColors[field.id].toLowerCase()); else setDraftColors(current => ({ ...current, [field.id]: palette[field.id] })); }} />
              </span>
            </label>
          ))}
        </div>
        <button type="button" className="palette-reset-button" onClick={onReset}>
          Réinitialiser la palette {mode === 'dark' ? 'sombre' : 'claire'}
        </button>
      </details>
    </div>
  );
}