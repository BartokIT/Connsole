import { currentAppTheme } from '../lib/appTheme';
import { IS_MACOS } from '../lib/platform';
import type { ITheme } from '@xterm/xterm';
import {
  AppSettings,
  CustomTerminalTheme,
  TerminalColorSchemeId,
  TerminalLineTone,
} from '../types';

export interface TerminalThemeSpec {
  id: TerminalColorSchemeId;
  name: string;
  description: string;
  isCustom?: boolean;
  /** Sfondo chiaro: intestazione e contrasto del terminale si adeguano */
  isLight?: boolean;
  swatchClasses: [string, string, string];
  swatchHex?: [string, string, string];
  bgClass: string;
  headerBgClass: string;
  promptClass: string;
  toneClasses: Record<TerminalLineTone, string>;
  xtermTheme: ITheme;
}

export interface TerminalFontOption {
  id: string;
  label: string;
  cssFamily: string;
}

export const TERMINAL_FONT_PRESETS: TerminalFontOption[] = [
  ...(IS_MACOS
    ? [
        {
          id: 'sf-mono',
          label: 'SF Mono (macOS)',
          cssFamily: '"SF Mono", Menlo, Monaco, monospace',
        },
        {
          id: 'menlo',
          label: 'Menlo',
          cssFamily: 'Menlo, Monaco, "Courier New", monospace',
        },
      ]
    : []),
  {
    id: 'jetbrains',
    label: 'JetBrains Mono',
    cssFamily: IS_MACOS
      ? '"JetBrains Mono", "SF Mono", Menlo, monospace'
      : '"JetBrains Mono", "Cascadia Mono", Consolas, monospace',
  },
  ...(!IS_MACOS
    ? [
        {
          id: 'cascadia',
          label: 'Cascadia Mono (Windows 11)',
          cssFamily: '"Cascadia Mono", "Cascadia Code", Consolas, monospace',
        },
        {
          id: 'consolas',
          label: 'Consolas',
          cssFamily: 'Consolas, "Courier New", monospace',
        },
      ]
    : []),
  {
    id: 'firacode',
    label: 'Fira Code',
    cssFamily: IS_MACOS
      ? '"Fira Code", "SF Mono", Menlo, monospace'
      : '"Fira Code", "Cascadia Mono", Consolas, monospace',
  },
  {
    id: 'hack',
    label: 'Hack',
    cssFamily: IS_MACOS ? 'Hack, Menlo, monospace' : 'Hack, Consolas, monospace',
  },
  {
    id: 'ubuntu',
    label: 'Ubuntu Mono',
    cssFamily: IS_MACOS ? '"Ubuntu Mono", Menlo, monospace' : '"Ubuntu Mono", Consolas, monospace',
  },
  ...(!IS_MACOS
    ? [
        {
          id: 'lucida',
          label: 'Lucida Console',
          cssFamily: '"Lucida Console", Consolas, monospace',
        },
      ]
    : []),
  {
    id: 'courier',
    label: 'Courier New',
    cssFamily: '"Courier New", Courier, monospace',
  },
];

export const DEFAULT_APP_SETTINGS: AppSettings = {
  appTheme: 'auto',
  citrixMode: IS_MACOS ? 'off' : 'auto',
  proxyMode: IS_MACOS ? 'none' : 'system',
  manualHttpProxy: '',
  manualHttpsProxy: '',
  manualNoProxy: 'localhost,127.0.0.1',
  proxyAuth: IS_MACOS ? 'none' : 'windows',
  proxyUsername: '',
  terminalFontFamily: TERMINAL_FONT_PRESETS[0].cssFamily,
  terminalFontSize: 13,
  terminalLineHeight: 1.35,
};

