export type InputToggleMode = 'hold' | 'toggle';
export type GraphicsQuality = 'high' | 'low' | 'potato';
export type FpsCapOption = 0 | 60 | 30;
export type CrosshairStyleId = 'classic' | 'dot' | 'cross' | 'circle' | 'tshape';

export interface GameSettings {
  sensitivity: number;
  volume: number;
  baseFov: number;
  adsMode: InputToggleMode;
  crouchMode: InputToggleMode;
  crosshairStyle: CrosshairStyleId;
  crosshairColor: string;
  crosshairSize: number;
  graphicsQuality: GraphicsQuality;
  resolutionScale: number;
  fpsCap: FpsCapOption;
}

export const DEFAULT_SETTINGS: GameSettings = {
  sensitivity: 1.0,
  volume: 0.72,
  baseFov: 78,
  adsMode: 'hold',
  crouchMode: 'hold',
  crosshairStyle: 'classic',
  crosshairColor: '#ffffff',
  crosshairSize: 1.0,
  graphicsQuality: 'high',
  resolutionScale: 1.0,
  fpsCap: 0
};

export const CROSSHAIR_STYLES: ReadonlyArray<{ id: CrosshairStyleId; label: string }> = [
  { id: 'classic', label: 'คลาสสิก' },
  { id: 'dot', label: 'จุด' },
  { id: 'cross', label: 'กากบาท' },
  { id: 'circle', label: 'วงกลม' },
  { id: 'tshape', label: 'ตัว T' }
];

export const CROSSHAIR_PRESETS = [
  '#ffffff',
  '#22c55e',
  '#06b6d4',
  '#fde047',
  '#ef4444',
  '#f472b6'
] as const;

const STORAGE_KEY = 'ironyard_settings';
let autoDetectedTier: GraphicsQuality | null = null;

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

function probeGpuRendererString(): string {
  try {
    const c = document.createElement('canvas');
    const gl =
      (c.getContext('webgl2', { powerPreference: 'high-performance' }) as WebGLRenderingContext | null) ||
      (c.getContext('webgl') as WebGLRenderingContext | null);
    if (!gl) return 'software';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : String(gl.getParameter(gl.RENDERER) || '');
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return renderer;
  } catch {
    return '';
  }
}

/**
 * Automatically selects a safe graphics tier on first launch for low-end / iGPU / software WebGL PCs
 * so players on weak machines get playable FPS immediately without freezing.
 */
export function detectRecommendedQuality(): { quality: GraphicsQuality; resolutionScale: number } {
  const cores = typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : 4;
  const memGb =
    typeof (navigator as unknown as { deviceMemory?: number }).deviceMemory === 'number'
      ? (navigator as unknown as { deviceMemory?: number }).deviceMemory!
      : 8;
  const gpu = probeGpuRendererString().toLowerCase();

  const isSoftwareOrAncient =
    /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic|gma|intel\(r\) hd graphics [234]|hd graphics 400|hd graphics 500|hd graphics 505|mali-4|adreno \(tm\) [34]/i.test(
      gpu
    );
  const isWeakIntegrated =
    /intel\(r\) (hd|uhd)|intel iris|mesa|radeon\(tm\) r[2345]|radeon vega [36]|geforce gt [2-7]|mx1[135]0|adreno \(tm\) 5/i.test(
      gpu
    );

  if (isSoftwareOrAncient || cores <= 2 || memGb <= 2) {
    autoDetectedTier = 'potato';
    return { quality: 'potato', resolutionScale: 0.65 };
  }
  if (isWeakIntegrated || cores <= 4 || memGb <= 4) {
    autoDetectedTier = 'low';
    return { quality: 'low', resolutionScale: 0.85 };
  }
  autoDetectedTier = null;
  return { quality: 'high', resolutionScale: 1.0 };
}

export function getAutoDetectedTier(): GraphicsQuality | null {
  return autoDetectedTier;
}

export function loadSettings(): GameSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const rec = detectRecommendedQuality();
      return {
        ...DEFAULT_SETTINGS,
        graphicsQuality: rec.quality,
        resolutionScale: rec.resolutionScale
      };
    }
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    const quality: GraphicsQuality =
      parsed.graphicsQuality === 'potato'
        ? 'potato'
        : parsed.graphicsQuality === 'low'
          ? 'low'
          : 'high';
    const defaultScale = quality === 'potato' ? 0.65 : 1.0;
    const fpsCap: FpsCapOption = parsed.fpsCap === 30 ? 30 : parsed.fpsCap === 60 ? 60 : 0;
    return {
      sensitivity: clampNum(parsed.sensitivity, 0.2, 3.0, DEFAULT_SETTINGS.sensitivity),
      volume: clampNum(parsed.volume, 0, 1, DEFAULT_SETTINGS.volume),
      baseFov: Math.round(clampNum(parsed.baseFov, 70, 105, DEFAULT_SETTINGS.baseFov)),
      adsMode: parsed.adsMode === 'toggle' ? 'toggle' : 'hold',
      crouchMode: parsed.crouchMode === 'toggle' ? 'toggle' : 'hold',
      crosshairStyle:
        parsed.crosshairStyle === 'dot' ||
        parsed.crosshairStyle === 'cross' ||
        parsed.crosshairStyle === 'circle' ||
        parsed.crosshairStyle === 'tshape'
          ? parsed.crosshairStyle
          : DEFAULT_SETTINGS.crosshairStyle,
      crosshairColor:
        typeof parsed.crosshairColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.crosshairColor)
          ? parsed.crosshairColor
          : DEFAULT_SETTINGS.crosshairColor,
      crosshairSize: clampNum(parsed.crosshairSize, 0.6, 1.6, DEFAULT_SETTINGS.crosshairSize),
      graphicsQuality: quality,
      resolutionScale: Math.round(clampNum(parsed.resolutionScale, 0.5, 1.0, defaultScale) * 20) / 20,
      fpsCap
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: GameSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / private mode failures
  }
}
