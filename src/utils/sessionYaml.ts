import { dump as yamlDump, load as yamlLoad } from 'js-yaml';
import {
  AuthMethod,
  ProtocolType,
  SessionFolder,
  SessionProfile,
  TerminalColorSchemeId,
} from '../types';
import { TERMINAL_THEMES } from '../data/terminalThemes';
import { flattenFoldersInOrder, getFolderPath } from './folderTree';

const VALID_PROTOCOLS: ProtocolType[] = ['ssh', 'powershell', 'wsl', 'bash', 'cmd', 'zsh', 'fish'];
const VALID_AUTH: AuthMethod[] = [
  'ssh-key',
  'password-prompt',
  'credential-manager',
  'portable-vault',
  'agent',
];
const VALID_THEMES = Object.keys(TERMINAL_THEMES) as TerminalColorSchemeId[];

interface YamlFolderEntry {
  id?: string;
  name: string;
  parentId?: string | null;
  path?: string;
  colorScheme?: TerminalColorSchemeId | null;
  autoTunnelId?: string | null;
  bastionSessionId?: string | null;
  accentColor?: string | null;
}

interface YamlSessionEntry {
  id?: string;
  name: string;
  folderId?: string | null;
  folderPath?: string;
  protocol?: string;
  host?: string;
  port?: number;
  username?: string;
  authMethod?: string;
  keyPath?: string;
  defaultPath?: string;
  termType?: string;
  trueColor?: boolean;
  osc52Clipboard?: boolean;
  colorScheme?: TerminalColorSchemeId | null;
  autoTunnelId?: string | null;
  bastionSessionId?: string | null;
  accentColor?: string | null;
}

interface YamlDocument {
  version?: number;
  app?: string;
  exportedAt?: string;
  folders?: YamlFolderEntry[];
  sessions?: YamlSessionEntry[];
}

export function exportSessionsToYaml(
  folders: SessionFolder[],
  sessions: SessionProfile[]
): string {
  const orderedFolders = flattenFoldersInOrder(folders);
  const folderById = new Map(folders.map((f) => [f.id, f]));

  const payload: YamlDocument = {
    version: 1,
    app: 'Connsole',
    exportedAt: new Date().toISOString(),
    folders: orderedFolders.map((opt) => {
      const original = folderById.get(opt.id)!;
      return {
        id: original.id,
        name: original.name,
        parentId: original.parentId,
        path: opt.fullPath,
        ...(original.colorScheme ? { colorScheme: original.colorScheme } : {}),
        ...(original.bastionSessionId
          ? { bastionSessionId: original.bastionSessionId }
          : {}),
        ...(original.accentColor ? { accentColor: original.accentColor } : {}),
      };
    }),
    sessions: sessions.map((s) => ({
      id: s.id,
      name: s.name,
      folderId: s.folderId,
      folderPath: s.folderId ? getFolderPath(s.folderId, folders) : undefined,
      protocol: s.protocol,
      host: s.host,
      port: s.port,
      username: s.username,
      authMethod: s.authMethod,
      ...(s.keyPath ? { keyPath: s.keyPath } : {}),
      defaultPath: s.defaultPath,
      termType: s.termType,
      trueColor: s.trueColor,
      osc52Clipboard: s.osc52Clipboard,
      ...(s.colorScheme ? { colorScheme: s.colorScheme } : {}),
      ...(s.bastionSessionId ? { bastionSessionId: s.bastionSessionId } : {}),
      ...(s.accentColor ? { accentColor: s.accentColor } : {}),
    })),
  };

  const header = [
    '# Connsole — Esportazione Gerarchica Sessioni & Cartelle (YAML)',
    '# Nota sicurezza: nessuna password o chiave privata in chiaro viene esportata.',
    '',
  ].join('\n');

  const body = yamlDump(payload, {
    indent: 2,
    lineWidth: 110,
    noRefs: true,
    sortKeys: false,
  });

  return header + body;
}

export type ParseYamlResult =
  | {
      ok: true;
      folders: SessionFolder[];
      sessions: SessionProfile[];
    }
  | {
      ok: false;
      error: string;
    };

