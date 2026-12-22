import { TerminalColorSchemeId, TerminalLineTone } from '../types';

export interface TerminalThemeSpec {
  id: TerminalColorSchemeId;
  name: string;
  description: string;
  swatchClasses: [string, string, string];
  bgClass: string;
  headerBgClass: string;
  borderActiveClass: string;
  promptClass: string;
  toneClasses: Record<TerminalLineTone, string>;
}

export const TERMINAL_THEMES: Record<TerminalColorSchemeId, TerminalThemeSpec> = {
  'windows-dark': {
    id: 'windows-dark',
    name: 'Windows Terminal Dark',
    description: 'Tema scuro neutro predefinito stile Windows 11',
    swatchClasses: ['bg-[#0A0D12]', 'bg-[#4CC2FF]', 'bg-[#4ADE80]'],
    bgClass: 'bg-[#0A0D12]',
    headerBgClass: 'bg-[#151922]',
    borderActiveClass: 'border-[#4CC2FF]/75',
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
  },
  'prod-crimson': {
    id: 'prod-crimson',
    name: 'Produzione Alert (Crimson)',
    description: 'Sfondo scuro cremisi per riconoscere subito ambienti critici',
    swatchClasses: ['bg-[#160B0F]', 'bg-[#FB7185]', 'bg-[#FBBF24]'],
    bgClass: 'bg-[#160B0F]',
    headerBgClass: 'bg-[#221117]',
    borderActiveClass: 'border-[#FB7185]/80',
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
  },
  nord: {
    id: 'nord',
    name: 'Nord Arctic',
    description: 'Toni freddi artici a basso affaticamento visivo',
    swatchClasses: ['bg-[#151B24]', 'bg-[#88C0D0]', 'bg-[#A3BE8C]'],
    bgClass: 'bg-[#151B24]',
    headerBgClass: 'bg-[#1D2533]',
    borderActiveClass: 'border-[#88C0D0]/80',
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
  },
  dracula: {
    id: 'dracula',
    name: 'Dracula',
    description: 'Contrasto elevato con accenti viola e verde menta',
    swatchClasses: ['bg-[#171825]', 'bg-[#BD93F9]', 'bg-[#50FA7B]'],
    bgClass: 'bg-[#171825]',
    headerBgClass: 'bg-[#212336]',
    borderActiveClass: 'border-[#BD93F9]/80',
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
  },
  'solarized-dark': {
    id: 'solarized-dark',
    name: 'Solarized Dark',
    description: 'Palette bilanciata petrolio e ciano per lunghe sessioni',
    swatchClasses: ['bg-[#00222B]', 'bg-[#2AA198]', 'bg-[#B58900]'],
    bgClass: 'bg-[#00222B]',
    headerBgClass: 'bg-[#06303B]',
    borderActiveClass: 'border-[#2AA198]/80',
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
  },
  monokai: {
    id: 'monokai',
    name: 'Monokai Pro',
    description: 'Sfondo grafite caldo con accenti oro e verde acido',
    swatchClasses: ['bg-[#19181E]', 'bg-[#FFD866]', 'bg-[#A9DC76]'],
    bgClass: 'bg-[#19181E]',
    headerBgClass: 'bg-[#24222B]',
    borderActiveClass: 'border-[#FFD866]/80',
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
  },
};

export const TERMINAL_THEME_LIST: TerminalThemeSpec[] = Object.values(TERMINAL_THEMES);

export const DEFAULT_TERMINAL_THEME_ID: TerminalColorSchemeId = 'windows-dark';
