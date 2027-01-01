import React from 'react';
import { ProtocolType } from '../types';

interface IconProps {
  className?: string;
}

/** Cartella chiusa — glifo pieno duotone stile Fluent/JetBrains (16x16 pixel-aligned) */
export const FolderClosedGlyph: React.FC<IconProps> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
    <path
      d="M1.5 3.75C1.5 2.92 2.17 2.25 3 2.25H6.15C6.55 2.25 6.93 2.41 7.21 2.69L8.25 3.75H13C13.83 3.75 14.5 4.42 14.5 5.25V6H1.5V3.75Z"
      fill="#C98A1A"
    />
    <rect x="1.5" y="4.75" width="13" height="8.75" rx="1.6" fill="#EAB308" />
    <path
      d="M1.5 6.35C1.5 5.47 2.22 4.75 3.1 4.75H12.9C13.78 4.75 14.5 5.47 14.5 6.35V6.6H1.5V6.35Z"
      fill="#FDE047"
      fillOpacity="0.45"
    />
  </svg>
);

/** Cartella aperta — glifo pieno duotone con aletta frontale inclinata */
export const FolderOpenGlyph: React.FC<IconProps> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
    <path
      d="M1.5 3.75C1.5 2.92 2.17 2.25 3 2.25H6.15C6.55 2.25 6.93 2.41 7.21 2.69L8.25 3.75H12.75C13.58 3.75 14.25 4.42 14.25 5.25V6.75H1.5V3.75Z"
      fill="#B87A14"
    />
    <path
      d="M1.35 7.15C1.48 6.48 2.06 6 2.75 6H13.85C14.66 6 15.27 6.75 15.09 7.54L14.08 12.15C13.93 12.8 13.36 13.25 12.7 13.25H2.8C2.03 13.25 1.44 12.58 1.54 11.82L1.35 7.15Z"
      fill="#F5B942"
    />
    <path d="M2.6 6.8H13.9" stroke="#FEF08A" strokeOpacity="0.55" strokeWidth="0.9" strokeLinecap="round" />
  </svg>
);

/** Cartella livello superiore (..) per SFTP */
export const FolderUpGlyph: React.FC<IconProps> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
    <path
      d="M1.5 4C1.5 3.17 2.17 2.5 3 2.5H6.1L7.3 3.75H13C13.83 3.75 14.5 4.42 14.5 5.25V12C14.5 12.83 13.83 13.5 13 13.5H3C2.17 13.5 1.5 12.83 1.5 12V4Z"
      fill="#3B475C"
    />
    <path
      d="M8 10.75V6.5M8 6.5L5.75 8.75M8 6.5L10.25 8.75"
      stroke="#CBD5E1"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** Glifo pieno duotone per sessioni SSH / WSL / PowerShell */