const WINDOWS_DARK_THEME: TerminalThemeSpec = {
  id: 'windows-dark',
  name: 'Scuro',
  description: 'Sempre scuro, nei colori di Windows Terminal',
  swatchClasses: ['bg-[#0A0D12]', 'bg-[#4CC2FF]', 'bg-[#4ADE80]'],
  bgClass: 'bg-[#0A0D12]',
  headerBgClass: 'bg-[#151922]',
  promptClass: 'text-[#4CC2FF]',
  toneClasses: {
    default: 'text-[#D8E1EB]',
    prompt: 'text-[#E6EDF3] font-medium',
    info: 'text-[#7DD3FC]',
    success: 'text-[#4ADE80]',
    warning: 'text-[#FBBF24]',
    error: 'text-[#F87171]',
    muted: 'text-[#7D8A9E]',
    accent: 'text-[#4CC2FF]',
  },
  xtermTheme: {
    background: '#0A0D12',
    foreground: '#D8E1EB',
    cursor: '#4CC2FF',
    cursorAccent: '#0A0D12',
    selectionBackground: '#264F78',
    selectionForeground: '#FFFFFF',
    black: '#0C0F14',
    red: '#E05252',
    green: '#2ECC71',
    yellow: '#E5B567',
    blue: '#3B82F6',
    magenta: '#B48EAD',
    cyan: '#4CC2FF',
    white: '#D8E1EB',
    brightBlack: '#5C697D',
    brightRed: '#F87171',
    brightGreen: '#4ADE80',
    brightYellow: '#FBBF24',
    brightBlue: '#60A5FA',
    brightMagenta: '#C084FC',
    brightCyan: '#7DD3FC',
    brightWhite: '#FFFFFF',
  },
};

const WINDOWS_LIGHT_THEME: TerminalThemeSpec = {
  id: 'windows-light',
  name: 'Chiaro',
  description: 'Sempre chiaro, nei colori di Windows Terminal',
  isLight: true,
  swatchClasses: ['bg-[#FFFFFF]', 'bg-[#0067B8]', 'bg-[#15803D]'],
  bgClass: 'bg-terminal',
  headerBgClass: 'bg-surface',
  promptClass: 'text-accent',
  toneClasses: {
    default: 'text-fg',
    prompt: 'text-strong font-medium',
    info: 'text-info',
    success: 'text-success',
    warning: 'text-warning',
    error: 'text-danger',
    muted: 'text-subtle',
    accent: 'text-accent',
  },
  xtermTheme: {
    background: '#FFFFFF',
    foreground: '#1F2632',
    cursor: '#0067B8',
    cursorAccent: '#FFFFFF',
    selectionBackground: '#B5D7F3',
    selectionForeground: '#0B0F16',
    black: '#1F2632',
    red: '#C42B2B',
    green: '#15803D',
    yellow: '#92570A',
    blue: '#1D5FC4',
    magenta: '#8B3FA8',
    cyan: '#0E7490',
    white: '#697486',
    brightBlack: '#5A6577',
    brightRed: '#D13438',
    brightGreen: '#178A42',
    brightYellow: '#A86408',
    brightBlue: '#2B72DE',
    brightMagenta: '#A14FC0',
    brightCyan: '#0C8299',
    brightWhite: '#333D4C',
  },
};

/** Schema predefinito: chiaro o scuro come l'app (vedi resolveTerminalTheme) */
const AUTO_THEME = {
  id: 'windows-auto',
  name: "Automatico, come l'app",
  description: "Chiaro o scuro come il tema dell'app",
} as const;
const AUTO_THEME_DARK: TerminalThemeSpec = { ...WINDOWS_DARK_THEME, ...AUTO_THEME };
const AUTO_THEME_LIGHT: TerminalThemeSpec = { ...WINDOWS_LIGHT_THEME, ...AUTO_THEME };

