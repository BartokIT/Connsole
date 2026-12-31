import React, { useEffect, useMemo, useState } from 'react';
import {
  Columns2,
  Copy,
  FolderOpen,
  Link2,
  Rows2,
  Search,
  Server,
  Terminal,
  X,
} from 'lucide-react';
import { SessionFolder, SessionProfile, SshTunnel } from '../types';
import { TERMINAL_THEMES } from '../data/terminalThemes';
import { getFolderPath, resolveSessionSettings } from '../utils/folderTree';

interface SplitSessionModalProps {
  open: boolean;
  direction: 'split-vertical' | 'split-horizontal';
  currentSession: SessionProfile;
  folders: SessionFolder[];
  sessions: SessionProfile[];
  tunnels: SshTunnel[];
  onClose: () => void;
  onSelectSession: (session: SessionProfile) => void;
}

export const SplitSessionModal: React.FC<SplitSessionModalProps> = ({
  open,
  direction,
  currentSession,
  folders,
  sessions,
  tunnels,
  onClose,
  onSelectSession,
}) => {
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (open) setQuery('');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const queryLower = query.trim().toLowerCase();

  const { matchingSessionIds, visibleFolderIds } = useMemo(() => {
    if (!queryLower) {
      return {
        matchingSessionIds: new Set(sessions.map((s) => s.id)),
        visibleFolderIds: new Set(folders.map((f) => f.id)),
      };
    }

    const folderMap = new Map(folders.map((f) => [f.id, f]));
    const matched = new Set<string>();
    const visibleFolders = new Set<string>();

    const addAncestors = (folderId: string | null) => {
      let cur = folderId;
      const seen = new Set<string>();
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        visibleFolders.add(cur);
        cur = folderMap.get(cur)?.parentId ?? null;
      }
    };

    for (const s of sessions) {
      const pathStr = getFolderPath(s.folderId, folders).toLowerCase();
      if (
        s.name.toLowerCase().includes(queryLower) ||
        s.host.toLowerCase().includes(queryLower) ||
        pathStr.includes(queryLower)
      ) {
        matched.add(s.id);
        addAncestors(s.folderId);
      }
    }

    return { matchingSessionIds: matched, visibleFolderIds: visibleFolders };
  }, [sessions, folders, queryLower]);

  if (!open) return null;

  const renderSessionOption = (sess: SessionProfile) => {
    const resolved = resolveSessionSettings(sess, folders);
    const themeSpec = TERMINAL_THEMES[resolved.colorScheme];
    const resolvedTunnel = resolved.autoTunnelId
      ? tunnels.find((t) => t.id === resolved.autoTunnelId) || null
      : null;

    return (
      <button
        key={sess.id}
        type="button"
        onClick={() => {
          onSelectSession(sess);
          onClose();
        }}
        className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded text-left hover:bg-hover border border-transparent hover:border-line transition-colors cursor-pointer"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            {sess.protocol === 'ssh' ? (
              <Server className="w-3.5 h-3.5 text-accent shrink-0" />
            ) : (
              <Terminal className="w-3.5 h-3.5 text-muted shrink-0" />
            )}
            <span className="text-xs font-medium text-strong truncate">
              {sess.name}
            </span>
            <span
              title={`Schema colori: ${themeSpec.name}`}
              className={`w-2 h-2 rounded-xs shrink-0 ${themeSpec.swatchClasses[1]}`}
            />
            {resolvedTunnel && (
              <span title={`Tunnel automatico: ${resolvedTunnel.name}`} className="shrink-0">
                <Link2 className="w-3 h-3 text-warning" />
              </span>
            )}
          </div>
          <div className="pl-5 text-[11px] font-mono text-subtle truncate">
            {sess.protocol.toUpperCase()} · {sess.host}
            {sess.port > 0 ? `:${sess.port}` : ''}
            {resolvedTunnel ? ` · via ${resolvedTunnel.name}` : ''}
          </div>
        </div>
        <span className="text-[11px] text-accent font-medium shrink-0">
          Affianca
        </span>
      </button>
    );
  };

  const renderBranch = (parentId: string | null): React.ReactNode => {
    const childFolders = folders
      .filter((f) => f.parentId === parentId && visibleFolderIds.has(f.id))
      .sort((a, b) => a.name.localeCompare(b.name, 'it'));

    const childSessions = sessions
      .filter((s) => s.folderId === parentId && matchingSessionIds.has(s.id))
      .sort((a, b) => a.name.localeCompare(b.name, 'it'));

    return (
      <>
        {childFolders.map((folder) => (
          <div key={folder.id} className="space-y-0.5">
            <div className="flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium text-subtle">
              <FolderOpen className="w-3.5 h-3.5 text-accent/80 shrink-0" />
              <span className="truncate">{folder.name}</span>
            </div>
            <div className="ml-3 pl-2 border-l border-hairline space-y-0.5">
              {renderBranch(folder.id)}
            </div>
          </div>
        ))}
        {childSessions.map((sess) => renderSessionOption(sess))}
      </>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-md max-h-[85vh] flex flex-col bg-surface border border-line rounded-lg overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between px-4 py-3 border-b border-hairline shrink-0">
          <div className="flex items-center gap-2">
            {direction === 'split-vertical' ? (
              <Columns2 className="w-4 h-4 text-accent" />
            ) : (
              <Rows2 className="w-4 h-4 text-accent" />
            )}
            <h2 className="text-sm font-semibold text-strong">
              {direction === 'split-vertical'
                ? 'Split Destra · Scegli sessione'
                : 'Split Sotto · Scegli sessione'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-subtle hover:text-strong rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3 border-b border-hairline space-y-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              onSelectSession(currentSession);
              onClose();
            }}
            className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-hover hover:bg-selected border border-accent/45 rounded text-left cursor-pointer"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Copy className="w-3.5 h-3.5 text-accent shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-medium text-strong truncate">
                  Duplica sessione corrente: {currentSession.name}
                </div>
                <div className="text-[11px] font-mono text-subtle truncate">
                  {currentSession.protocol.toUpperCase()} · {currentSession.host}
                </div>
              </div>
            </div>
            <span className="text-[11px] font-medium text-accent shrink-0">
              Duplica
            </span>
          </button>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-faint absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Oppure scegli un'altra sessione da affiancare..."
              autoFocus
              className="w-full pl-8 pr-3 py-1.5 bg-canvas border border-hairline rounded text-xs text-strong placeholder-faint"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
          {matchingSessionIds.size === 0 ? (
            <div className="p-4 text-center text-xs text-subtle">
              Nessuna sessione trovata per &quot;{query}&quot;.
            </div>
          ) : (
            renderBranch(null)
          )}
        </div>
      </div>
    </div>
  );
};