export const ProtocolHostGlyph: React.FC<{ protocol: ProtocolType; className?: string }> = ({
  protocol,
  className = 'w-4 h-4',
}) => {
  if (protocol === 'ssh') {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
        <rect x="2" y="2" width="12" height="5.25" rx="1.2" fill="#0EA5E9" fillOpacity="0.24" stroke="#38BDF8" strokeWidth="1.1" />
        <rect x="2" y="8.75" width="12" height="5.25" rx="1.2" fill="#0284C7" fillOpacity="0.34" stroke="#38BDF8" strokeWidth="1.1" />
        <circle cx="4.5" cy="4.6" r="0.95" fill="#7DD3FC" />
        <rect x="6.75" y="4.1" width="5" height="1.1" rx="0.55" fill="#38BDF8" fillOpacity="0.85" />
        <circle cx="4.5" cy="11.35" r="0.95" fill="#34D399" />
        <rect x="6.75" y="10.85" width="5" height="1.1" rx="0.55" fill="#7DD3FC" fillOpacity="0.85" />
      </svg>
    );
  }

  if (protocol === 'wsl' || protocol === 'zsh' || protocol === 'fish') {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
        <rect x="1.75" y="2.25" width="12.5" height="11.5" rx="1.8" fill="#10B981" fillOpacity="0.2" stroke="#34D399" strokeWidth="1.1" />
        <path d="M1.75 5H14.25" stroke="#34D399" strokeOpacity="0.55" strokeWidth="1" />
        <path
          d="M4.6 7.4L6.75 9.25L4.6 11.1"
          stroke="#6EE7B7"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path d="M8.25 11.1H11.4" stroke="#34D399" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }

  if (protocol === 'bash') {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
        <rect x="1.75" y="2.25" width="12.5" height="11.5" rx="1.8" fill="#A855F7" fillOpacity="0.2" stroke="#C084FC" strokeWidth="1.1" />
        <path d="M1.75 5H14.25" stroke="#C084FC" strokeOpacity="0.55" strokeWidth="1" />
        <path d="M4.4 11.4V7.4L6.4 9.6L8.4 7.4V11.4" stroke="#E9D5FF" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M10 11.4H12" stroke="#C084FC" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }

  if (protocol === 'cmd') {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
        <rect x="1.75" y="2.25" width="12.5" height="11.5" rx="1.8" fill="#64748B" fillOpacity="0.24" stroke="#94A3B8" strokeWidth="1.1" />
        <path d="M1.75 5H14.25" stroke="#94A3B8" strokeOpacity="0.55" strokeWidth="1" />
        <path
          d="M4.4 7.4L6.6 9.25L4.4 11.1"
          stroke="#E2E8F0"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path d="M8.1 11.1H11.5" stroke="#CBD5E1" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }

  // PowerShell (ConPTY Windows)
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="M3.25 2.5H13.6C14.3 2.5 14.8 3.18 14.58 3.85L12.75 12.6C12.62 13.12 12.15 13.5 11.6 13.5H2.4C1.7 13.5 1.2 12.82 1.42 12.15L3.25 2.5Z"
        fill="#4F46E5"
        fillOpacity="0.32"
        stroke="#818CF8"
        strokeWidth="1.1"
      />
      <path
        d="M4.9 6.1L7.6 8.15L4.55 10.2"
        stroke="#C7D2FE"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M8.3 10.4H11.1" stroke="#A5B4FC" strokeWidth="1.35" strokeLinecap="round" />
    </svg>
  );
};

/** Glifo file SFTP duotone differenziato per estensione */
export const SftpFileGlyph: React.FC<{ fileName: string; className?: string }> = ({
  fileName,
  className = 'w-4 h-4',
}) => {
  const lower = fileName.toLowerCase();
  const isConfig =
    lower.endsWith('.conf') ||
    lower.endsWith('.yml') ||
    lower.endsWith('.yaml') ||
    lower.endsWith('.toml') ||
    lower.endsWith('.ini') ||
    lower.endsWith('.cfg');
  const isScript =
    lower.endsWith('.sh') ||
    lower.endsWith('.py') ||
    lower.endsWith('.ts') ||
    lower.endsWith('.js') ||
    lower.endsWith('.json');
  const isSecret =
    lower.endsWith('.env') ||
    lower.endsWith('.pem') ||
    lower.endsWith('.key') ||
    lower.endsWith('.crt');

  const fillColor = isSecret
    ? '#F59E0B'
    : isConfig
      ? '#38BDF8'
      : isScript
        ? '#34D399'
        : '#94A3B8';

  const strokeColor = isSecret
    ? '#FBBF24'
    : isConfig
      ? '#7DD3FC'
      : isScript
        ? '#6EE7B7'
        : '#94A3B8';

  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="M3 2.25C3 1.84 3.34 1.5 3.75 1.5H9.6L13 4.9V13.75C13 14.16 12.66 14.5 12.25 14.5H3.75C3.34 14.5 3 14.16 3 13.75V2.25Z"
        fill={fillColor}
        fillOpacity="0.2"
        stroke={strokeColor}
        strokeWidth="1.05"
      />
      <path d="M9.5 1.6V5H12.9" stroke={strokeColor} strokeWidth="1" strokeLinejoin="round" />
      {isScript ? (
        <path
          d="M5.5 8.1L7.1 9.5L5.5 10.9M8.3 10.9H10.4"
          stroke={strokeColor}
          strokeWidth="1.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : isSecret ? (
        <>
          <rect x="6" y="8.4" width="4" height="3.2" rx="0.6" fill={strokeColor} />
          <path d="M6.8 8.4V7.5C6.8 6.84 7.34 6.3 8 6.3C8.66 6.3 9.2 6.84 9.2 7.5V8.4" stroke={strokeColor} strokeWidth="1.1" />
        </>
      ) : (
        <>
          <path d="M5.25 8H10.75" stroke={strokeColor} strokeWidth="1.15" strokeLinecap="round" />
          <path d="M5.25 10.5H9.2" stroke={strokeColor} strokeWidth="1.15" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
};