export const TERMINAL_THEMES: Record<TerminalColorSchemeId, TerminalThemeSpec> = {
  'windows-auto': {
    ...AUTO_THEME_DARK,
    swatchClasses: ['bg-[#FFFFFF]', 'bg-[#0A0D12]', 'bg-[#4CC2FF]'],
  },
  'windows-light': WINDOWS_LIGHT_THEME,
  'windows-dark': WINDOWS_DARK_THEME,
  'prod-crimson': {
    id: 'prod-crimson',
    name: 'Produzione Alert (Crimson)',
    description: 'Sfondo scuro cremisi per riconoscere subito ambienti critici',
    swatchClasses: ['bg-[#160B0F]', 'bg-[#FB7185]', 'bg-[#FBBF24]'],
    bgClass: 'bg-[#160B0F]',
    headerBgClass: 'bg-[#221117]',
    promptClass: 'text-[#FB7185]',
    toneClasses: {
      default: 'text-[#F3E5E8]',
      prompt: 'text-[#FFF1F3] font-medium',
      info: 'text-[#F9A8D4]',
      success: 'text-[#4ADE80]',
      warning: 'text-[#FBBF24]',
      error: 'text-[#FF6B6B]',
      muted: 'text-[#A3848C]',
      accent: 'text-[#FDA4AF]',
    },
    xtermTheme: {
      background: '#160B0F',
      foreground: '#F3E5E8',
      cursor: '#FB7185',
      cursorAccent: '#160B0F',
      selectionBackground: '#5C1F30',
      selectionForeground: '#FFF1F3',
      black: '#1F1116',
      red: '#F43F5E',
      green: '#22C55E',
      yellow: '#F59E0B',
      blue: '#60A5FA',
      magenta: '#EC4899',
      cyan: '#38BDF8',
      white: '#F3E5E8',
      brightBlack: '#7C5D66',
      brightRed: '#FF6B6B',
      brightGreen: '#4ADE80',
      brightYellow: '#FBBF24',
      brightBlue: '#93C5FD',
      brightMagenta: '#F9A8D4',
      brightCyan: '#7DD3FC',
      brightWhite: '#FFF1F3',
    },
  },
  nord: {
    id: 'nord',
    name: 'Nord Arctic',
    description: 'Toni freddi artici a basso affaticamento visivo',
    swatchClasses: ['bg-[#151B24]', 'bg-[#88C0D0]', 'bg-[#A3BE8C]'],
    bgClass: 'bg-[#151B24]',
    headerBgClass: 'bg-[#1D2533]',
    promptClass: 'text-[#88C0D0]',
    toneClasses: {
      default: 'text-[#D8DEE9]',
      prompt: 'text-[#ECEFF4] font-medium',
      info: 'text-[#8FBCBB]',
      success: 'text-[#A3BE8C]',
      warning: 'text-[#EBCB8B]',
      error: 'text-[#BF616A]',
      muted: 'text-[#8190A8]',
      accent: 'text-[#88C0D0]',
    },
    xtermTheme: {
      background: '#151B24',
      foreground: '#D8DEE9',
      cursor: '#88C0D0',
      cursorAccent: '#151B24',
      selectionBackground: '#3B4252',
      selectionForeground: '#ECEFF4',
      black: '#3B4252',
      red: '#BF616A',
      green: '#A3BE8C',
      yellow: '#EBCB8B',
      blue: '#81A1C1',
      magenta: '#B48EAD',
      cyan: '#88C0D0',
      white: '#E5E9F0',
      brightBlack: '#4C566A',
      brightRed: '#D07A83',
      brightGreen: '#B5D09D',
      brightYellow: '#F2D9A2',
      brightBlue: '#8FAFD0',
      brightMagenta: '#C5A2BF',
      brightCyan: '#8FBCBB',
      brightWhite: '#ECEFF4',
    },
  },
  dracula: {
    id: 'dracula',
    name: 'Dracula',
    description: 'Contrasto elevato con accenti viola e verde menta',
    swatchClasses: ['bg-[#171825]', 'bg-[#BD93F9]', 'bg-[#50FA7B]'],
    bgClass: 'bg-[#171825]',
    headerBgClass: 'bg-[#212336]',
    promptClass: 'text-[#BD93F9]',
    toneClasses: {
      default: 'text-[#F8F8F2]',
      prompt: 'text-white font-medium',
      info: 'text-[#8BE9FD]',
      success: 'text-[#50FA7B]',
      warning: 'text-[#F1FA8C]',
      error: 'text-[#FF5555]',
      muted: 'text-[#8B93B8]',
      accent: 'text-[#BD93F9]',
    },
    xtermTheme: {
      background: '#171825',
      foreground: '#F8F8F2',
      cursor: '#BD93F9',
      cursorAccent: '#171825',
      selectionBackground: '#44475A',
      selectionForeground: '#FFFFFF',
      black: '#21222C',
      red: '#FF5555',
      green: '#50FA7B',
      yellow: '#F1FA8C',
      blue: '#BD93F9',
      magenta: '#FF79C6',
      cyan: '#8BE9FD',
      white: '#F8F8F2',
      brightBlack: '#6272A4',
      brightRed: '#FF6E6E',
      brightGreen: '#69FF94',
      brightYellow: '#FFFFA5',
      brightBlue: '#D6ACFF',
      brightMagenta: '#FF92DF',
      brightCyan: '#A4FFFF',
      brightWhite: '#FFFFFF',
    },
  },
  'solarized-dark': {
    id: 'solarized-dark',
    name: 'Solarized Dark',
    description: 'Palette bilanciata petrolio e ciano per lunghe sessioni',
    swatchClasses: ['bg-[#00222B]', 'bg-[#2AA198]', 'bg-[#B58900]'],
    bgClass: 'bg-[#00222B]',
    headerBgClass: 'bg-[#06303B]',
    promptClass: 'text-[#2AA198]',
    toneClasses: {
      default: 'text-[#C6D4D6]',
      prompt: 'text-[#E5F0F2] font-medium',
      info: 'text-[#2AA198]',
      success: 'text-[#859900]',
      warning: 'text-[#D4A418]',
      error: 'text-[#EE524F]',
      muted: 'text-[#739299]',
      accent: 'text-[#3AA8DF]',
    },
    xtermTheme: {
      background: '#00222B',
      foreground: '#C6D4D6',
      cursor: '#2AA198',
      cursorAccent: '#00222B',
      selectionBackground: '#073642',
      selectionForeground: '#EEE8D5',
      black: '#073642',
      red: '#DC322F',
      green: '#859900',
      yellow: '#B58900',
      blue: '#268BD2',
      magenta: '#D33682',
      cyan: '#2AA198',
      white: '#EEE8D5',
      brightBlack: '#586E75',
      brightRed: '#CB4B16',
      brightGreen: '#93A61A',
      brightYellow: '#D4A418',
      brightBlue: '#3AA8DF',
      brightMagenta: '#6C71C4',
      brightCyan: '#45BEB5',
      brightWhite: '#FDF6E3',
    },
  },
  monokai: {
    id: 'monokai',
    name: 'Monokai Pro',
    description: 'Sfondo grafite caldo con accenti oro e verde acido',
    swatchClasses: ['bg-[#19181E]', 'bg-[#FFD866]', 'bg-[#A9DC76]'],
    bgClass: 'bg-[#19181E]',
    headerBgClass: 'bg-[#24222B]',
    promptClass: 'text-[#FFD866]',
    toneClasses: {
      default: 'text-[#F2F0F5]',
      prompt: 'text-white font-medium',
      info: 'text-[#78DCE8]',
      success: 'text-[#A9DC76]',
      warning: 'text-[#FC9867]',
      error: 'text-[#FF6188]',
      muted: 'text-[#928D9C]',
      accent: 'text-[#FFD866]',
    },
    xtermTheme: {
      background: '#19181E',
      foreground: '#F2F0F5',
      cursor: '#FFD866',
      cursorAccent: '#19181E',
      selectionBackground: '#403E41',
      selectionForeground: '#FFFFFF',
      black: '#2D2A2E',
      red: '#FF6188',
      green: '#A9DC76',
      yellow: '#FFD866',
      blue: '#FC9867',
      magenta: '#AB9DF2',
      cyan: '#78DCE8',
      white: '#FCFCFA',
      brightBlack: '#727072',
      brightRed: '#FF7A9B',
      brightGreen: '#BBE68F',
      brightYellow: '#FFE28A',
      brightBlue: '#FFAD85',
      brightMagenta: '#C0B5F7',
      brightCyan: '#96E6F0',
      brightWhite: '#FFFFFF',
    },
  },
};

