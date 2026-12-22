import {
  SessionFolder,
  SessionProfile,
  TerminalColorSchemeId,
} from '../types';
import { DEFAULT_TERMINAL_THEME_ID } from '../data/terminalThemes';

export interface FlattenedFolderOption {
  id: string;
  name: string;
  depth: number;
  fullPath: string;
}

export function getFolderPath(
  folderId: string | null,
  folders: SessionFolder[]
): string {
  if (!folderId) return 'Radice';
  const byId = new Map(folders.map((f) => [f.id, f]));
  const parts: string[] = [];
  const visited = new Set<string>();
  let cur: string | null = folderId;
  while (cur && !visited.has(cur)) {
    visited.add(cur);
    const node = byId.get(cur);
    if (!node) break;
    parts.unshift(node.name);
    cur = node.parentId;
  }
  return parts.length > 0 ? parts.join(' / ') : 'Radice';
}

export function flattenFoldersInOrder(
  folders: SessionFolder[],
  parentId: string | null = null,
  depth = 0,
  prefix = ''
): FlattenedFolderOption[] {
  const children = folders
    .filter((f) => f.parentId === parentId)
    .sort((a, b) => a.name.localeCompare(b.name, 'it'));

  const result: FlattenedFolderOption[] = [];
  for (const child of children) {
    const fullPath = prefix ? `${prefix} / ${child.name}` : child.name;
    result.push({
      id: child.id,
      name: child.name,
      depth,
      fullPath,
    });
    result.push(...flattenFoldersInOrder(folders, child.id, depth + 1, fullPath));
  }
  return result;
}

export function getDescendantFolderIds(
  folderId: string,
  folders: SessionFolder[]
): Set<string> {
  const result = new Set<string>([folderId]);
  let added = true;
  while (added) {
    added = false;
    for (const f of folders) {
      if (f.parentId && result.has(f.parentId) && !result.has(f.id)) {
        result.add(f.id);
        added = true;
      }
    }
  }
  return result;
}

export interface SettingSource {
  kind: 'session' | 'folder' | 'default';
  label: string;
}

export interface ResolvedSettings {
  colorScheme: TerminalColorSchemeId;
  colorSchemeSource: SettingSource;
  /** null means no tunnel will be used */
  autoTunnelId: string | null;
  autoTunnelSource: SettingSource;
}

/**
 * Walks up from `startFolderId` through parent folders to resolve inherited
 * colorScheme and autoTunnelId values.
 */
export function resolveInheritedFromFolder(
  startFolderId: string | null,
  folders: SessionFolder[]
): ResolvedSettings {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const visited = new Set<string>();

  let colorScheme: TerminalColorSchemeId | null = null;
  let colorSchemeSource: SettingSource = { kind: 'default', label: 'Predefinito' };

  let autoTunnelRaw: string | null = null;
  let autoTunnelSource: SettingSource = { kind: 'default', label: 'Nessuno' };

  let cur = startFolderId;
  while (cur && !visited.has(cur)) {
    visited.add(cur);
    const node = byId.get(cur);
    if (!node) break;

    if (!colorScheme && node.colorScheme) {
      colorScheme = node.colorScheme;
      colorSchemeSource = { kind: 'folder', label: node.name };
    }
    if (autoTunnelRaw === null && node.autoTunnelId) {
      autoTunnelRaw = node.autoTunnelId;
      autoTunnelSource = { kind: 'folder', label: node.name };
    }
    if (colorScheme && autoTunnelRaw !== null) break;
    cur = node.parentId;
  }

  return {
    colorScheme: colorScheme || DEFAULT_TERMINAL_THEME_ID,
    colorSchemeSource,
    autoTunnelId: autoTunnelRaw && autoTunnelRaw !== 'none' ? autoTunnelRaw : null,
    autoTunnelSource,
  };
}

export function resolveSessionSettings(
  session: SessionProfile,
  folders: SessionFolder[]
): ResolvedSettings {
  const inherited = resolveInheritedFromFolder(session.folderId, folders);

  const colorScheme = session.colorScheme || inherited.colorScheme;
  const colorSchemeSource: SettingSource = session.colorScheme
    ? { kind: 'session', label: 'Sessione' }
    : inherited.colorSchemeSource;

  let autoTunnelId = inherited.autoTunnelId;
  let autoTunnelSource = inherited.autoTunnelSource;
  if (session.autoTunnelId) {
    autoTunnelId = session.autoTunnelId === 'none' ? null : session.autoTunnelId;
    autoTunnelSource = { kind: 'session', label: 'Sessione' };
  }

  return {
    colorScheme,
    colorSchemeSource,
    autoTunnelId,
    autoTunnelSource,
  };
}

