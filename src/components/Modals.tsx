import React, { useEffect, useMemo, useState } from 'react';
import { Save, X } from 'lucide-react';
import {
  AuthMethod,
  ProtocolType,
  SessionFolder,
  SessionProfile,
  SshTunnel,
  TerminalColorSchemeId,
  TunnelType,
} from '../types';
import {
  TERMINAL_THEME_LIST,
  TERMINAL_THEMES,
} from '../data/terminalThemes';
import {
  flattenFoldersInOrder,
  getDescendantFolderIds,
  resolveInheritedFromFolder,
} from '../utils/folderTree';
import { FolderTreePicker } from './FolderTreePicker';

interface SessionModalProps {
  open: boolean;
  editingSession: SessionProfile | null;
  folders: SessionFolder[];
  tunnels: SshTunnel[];
  defaultFolderId?: string | null;
  onClose: () => void;
  onSave: (session: SessionProfile, vaultSecret?: string) => void;
}

export const SessionModal: React.FC<SessionModalProps> = ({
  open,
  editingSession,
  folders,
  tunnels,
  defaultFolderId = null,
  onClose,
  onSave,
}) => {
  const [name, setName] = useState('');
  const [folderId, setFolderId] = useState<string>('');
  const [protocol, setProtocol] = useState<ProtocolType>('ssh');
  const [host, setHost] = useState('');
  const [port, setPort] = useState(22);
  const [username, setUsername] = useState('deploy');
  const [authMethod, setAuthMethod] = useState<AuthMethod>('ssh-key');
  const [keyPath, setKeyPath] = useState('~/.ssh/id_ed25519');
  const [vaultSecret, setVaultSecret] = useState('');
  const [defaultPath, setDefaultPath] = useState('/home/deploy');
  const [trueColor, setTrueColor] = useState(true);
  const [osc52Clipboard, setOsc52Clipboard] = useState(true);
  const [colorScheme, setColorScheme] = useState<string>('');
  const [autoTunnelId, setAutoTunnelId] = useState<string>('');

  const folderOptions = useMemo(() => flattenFoldersInOrder(folders), [folders]);

  const inherited = useMemo(
    () => resolveInheritedFromFolder(folderId || null, folders),
    [folderId, folders]
  );

  const inheritedThemeSpec = TERMINAL_THEMES[inherited.colorScheme];
  const activePreviewTheme = colorScheme
    ? TERMINAL_THEMES[colorScheme as TerminalColorSchemeId] || inheritedThemeSpec
    : inheritedThemeSpec;
  const inheritedTunnel = inherited.autoTunnelId
    ? tunnels.find((t) => t.id === inherited.autoTunnelId) || null
    : null;

  useEffect(() => {
    if (!open) return;
    if (editingSession) {
      setName(editingSession.name);
      setFolderId(editingSession.folderId || '');
      setProtocol(editingSession.protocol);
      setHost(editingSession.host);
      setPort(editingSession.port);
      setUsername(editingSession.username);
      setAuthMethod(editingSession.authMethod);
      setKeyPath(editingSession.keyPath || '~/.ssh/id_ed25519');
      setVaultSecret('');
      setDefaultPath(editingSession.defaultPath);
      setTrueColor(editingSession.trueColor);
      setOsc52Clipboard(editingSession.osc52Clipboard);
      setColorScheme(editingSession.colorScheme || '');
      setAutoTunnelId(editingSession.autoTunnelId || '');
    } else {
      setName('');
      setFolderId(defaultFolderId || folderOptions[0]?.id || '');
      setProtocol('ssh');
      setHost('10.42.20.15');
      setPort(22);
      setUsername('deploy');
      setAuthMethod('ssh-key');
      setKeyPath('~/.ssh/id_ed25519');
      setVaultSecret('');
      setDefaultPath('/home/deploy');
      setTrueColor(true);
      setOsc52Clipboard(true);
      setColorScheme('');
      setAutoTunnelId('');
    }
  }, [open, editingSession, defaultFolderId, folderOptions]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const saved: SessionProfile = {
      id: editingSession?.id || `sess-${Date.now()}`,
      name: name.trim(),
      folderId: folderId || null,
      protocol,
      host: protocol === 'ssh' ? host.trim() || '127.0.0.1' : 'localhost',
      port: protocol === 'ssh' ? Number(port) || 22 : 0,
      username: username.trim() || 'user',
      authMethod,
      keyPath: authMethod === 'ssh-key' ? keyPath.trim() : undefined,
      defaultPath:
        defaultPath.trim() ||
        (protocol === 'powershell' ? 'C:\\Users\\claudio' : '/home/deploy'),
      termType: 'xterm-256color',
      trueColor,
      osc52Clipboard,
      colorScheme: colorScheme ? (colorScheme as TerminalColorSchemeId) : null,
      autoTunnelId: autoTunnelId || null,
    };
    const secretToStore =
      protocol === 'ssh' &&
      (authMethod === 'credential-manager' || authMethod === 'portable-vault') &&
      vaultSecret.length > 0
        ? vaultSecret
        : undefined;
    onSave(saved, secretToStore);
    setVaultSecret('');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-lg max-h-[90vh] flex flex-col bg-[#151922] border border-[#2D374B] rounded-lg overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#262E3D] shrink-0">
          <h2 className="text-base font-semibold text-[#E6EDF3]">
            {editingSession ? 'Modifica profilo sessione' : 'Nuova sessione terminale'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[#8B98AD] hover:text-white rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs overflow-y-auto">
          <label className="block space-y-1.5">
            <span className="text-[#9AA7BC] font-medium">Nome profilo</span>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="es. prod-worker-02"
              className="w-full px-3 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3]"
            />
          </label>

          <FolderTreePicker
            label="Cartella di destinazione"
            value={folderId}
            onChange={setFolderId}
            folders={folders}
            tunnels={tunnels}
            rootLabel="Radice (nessuna cartella)"
            maxHeightClass="max-h-36"
          />

          <div className="grid grid-cols-3 gap-3">
            <label className="space-y-1.5">
              <span className="text-[#9AA7BC] font-medium">Protocollo</span>
              <select
                value={protocol}
                onChange={(e) => {
                  const next = e.target.value as ProtocolType;
                  setProtocol(next);
                  if (next === 'powershell') {
                    setPort(0);
                    setDefaultPath('C:\\Users\\claudio\\Projects');
                  } else if (next === 'cmd') {
                    setPort(0);
                    setDefaultPath('C:\\Users\\Public');
                  } else if (next === 'wsl') {
                    setPort(0);
                    setDefaultPath('/home/claudio');
                  } else {
                    setPort(22);
                    setDefaultPath('/home/deploy');
                  }
                }}
                className="w-full px-3 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3]"
              >
                <option value="ssh">SSHv2 (russh)</option>
                <option value="powershell">PowerShell (ConPTY)</option>
                <option value="cmd">Prompt dei comandi (CMD)</option>
                <option value="wsl">WSL2 Linux (ConPTY)</option>
              </select>
            </label>

            <label className="space-y-1.5">
              <span className="text-[#9AA7BC] font-medium">Host / IP</span>
              <input
                type="text"
                disabled={protocol !== 'ssh'}
                value={protocol === 'ssh' ? host : 'localhost'}
                onChange={(e) => setHost(e.target.value)}
                className="w-full px-3 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3] font-mono disabled:opacity-50"
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-[#9AA7BC] font-medium">Porta</span>
              <input
                type="number"
                min={1}
                max={65535}
                disabled={protocol !== 'ssh'}
                value={protocol === 'ssh' ? port : 0}
                onChange={(e) => setPort(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3] font-mono tabular-nums disabled:opacity-50"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1.5">
              <span className="text-[#9AA7BC] font-medium">Utente</span>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full px-3 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3] font-mono"
              />
            </label>
            <label className="space-y-1.5">
              <span className="text-[#9AA7BC] font-medium">Archivio credenziali</span>
              <select
                value={authMethod}
                onChange={(e) => setAuthMethod(e.target.value as AuthMethod)}
                className="w-full px-3 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3]"
              >
                <option value="ssh-key">Chiave privata Ed25519 / RSA</option>
                <option value="credential-manager">Windows Credential Manager (DPAPI)</option>
                <option value="portable-vault">Vault Portabile Cifrato (Citrix/FSLogix)</option>
                <option value="agent">OpenSSH Agent / Pageant</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1.5">
              <span className="text-[#9AA7BC] font-medium">Percorso iniziale</span>
              <input
                type="text"
                value={defaultPath}
                onChange={(e) => setDefaultPath(e.target.value)}
                className="w-full px-3 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3] font-mono"
              />
            </label>
            {authMethod === 'ssh-key' && (
              <label className="space-y-1.5">
                <span className="text-[#9AA7BC] font-medium">Percorso chiave SSH</span>
                <input
                  type="text"
                  value={keyPath}
                  onChange={(e) => setKeyPath(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3] font-mono"
                />
              </label>
            )}
            {protocol === 'ssh' &&
              (authMethod === 'credential-manager' || authMethod === 'portable-vault') && (
                <label className="space-y-1.5">
                  <span className="text-[#9AA7BC] font-medium">
                    Password ({authMethod === 'credential-manager' ? 'Windows DPAPI' : 'Portable Vault'})
                  </span>
                  <input
                    type="password"
                    value={vaultSecret}
                    onChange={(e) => setVaultSecret(e.target.value)}
                    autoComplete="new-password"
                    placeholder={
                      editingSession
                        ? 'Lascia vuoto per mantenere salvata'
                        : 'Salvata cifrata nel Vault (mai in SQLite/YAML)'
                    }
                    className="w-full px-3 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3] placeholder-[#64748B]"
                  />
                </label>
              )}
          </div>

          {/* Inheritable Terminal Color Scheme & Auto-Tunnel */}
          <div className="p-3 bg-[#11151D] border border-[#262E3D] rounded space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[#C9D4E3]">
                Aspetto terminale &amp; Tunnel automatico (ereditabili da cartella)
              </span>
              <span className="flex items-center gap-1" title={`Anteprima: ${activePreviewTheme.name}`}>
                {activePreviewTheme.swatchClasses.map((cls, i) => (
                  <span
                    key={i}
                    className={`w-3 h-3 rounded-xs border border-white/15 ${cls}`}
                  />
                ))}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1.5">
                <span className="text-[#9AA7BC] font-medium">Schema colori terminale</span>
                <select
                  value={colorScheme}
                  onChange={(e) => setColorScheme(e.target.value)}
                  className="w-full px-2.5 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3]"
                >
                  <option value="">
                    Eredita ({inheritedThemeSpec.name}
                    {inherited.colorSchemeSource.kind === 'folder'
                      ? ` · da "${inherited.colorSchemeSource.label}"`
                      : ''}
                    )
                  </option>
                  {TERMINAL_THEME_LIST.map((theme) => (
                    <option key={theme.id} value={theme.id}>
                      {theme.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1.5">
                <span className="text-[#9AA7BC] font-medium">Tunnel automatico</span>
                <select
                  value={autoTunnelId}
                  onChange={(e) => setAutoTunnelId(e.target.value)}
                  className="w-full px-2.5 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3]"
                >
                  <option value="">
                    Eredita (
                    {inheritedTunnel
                      ? `${inheritedTunnel.name} · da "${inherited.autoTunnelSource.label}"`
                      : 'Nessuno'}
                    )
                  </option>
                  <option value="none">Nessun tunnel (disattiva ereditato)</option>
                  {tunnels.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} (:{t.localPort})
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {/* PTY & TUI Compatibility Options */}
          <div className="p-3 bg-[#11151D] border border-[#262E3D] rounded space-y-2">
            <div className="text-[11px] font-medium text-[#C9D4E3]">
              Opzioni PTY per tmux &amp; Textual (TERM=xterm-256color)
            </div>
            <div className="flex flex-wrap items-center gap-5">
              <label className="flex items-center gap-2 text-[#9AA7BC] cursor-pointer">
                <input
                  type="checkbox"
                  checked={trueColor}
                  onChange={(e) => setTrueColor(e.target.checked)}
                  className="accent-[#4CC2FF]"
                />
                <span>COLORTERM=truecolor (24-bit)</span>
              </label>
              <label className="flex items-center gap-2 text-[#9AA7BC] cursor-pointer">
                <input
                  type="checkbox"
                  checked={osc52Clipboard}
                  onChange={(e) => setOsc52Clipboard(e.target.checked)}
                  className="accent-[#4CC2FF]"
                />
                <span>Clipboard remota OSC 52</span>
              </label>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#262E3D]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs text-[#9AA7BC] hover:text-white rounded cursor-pointer"
            >
              Annulla
            </button>
            <button
              type="submit"
              className="px-4 py-2 bg-[#4CC2FF] hover:bg-[#70D0FF] text-[#0D1016] font-semibold text-xs rounded cursor-pointer"
            >
              {editingSession ? 'Salva modifiche' : 'Crea e connetti'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface SftpEditorModalProps {
  fileState: {
    sessionId: string;
    sessionName: string;
    fullPath: string;
    fileName: string;
    content: string;
  } | null;
  onClose: () => void;
  onSaveFile: (sessionId: string, fullPath: string, newContent: string) => void;
}

export const SftpEditorModal: React.FC<SftpEditorModalProps> = ({
  fileState,
  onClose,
  onSaveFile,
}) => {
  const [draft, setDraft] = useState('');

  useEffect(() => {
    if (fileState) {
      setDraft(fileState.content);
    }
  }, [fileState]);

  if (!fileState) return null;

  const isDirty = draft !== fileState.content;
  const lineCount = draft.split('\n').length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-3xl h-[75vh] flex flex-col bg-[#151922] border border-[#2D374B] rounded-lg overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#262E3D] shrink-0">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-[#E6EDF3] truncate">
              Editor SFTP · {fileState.fileName}
            </div>
            <div className="text-xs font-mono text-[#7D8A9E] truncate">
              {fileState.sessionName}:{fileState.fullPath} · {lineCount} righe
              {isDirty ? ' · Modificato' : ''}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                onSaveFile(fileState.sessionId, fileState.fullPath, draft);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#4CC2FF] hover:bg-[#70D0FF] text-[#0D1016] font-semibold text-xs rounded cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              Salva su server
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-[#8B98AD] hover:text-white rounded cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          spellCheck={false}
          className="flex-1 w-full p-4 bg-[#0A0D12] text-[#D8E1EB] font-mono text-xs leading-relaxed resize-none outline-none"
        />
      </div>
    </div>
  );
};

interface TunnelModalProps {
  open: boolean;
  sshSessions: SessionProfile[];
  citrixRdshMode: boolean;
  onClose: () => void;
  onSave: (tunnel: SshTunnel) => void;
}

export const TunnelModal: React.FC<TunnelModalProps> = ({
  open,
  sshSessions,
  citrixRdshMode,
  onClose,
  onSave,
}) => {
  const [name, setName] = useState('');
  const [sessionId, setSessionId] = useState(sshSessions[0]?.id || '');
  const [type, setType] = useState<TunnelType>('local');
  const [localPort, setLocalPort] = useState(8088);
  const [remoteHost, setRemoteHost] = useState('127.0.0.1');
  const [remotePort, setRemotePort] = useState(8080);

  useEffect(() => {
    if (open) {
      setName('');
      setSessionId(sshSessions[0]?.id || '');
      setType('local');
      setLocalPort(8088);
      setRemoteHost('127.0.0.1');
      setRemotePort(8080);
    }
  }, [open, sshSessions]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !sessionId) return;
    const validLocal = Math.min(65535, Math.max(1024, Number(localPort) || 8088));
    const validRemote =
      type === 'dynamic' ? 0 : Math.min(65535, Math.max(1, Number(remotePort) || 8080));
    onSave({
      id: `tun-${Date.now()}`,
      name: name.trim(),
      sessionId,
      type,
      localPort: validLocal,
      remoteHost: type === 'dynamic' ? 'dynamic' : remoteHost.trim() || '127.0.0.1',
      remotePort: validRemote,
      active: true,
      ephemeralPort: 50000 + (validLocal % 9000),
      transferredKb: 0,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-md bg-[#151922] border border-[#2D374B] rounded-lg overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#262E3D]">
          <h2 className="text-base font-semibold text-[#E6EDF3]">
            Nuovo Tunnel SSH
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[#8B98AD] hover:text-white rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          <label className="block space-y-1.5">
            <span className="text-[#9AA7BC] font-medium">Nome regola</span>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="es. Redis Produzione"
              className="w-full px-3 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3]"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1.5">
              <span className="text-[#9AA7BC] font-medium">Server SSH (Bastion)</span>
              <select
                value={sessionId}
                onChange={(e) => setSessionId(e.target.value)}
                className="w-full px-3 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3]"
              >
                {sshSessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1.5">
              <span className="text-[#9AA7BC] font-medium">Modalità forwarding</span>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as TunnelType)}
                className="w-full px-3 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3]"
              >
                <option value="local">Local Forwarding (-L)</option>
                <option value="remote">Remote Forwarding (-R)</option>
                <option value="dynamic">Dynamic SOCKS5 (-D)</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <label className="space-y-1.5">
              <span className="text-[#9AA7BC] font-medium">Porta locale</span>
              <input
                type="number"
                min={1024}
                max={65535}
                value={localPort}
                onChange={(e) => setLocalPort(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3] font-mono tabular-nums"
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-[#9AA7BC] font-medium">Host target</span>
              <input
                type="text"
                disabled={type === 'dynamic'}
                value={type === 'dynamic' ? 'dynamic' : remoteHost}
                onChange={(e) => setRemoteHost(e.target.value)}
                className="w-full px-3 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3] font-mono disabled:opacity-40"
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-[#9AA7BC] font-medium">Porta target</span>
              <input
                type="number"
                min={1}
                max={65535}
                disabled={type === 'dynamic'}
                value={type === 'dynamic' ? 0 : remotePort}
                onChange={(e) => setRemotePort(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3] font-mono tabular-nums disabled:opacity-40"
              />
            </label>
          </div>

          {citrixRdshMode && (
            <div className="p-2.5 bg-[#1C222E] border border-[#F59E0B]/40 rounded text-[11px] text-[#FBBF24]">
              In modalità Citrix/RDSH la porta locale verrà allocata dinamicamente su porta effimera per prevenire conflitti con altri utenti connessi allo stesso Terminal Server.
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#262E3D]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs text-[#9AA7BC] hover:text-white rounded cursor-pointer"
            >
              Annulla
            </button>
            <button
              type="submit"
              className="px-4 py-2 bg-[#4CC2FF] hover:bg-[#70D0FF] text-[#0D1016] font-semibold text-xs rounded cursor-pointer"
            >
              Crea e avvia tunnel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface FolderModalProps {
  open: boolean;
  editingFolder: SessionFolder | null;
  defaultParentId: string | null;
  folders: SessionFolder[];
  tunnels: SshTunnel[];
  onClose: () => void;
  onSave: (folder: {
    id?: string;
    name: string;
    parentId: string | null;
    colorScheme: TerminalColorSchemeId | null;
    autoTunnelId: string | null;
  }) => void;
}

export const FolderModal: React.FC<FolderModalProps> = ({
  open,
  editingFolder,
  defaultParentId,
  folders,
  tunnels,
  onClose,
  onSave,
}) => {
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState<string>('');
  const [colorScheme, setColorScheme] = useState<string>('');
  const [autoTunnelId, setAutoTunnelId] = useState<string>('');

  const forbiddenParentIds = useMemo(
    () =>
      editingFolder
        ? getDescendantFolderIds(editingFolder.id, folders)
        : undefined,
    [folders, editingFolder]
  );

  const inherited = useMemo(
    () => resolveInheritedFromFolder(parentId || null, folders),
    [parentId, folders]
  );

  const inheritedTheme = TERMINAL_THEMES[inherited.colorScheme];
  const activePreviewTheme = colorScheme
    ? TERMINAL_THEMES[colorScheme as TerminalColorSchemeId] || inheritedTheme
    : inheritedTheme;
  const inheritedTunnel = inherited.autoTunnelId
    ? tunnels.find((t) => t.id === inherited.autoTunnelId) || null
    : null;

  useEffect(() => {
    if (!open) return;
    if (editingFolder) {
      setName(editingFolder.name);
      setParentId(editingFolder.parentId || '');
      setColorScheme(editingFolder.colorScheme || '');
      setAutoTunnelId(editingFolder.autoTunnelId || '');
    } else {
      setName('');
      setParentId(defaultParentId || '');
      setColorScheme('');
      setAutoTunnelId('');
    }
  }, [open, editingFolder, defaultParentId]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onSave({
      id: editingFolder?.id,
      name: name.trim(),
      parentId: parentId || null,
      colorScheme: colorScheme ? (colorScheme as TerminalColorSchemeId) : null,
      autoTunnelId: autoTunnelId || null,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-md max-h-[90vh] flex flex-col bg-[#151922] border border-[#2D374B] rounded-lg overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#262E3D] shrink-0">
          <h2 className="text-base font-semibold text-[#E6EDF3]">
            {editingFolder ? 'Impostazioni cartella' : 'Nuova cartella sessioni'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[#8B98AD] hover:text-white rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs overflow-y-auto">
          <label className="block space-y-1.5">
            <span className="text-[#9AA7BC] font-medium">Nome cartella</span>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="es. Produzione, Clienti EU..."
              className="w-full px-3 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3]"
              autoFocus
            />
          </label>

          <FolderTreePicker
            label="Cartella padre"
            value={parentId}
            onChange={setParentId}
            folders={folders}
            tunnels={tunnels}
            rootLabel="Radice (livello principale)"
            excludedFolderIds={forbiddenParentIds}
            maxHeightClass="max-h-40"
          />

          <div className="p-3 bg-[#11151D] border border-[#262E3D] rounded space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[#C9D4E3]">
                Impostazioni ereditate da sottocartelle e sessioni
              </span>
              <span className="flex items-center gap-1" title={`Tema: ${activePreviewTheme.name}`}>
                {activePreviewTheme.swatchClasses.map((cls, i) => (
                  <span
                    key={i}
                    className={`w-3 h-3 rounded-xs border border-white/15 ${cls}`}
                  />
                ))}
              </span>
            </div>

            <label className="block space-y-1.5">
              <span className="text-[#9AA7BC] font-medium">Schema colori terminale</span>
              <select
                value={colorScheme}
                onChange={(e) => setColorScheme(e.target.value)}
                className="w-full px-2.5 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3]"
              >
                <option value="">
                  Eredita ({inheritedTheme.name}
                  {inherited.colorSchemeSource.kind === 'folder'
                    ? ` · da "${inherited.colorSchemeSource.label}"`
                    : ''}
                  )
                </option>
                {TERMINAL_THEME_LIST.map((theme) => (
                  <option key={theme.id} value={theme.id}>
                    {theme.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-[#9AA7BC] font-medium">
                Tunnel automatico alla connessione
              </span>
              <select
                value={autoTunnelId}
                onChange={(e) => setAutoTunnelId(e.target.value)}
                className="w-full px-2.5 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3]"
              >
                <option value="">
                  Eredita (
                  {inheritedTunnel
                    ? `${inheritedTunnel.name} · da "${inherited.autoTunnelSource.label}"`
                    : 'Nessuno'}
                  )
                </option>
                <option value="none">Nessun tunnel (disattiva ereditato)</option>
                {tunnels.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} (:{t.localPort})
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#262E3D]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs text-[#9AA7BC] hover:text-white rounded cursor-pointer"
            >
              Annulla
            </button>
            <button
              type="submit"
              className="px-4 py-2 bg-[#4CC2FF] hover:bg-[#70D0FF] text-[#0D1016] font-semibold text-xs rounded cursor-pointer"
            >
              {editingFolder ? 'Salva impostazioni' : 'Crea cartella'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