export const TERMINAL_THEME_LIST: TerminalThemeSpec[] = Object.values(TERMINAL_THEMES);

export const DEFAULT_TERMINAL_THEME_ID: TerminalColorSchemeId = 'windows-auto';

export const WINDOWS_THEME_IDS: TerminalColorSchemeId[] = [
  'windows-auto',
  'windows-light',
  'windows-dark',
];

export function buildThemeSpecFromCustom(custom: CustomTerminalTheme): TerminalThemeSpec {
  return {
    id: custom.id,
    name: custom.name,
    description: custom.description || 'Schema personalizzato',
    isCustom: true,
    swatchClasses: ['bg-[#0A0D12]', 'bg-[#4CC2FF]', 'bg-[#4ADE80]'],
    swatchHex: [custom.background, custom.cursor, custom.green],
    bgClass: 'bg-[#0A0D12]',
    headerBgClass: 'bg-[#151922]',
    promptClass: 'text-[#4CC2FF]',
    toneClasses: {
      default: 'text-[#D8E1EB]',
      prompt: 'text-white font-medium',
      info: 'text-[#7DD3FC]',
      success: 'text-[#4ADE80]',
      warning: 'text-[#FBBF24]',
      error: 'text-[#F87171]',
      muted: 'text-[#7D8A9E]',
      accent: 'text-[#4CC2FF]',
    },
    xtermTheme: {
      background: custom.background,
      foreground: custom.foreground,
      cursor: custom.cursor,
      cursorAccent: custom.background,
      selectionBackground: custom.selectionBackground,
      selectionForeground: '#FFFFFF',
      black: custom.background,
      red: custom.red,
      green: custom.green,
      yellow: custom.yellow,
      blue: custom.blue,
      magenta: custom.magenta,
      cyan: custom.cyan,
      white: custom.foreground,
      brightBlack: '#64748B',
      brightRed: custom.red,
      brightGreen: custom.green,
      brightYellow: custom.yellow,
      brightBlue: custom.blue,
      brightMagenta: custom.magenta,
      brightCyan: custom.cyan,
      brightWhite: '#FFFFFF',
    },
  };
}

export function getAllTerminalThemes(
  customThemes: CustomTerminalTheme[] = []
): TerminalThemeSpec[] {
  return [
    ...TERMINAL_THEME_LIST,
    ...customThemes.map(buildThemeSpecFromCustom),
  ];
}

export function resolveTerminalTheme(
  themeId: TerminalColorSchemeId | null | undefined,
  customThemes: CustomTerminalTheme[] = []
): TerminalThemeSpec {
  const defaultTheme = currentAppTheme() === 'light' ? AUTO_THEME_LIGHT : AUTO_THEME_DARK;
  if (themeId && themeId !== DEFAULT_TERMINAL_THEME_ID) {
    if (TERMINAL_THEMES[themeId]) {
      return TERMINAL_THEMES[themeId];
    }
    const foundCustom = customThemes.find((t) => t.id === themeId);
    if (foundCustom) {
      return buildThemeSpecFromCustom(foundCustom);
    }
  }
  return defaultTheme;
}

export function getXtermTheme(
  themeId: TerminalColorSchemeId,
  customThemes: CustomTerminalTheme[] = []
): ITheme {
  return resolveTerminalTheme(themeId, customThemes).xtermTheme;
}