export function parseSessionsYaml(rawText: string): ParseYamlResult {
  if (!rawText.trim()) {
    return { ok: false, error: 'Il contenuto YAML è vuoto.' };
  }

  let parsed: unknown;
  try {
    parsed = yamlLoad(rawText);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Sintassi YAML non valida.';
    return { ok: false, error: `Errore sintassi YAML: ${msg}` };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      error: 'Il file YAML deve contenere un oggetto radice con "folders" e/o "sessions".',
    };
  }

  const doc = parsed as Record<string, unknown>;
  const rawFolders = Array.isArray(doc.folders) ? doc.folders : [];
  const rawSessions = Array.isArray(doc.sessions) ? doc.sessions : [];

  if (rawFolders.length === 0 && rawSessions.length === 0) {
    return {
      ok: false,
      error: 'Nessuna cartella o sessione trovata nel file YAML.',
    };
  }

  const folders: SessionFolder[] = [];
  const folderIds = new Set<string>();

  const ensureFolderByPath = (pathStr: string): string | null => {
    const segments = pathStr
      .split('/')
      .map((p) => p.trim())
      .filter(Boolean);
    if (segments.length === 0) return null;

    let parentId: string | null = null;
    for (const seg of segments) {
      const existing = folders.find(
        (f) => f.parentId === parentId && f.name.toLowerCase() === seg.toLowerCase()
      );
      if (existing) {
        parentId = existing.id;
      } else {
        const created: SessionFolder = {
          id: `fld-imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: seg,
          parentId,
        };
        folders.push(created);
        folderIds.add(created.id);
        parentId = created.id;
      }
    }
    return parentId;
  };

  // 1. Parse explicit folders
  for (let i = 0; i < rawFolders.length; i++) {
    const item = rawFolders[i];
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const name = typeof entry.name === 'string' ? entry.name.trim() : '';
    const pathVal = typeof entry.path === 'string' ? entry.path.trim() : '';

    if (!name && pathVal) {
      ensureFolderByPath(pathVal);
      continue;
    }
    if (!name) continue;

    const id =
      typeof entry.id === 'string' && entry.id.trim()
        ? entry.id.trim()
        : `fld-imp-${i}-${Date.now()}`;
    const parentId =
      typeof entry.parentId === 'string' && entry.parentId.trim()
        ? entry.parentId.trim()
        : null;

    const rawColor =
      typeof entry.colorScheme === 'string' ? entry.colorScheme.trim() : '';
    const colorScheme =
      rawColor && (VALID_THEMES.includes(rawColor as TerminalColorSchemeId) || rawColor.startsWith('custom-'))
        ? (rawColor as TerminalColorSchemeId)
        : null;
    const autoTunnelId =
      typeof entry.autoTunnelId === 'string' && entry.autoTunnelId.trim()
        ? entry.autoTunnelId.trim()
        : null;
    const bastionSessionId =
      typeof entry.bastionSessionId === 'string' && entry.bastionSessionId.trim()
        ? entry.bastionSessionId.trim()
        : null;
    const accentColor =
      typeof entry.accentColor === 'string' && entry.accentColor.trim()
        ? entry.accentColor.trim()
        : null;

    if (!folderIds.has(id)) {
      folders.push({ id, name, parentId, colorScheme, autoTunnelId, bastionSessionId, accentColor });
      folderIds.add(id);
    }
  }

  // Sanitize orphan parentIds (pointing to non-existent folders -> root)
  for (const f of folders) {
    if (f.parentId && !folderIds.has(f.parentId)) {
      f.parentId = null;
    }
  }

  // 2. Parse sessions
  const sessions: SessionProfile[] = [];
  for (let i = 0; i < rawSessions.length; i++) {
    const item = rawSessions[i];
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const name = typeof entry.name === 'string' ? entry.name.trim() : '';
    if (!name) {
      return {
        ok: false,
        error: `La sessione #${i + 1} non ha un campo "name" valido.`,
      };
    }

    const rawProto =
      typeof entry.protocol === 'string' ? entry.protocol.toLowerCase().trim() : 'ssh';
    const protocol: ProtocolType = VALID_PROTOCOLS.includes(rawProto as ProtocolType)
      ? (rawProto as ProtocolType)
      : 'ssh';

    const rawAuth =
      typeof entry.authMethod === 'string' ? entry.authMethod.trim() : 'ssh-key';
    const authMethod: AuthMethod = VALID_AUTH.includes(rawAuth as AuthMethod)
      ? (rawAuth as AuthMethod)
      : 'ssh-key';

    let resolvedFolderId: string | null = null;
    if (typeof entry.folderId === 'string' && folderIds.has(entry.folderId.trim())) {
      resolvedFolderId = entry.folderId.trim();
    } else if (typeof entry.folderPath === 'string' && entry.folderPath.trim()) {
      resolvedFolderId = ensureFolderByPath(entry.folderPath.trim());
    } else if (typeof entry.folder === 'string' && entry.folder.trim()) {
      resolvedFolderId = ensureFolderByPath(entry.folder.trim());
    }

    const parsedPort =
      typeof entry.port === 'number' && Number.isFinite(entry.port)
        ? Math.max(0, Math.min(65535, Math.round(entry.port)))
        : protocol === 'ssh'
          ? 22
          : 0;

    sessions.push({
      id:
        typeof entry.id === 'string' && entry.id.trim()
          ? entry.id.trim()
          : `sess-imp-${i}-${Date.now()}`,
      name,
      folderId: resolvedFolderId,
      protocol,
      host:
        typeof entry.host === 'string' && entry.host.trim()
          ? entry.host.trim()
          : protocol === 'ssh'
            ? '127.0.0.1'
            : 'localhost',
      port: parsedPort,
      username:
        typeof entry.username === 'string' && entry.username.trim()
          ? entry.username.trim()
          : 'deploy',
      authMethod,
      keyPath:
        typeof entry.keyPath === 'string' && entry.keyPath.trim()
          ? entry.keyPath.trim()
          : undefined,
      defaultPath:
        typeof entry.defaultPath === 'string' && entry.defaultPath.trim()
          ? entry.defaultPath.trim()
          : protocol === 'powershell'
            ? 'C:\\Users\\claudio'
            : '/home/deploy',
      termType:
        typeof entry.termType === 'string' && entry.termType.trim()
          ? entry.termType.trim()
          : 'xterm-256color',
      trueColor: typeof entry.trueColor === 'boolean' ? entry.trueColor : true,
      osc52Clipboard:
        typeof entry.osc52Clipboard === 'boolean' ? entry.osc52Clipboard : true,
      colorScheme:
        typeof entry.colorScheme === 'string' &&
        (VALID_THEMES.includes(entry.colorScheme.trim() as TerminalColorSchemeId) ||
          entry.colorScheme.trim().startsWith('custom-'))
          ? (entry.colorScheme.trim() as TerminalColorSchemeId)
          : null,
      autoTunnelId:
        typeof entry.autoTunnelId === 'string' && entry.autoTunnelId.trim()
          ? entry.autoTunnelId.trim()
          : null,
      bastionSessionId:
        typeof entry.bastionSessionId === 'string' && entry.bastionSessionId.trim()
          ? entry.bastionSessionId.trim()
          : null,
      accentColor:
        typeof entry.accentColor === 'string' && entry.accentColor.trim()
          ? entry.accentColor.trim()
          : null,
    });
  }

  return { ok: true, folders, sessions };
}

