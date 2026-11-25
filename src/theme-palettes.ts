import designTokensV2 from './design_tokens_v2.json';

export const DESIGN_TOKENS_V2 = designTokensV2;

export type ThemeMode = 'light' | 'dark';
export type ThemeColor = 'accent' | 'background' | 'surface' | 'raised' | 'text' | 'muted' | 'border';
export type ThemePalette = Record<ThemeColor, string>;
export type ThemePalettes = Record<ThemeMode, ThemePalette>;

export const defaultThemePalettes: ThemePalettes = {
  light: {
    accent: '#635bff',
    background: '#fafafb',
    surface: '#f3f4f6',
    raised: '#ffffff',
    text: '#111827',
    muted: '#6b7280',
    border: '#e5e7eb',
  },
  dark: {
    accent: '#7c3aed',
    background: '#111827',
    surface: '#1f2937',
    raised: '#374151',
    text: '#f9fafb',
    muted: '#9ca3af',
    border: '#374151',
  },
};

export const themeColorFields: { id: ThemeColor; label: string; description: string }[] = [
  { id: 'accent', label: 'Couleur d’accent', description: 'Actions, sélection et éléments actifs' },
  { id: 'background', label: 'Fond de l’application', description: 'Arrière-plan général' },
  { id: 'surface', label: 'Panneaux', description: 'Barre latérale et zones principales' },
  { id: 'raised', label: 'Cartes et champs', description: 'Messages, cartes et champs de saisie' },
  { id: 'text', label: 'Texte principal', description: 'Titres et contenu' },
  { id: 'muted', label: 'Texte secondaire', description: 'Descriptions et informations discrètes' },
  { id: 'border', label: 'Contours', description: 'Séparateurs et bordures' },
];

export const isHexColor = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

export function readThemePalettes(): ThemePalettes {
  try {
    const v2Stored: unknown = JSON.parse(localStorage.getItem('auramail-theme-palettes-v2') ?? 'null');
    if (v2Stored && typeof v2Stored === 'object') {
      const palettes = {} as ThemePalettes;
      for (const mode of ['light', 'dark'] as const) {
        const customPalette = (v2Stored as Partial<ThemePalettes>)[mode];
        palettes[mode] = { ...defaultThemePalettes[mode] };
        for (const color of Object.keys(defaultThemePalettes[mode]) as ThemeColor[]) {
          const value = customPalette?.[color];
          if (isHexColor(value)) palettes[mode][color] = value;
        }
      }
      return palettes;
    }

    // Migration from v1 or unversioned palettes
    const stored: unknown = JSON.parse(localStorage.getItem('auramail-theme-palettes') ?? 'null');
    const legacyAccent = localStorage.getItem('auramail-theme-accent');
    const isV1Default = stored && typeof stored === 'object' && (stored as Record<string, unknown>).light && ((stored as Record<string, { accent?: string }>).light.accent === '#7867df' || (stored as Record<string, { background?: string }>).light.background === '#f8f9fc');

    if (!stored || isV1Default) {
      // Save V2 default immediately
      try {
        localStorage.setItem('auramail-theme-palettes-v2', JSON.stringify(defaultThemePalettes));
      } catch {}
      return { light: { ...defaultThemePalettes.light }, dark: { ...defaultThemePalettes.dark } };
    }

    const legacyColors: Record<string, string> = { violet: '#635bff', blue: '#4c79e6', green: '#299b78', rose: '#db6685', amber: '#c88924', graphite: '#667085' };
    const palettes = {} as ThemePalettes;
    for (const mode of ['light', 'dark'] as const) {
      const oldPalette = typeof stored === 'object' && stored !== null ? (stored as Partial<ThemePalettes>)[mode] : undefined;
      palettes[mode] = { ...defaultThemePalettes[mode] };
      for (const color of Object.keys(defaultThemePalettes[mode]) as ThemeColor[]) {
        const value = oldPalette?.[color];
        if (isHexColor(value)) palettes[mode][color] = value;
      }
    }
    if (isHexColor(legacyColors[legacyAccent ?? '']) && !stored) {
      palettes.light.accent = legacyColors[legacyAccent ?? ''];
      palettes.dark.accent = legacyColors[legacyAccent ?? ''];
    }
    return palettes;
  } catch { return { light: { ...defaultThemePalettes.light }, dark: { ...defaultThemePalettes.dark } }; }
}

export function hexToHsl(hex: string) {
  const value = Number.parseInt(hex.slice(1), 16);
  const r = ((value >> 16) & 255) / 255; const g = ((value >> 8) & 255) / 255; const b = (value & 255) / 255;
  const max = Math.max(r, g, b); const min = Math.min(r, g, b); const delta = max - min;
  let h = 0; let s = 0; const l = (max + min) / 2;
  if (delta) {
    s = delta / (1 - Math.abs(2 * l - 1));
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h *= 60; if (h < 0) h += 360;
  }
  return { h, s: s * 100, l: l * 100 };
}

export function hslToHex(h: number, s: number, l: number) {
  const hue = ((h % 360) + 360) % 360; const saturation = Math.max(0, Math.min(100, s)) / 100; const lightness = Math.max(0, Math.min(100, l)) / 100;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation; const x = chroma * (1 - Math.abs((hue / 60) % 2 - 1)); const m = lightness - chroma / 2;
  const [r, g, b] = hue < 60 ? [chroma, x, 0] : hue < 120 ? [x, chroma, 0] : hue < 180 ? [0, chroma, x] : hue < 240 ? [0, x, chroma] : hue < 300 ? [x, 0, chroma] : [chroma, 0, x];
  return `#${[r, g, b].map(channel => Math.round((channel + m) * 255).toString(16).padStart(2, '0')).join('')}`;
}