export function mergeImportedData(
  existingFolders: SessionFolder[],
  existingSessions: SessionProfile[],
  importedFolders: SessionFolder[],
  importedSessions: SessionProfile[],
  mode: 'merge' | 'replace'
): { folders: SessionFolder[]; sessions: SessionProfile[] } {
  if (mode === 'replace') {
    return {
      folders: importedFolders,
      sessions: importedSessions,
    };
  }

  // Merge mode: deduplicate folders by full hierarchical path (case-insensitive)
  const nextFolders: SessionFolder[] = [...existingFolders];
  const pathToFolderId = new Map<string, string>();
  for (const f of nextFolders) {
    pathToFolderId.set(getFolderPath(f.id, nextFolders).toLowerCase(), f.id);
  }

  const importedIdToMergedId = new Map<string, string>();
  const orderedImported = flattenFoldersInOrder(importedFolders);
  const importedById = new Map(importedFolders.map((f) => [f.id, f]));

  for (const opt of orderedImported) {
    const orig = importedById.get(opt.id)!;
    const key = opt.fullPath.toLowerCase();
    const existingId = pathToFolderId.get(key);
    if (existingId) {
      importedIdToMergedId.set(orig.id, existingId);
    } else {
      const mappedParentId = orig.parentId
        ? importedIdToMergedId.get(orig.parentId) ?? null
        : null;
      const newId = nextFolders.some((f) => f.id === orig.id)
        ? `fld-imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        : orig.id;
      const created: SessionFolder = {
        id: newId,
        name: orig.name,
        parentId: mappedParentId,
        colorScheme: orig.colorScheme ?? null,
        autoTunnelId: orig.autoTunnelId ?? null,
        bastionSessionId: orig.bastionSessionId ?? null,
        accentColor: orig.accentColor ?? null,
      };
      nextFolders.push(created);
      pathToFolderId.set(key, newId);
      importedIdToMergedId.set(orig.id, newId);
    }
  }

  // Merge sessions: update existing ID or append new session
  const nextSessions: SessionProfile[] = [...existingSessions];
  for (const s of importedSessions) {
    const mappedFolderId = s.folderId
      ? importedIdToMergedId.get(s.folderId) ?? null
      : null;
    const normalized: SessionProfile = { ...s, folderId: mappedFolderId };
    const existingIdx = nextSessions.findIndex((ex) => ex.id === normalized.id);
    if (existingIdx >= 0) {
      nextSessions[existingIdx] = normalized;
    } else {
      nextSessions.push(normalized);
    }
  }

  return { folders: nextFolders, sessions: nextSessions };
}
