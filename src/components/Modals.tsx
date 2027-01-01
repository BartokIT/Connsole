import React, { useEffect, useMemo, useState } from 'react';
import { FolderOpen, Save, X } from 'lucide-react';
import { isTauriRuntime, tauriBridge } from '../lib/tauriBridge';
import {
  IS_MACOS,
  KEYCHAIN_LABEL,
  KEYCHAIN_SHORT_LABEL,
  OS_NAME,
  SSH_AGENT_LABEL,
} from '../lib/platform';
import {
  AuthMethod,
  CustomTerminalTheme,
  ProtocolType,
  SessionFolder,
  SessionProfile,
  SshTunnel,
  TerminalColorSchemeId,
  TunnelType,
} from '../types';
import { TerminalThemeOptions } from './TerminalThemeOptions';
import {
  getAllTerminalThemes,
  resolveTerminalTheme,
} from '../data/terminalThemes';
import {
  flattenFoldersInOrder,
  getDescendantFolderIds,
  resolveInheritedFromFolder,
} from '../utils/folderTree';
import { FolderTreePicker } from './FolderTreePicker';

const ACCENT_COLOR_PRESETS = [
  { value: '#38BDF8', label: 'Azzurro' },
  { value: '#22C55E', label: 'Verde' },
  { value: '#EF4444', label: 'Rosso' },
  { value: '#F59E0B', label: 'Ambra' },
  { value: '#A855F7', label: 'Viola' },
  { value: '#EC4899', label: 'Rosa' },
  { value: '#14B8A6', label: 'Teal' },
  { value: '#F97316', label: 'Arancio' },
];

interface SessionModalProps {
  open: boolean;
  editingSession: SessionProfile | null;
  folders: SessionFolder[];
  sessions: SessionProfile[];
  tunnels: SshTunnel[];
  customThemes?: CustomTerminalTheme[];
  defaultFolderId?: string | null;
  onClose: () => void;
  onSave: (session: SessionProfile, vaultSecret?: string) => void;
}

export const SessionModal: React.FC<SessionModalProps> = ({
  open,
  editingSession,
  folders,
  sessions,
  tunnels,
  customThemes = [],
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
  const [authMethod, setAuthMethod] = useState<AuthMethod>('password-prompt');
  const [keyPath, setKeyPath] = useState('~/.ssh/id_ed25519');
  const [vaultSecret, setVaultSecret] = useState('');
  const [defaultPath, setDefaultPath] = useState('/home/deploy');
  const [trueColor, setTrueColor] = useState(true);
  const [osc52Clipboard, setOsc52Clipboard] = useState(true);
  const [colorScheme, setColorScheme] = useState<string>('');
  const [bastionSessionId, setBastionSessionId] = useState<string>('');
  const [accentColor, setAccentColor] = useState<string>('');

  const folderOptions = useMemo(() => flattenFoldersInOrder(folders), [folders]);

  const bastionCandidates = useMemo(
    () =>
      sessions.filter(
        (s) => s.protocol === 'ssh' && s.id !== editingSession?.id
      ),
    [sessions, editingSession?.id]
  );

  const inherited = useMemo(
    () => resolveInheritedFromFolder(folderId || null, folders),
    [folderId, folders]
  );

  const allThemes = useMemo(() => getAllTerminalThemes(customThemes), [customThemes]);
  const inheritedThemeSpec = resolveTerminalTheme(inherited.colorScheme, customThemes);
  const activePreviewTheme = colorScheme
    ? resolveTerminalTheme(colorScheme as TerminalColorSchemeId, customThemes)
    : inheritedThemeSpec;
  const inheritedBastion = inherited.bastionSessionId
    ? sessions.find((s) => s.id === inherited.bastionSessionId) || null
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
      setBastionSessionId(editingSession.bastionSessionId || '');
      setAccentColor(editingSession.accentColor || '');
    } else {
      setName('');
      setFolderId(defaultFolderId || folderOptions[0]?.id || '');
      setProtocol('ssh');
      setHost('10.42.20.15');
      setPort(22);
      setUsername('deploy');
      setAuthMethod('password-prompt');
      setKeyPath('~/.ssh/id_ed25519');
      setVaultSecret('');
      setDefaultPath('');
      setTrueColor(true);
      setOsc52Clipboard(true);
      setColorScheme('');
      setBastionSessionId('');
      setAccentColor('');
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
      defaultPath: defaultPath.trim(),
      termType: 'xterm-256color',
      trueColor,
      osc52Clipboard,
      colorScheme: colorScheme ? (colorScheme as TerminalColorSchemeId) : null,
      bastionSessionId: protocol === 'ssh' ? bastionSessionId || null : null,
      accentColor: accentColor || null,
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
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-surface border border-line rounded-lg overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-hairline shrink-0">
          <h2 className="text-base font-semibold text-strong">
            {editingSession ? 'Modifica profilo sessione' : 'Nuova sessione terminale'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-subtle hover:text-strong rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs overflow-y-auto">
          <label className="block space-y-1.5">
            <span className="text-muted font-medium">Nome profilo</span>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="es. prod-worker-02"
              className="w-full px-3 py-2 bg-canvas border border-hairline rounded text-strong"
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
              <span className="text-muted font-medium">Protocollo</span>
              <select
                value={protocol}
                onChange={(e) => {
                  const next = e.target.value as ProtocolType;
                  setProtocol(next);
                  if (next === 'ssh') {
                    setPort(22);
                  } else {
                    setPort(0);
                  }
                }}
                className="w-full px-3 py-2 bg-canvas border border-hairline rounded text-strong"
              >
                <option value="ssh">SSHv2 (russh)</option>
                {IS_MACOS ? (
                  <>
                    <option value="zsh">Zsh (macOS)</option>
                    <option value="bash">Bash (macOS)</option>
                    <option value="fish">Fish (macOS)</option>
                    {protocol === 'powershell' && <option value="powershell">PowerShell (solo Windows)</option>}
                    {protocol === 'cmd' && <option value="cmd">CMD (solo Windows)</option>}
                    {protocol === 'wsl' && <option value="wsl">WSL2 (solo Windows)</option>}
                  </>
                ) : (
                  <>
                    <option value="powershell">PowerShell (ConPTY)</option>
                    <option value="cmd">Prompt dei comandi (CMD)</option>
                    <option value="wsl">WSL2 Linux (ConPTY)</option>
                    <option value="bash">Bash (incorporata)</option>
                    {protocol === 'zsh' && <option value="zsh">Zsh (solo macOS)</option>}
                    {protocol === 'fish' && <option value="fish">Fish (solo macOS)</option>}
                  </>
                )}
              </select>
            </label>

            <label className="space-y-1.5">
              <span className="text-muted font-medium">Host / IP</span>
              <input
                type="text"
                disabled={protocol !== 'ssh'}
                value={protocol === 'ssh' ? host : 'localhost'}
                onChange={(e) => setHost(e.target.value)}
                className="w-full px-3 py-2 bg-canvas border border-hairline rounded text-strong font-mono disabled:opacity-50"
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-muted font-medium">Porta</span>
              <input
                type="number"
                min={1}
                max={65535}
                disabled={protocol !== 'ssh'}
                value={protocol === 'ssh' ? port : 0}
                onChange={(e) => setPort(Number(e.target.value))}
                className="w-full px-3 py-2 bg-canvas border border-hairline rounded text-strong font-mono tabular-nums disabled:opacity-50"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1.5">
              <span className="text-muted font-medium">Utente</span>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full px-3 py-2 bg-canvas border border-hairline rounded text-strong font-mono"
              />
            </label>
            <label className="space-y-1.5">
              <span className="text-muted font-medium">Archivio credenziali</span>
              <select
                value={authMethod}
                onChange={(e) => setAuthMethod(e.target.value as AuthMethod)}
                className="w-full px-3 py-2 bg-canvas border border-hairline rounded text-strong"
              >
                <option value="password-prompt">Senza password salvata (chiedi al terminale)</option>
                <option value="ssh-key">Chiave privata Ed25519 / RSA</option>
                <option value="credential-manager">{KEYCHAIN_LABEL}</option>
                <option value="portable-vault">
                  {IS_MACOS ? 'Vault Portabile Cifrato' : 'Vault Portabile Cifrato (Citrix/FSLogix)'}
                </option>
                <option value="agent">{SSH_AGENT_LABEL}</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1.5">
              <span className="text-muted font-medium">
                Percorso iniziale <span className="text-faint font-normal">(opzionale)</span>
              </span>
              <input
                type="text"
                value={defaultPath}
                onChange={(e) => setDefaultPath(e.target.value)}
                placeholder="es. /var/www"
                className="w-full px-3 py-2 bg-canvas border border-hairline rounded text-strong placeholder-faint font-mono"
              />
              <span className="block text-[11px] text-subtle">
                Se non viene inserito, sarà usata la home dell&apos;utente.
              </span>
            </label>
            {authMethod === 'ssh-key' && (
              <label className="space-y-1.5">
                <span className="text-muted font-medium">Percorso chiave SSH</span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={keyPath}
                    onChange={(e) => setKeyPath(e.target.value)}
                    className="flex-1 min-w-0 px-3 py-2 bg-canvas border border-hairline rounded text-strong font-mono"
                  />
                  <button
                    type="button"
                    title="Sfoglia file system per scegliere la chiave privata SSH"
                    onClick={() => {
                      if (!isTauriRuntime()) return;
                      tauriBridge
                        .pickSshKeyFile(keyPath || undefined)
                        .then((chosen) => {
                          if (chosen) {
                            setKeyPath(chosen);
                          }
                        })
                        .catch(() => {});
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-2 bg-elevated hover:bg-selected border border-line text-strong rounded cursor-pointer shrink-0"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-accent" />
                    <span>Sfoglia</span>
                  </button>
                </div>
              </label>
            )}
            {protocol === 'ssh' &&
              (authMethod === 'credential-manager' || authMethod === 'portable-vault') && (
                <label className="space-y-1.5">
                  <span className="text-muted font-medium">
                    Password ({authMethod === 'credential-manager' ? KEYCHAIN_SHORT_LABEL : 'Portable Vault'})
                  </span>
                  <input
                    type="password"
                    value={vaultSecret}
                    onChange={(e) => setVaultSecret(e.target.value)}
                    autoComplete="new-password"
                    placeholder={
                      editingSession
                        ? 'Lascia vuoto per mantenere salvata'
                        : authMethod === 'portable-vault'
                          ? 'Al salvataggio chiede la master password'
                          : `Salvata cifrata in ${OS_NAME} (mai in SQLite/YAML)`
                    }
                    className="w-full px-3 py-2 bg-canvas border border-hairline rounded text-strong placeholder-faint"
                  />
                </label>
              )}
          </div>

          {/* Inheritable Terminal Color Scheme & Bastion / Jump Host */}
          <div className="p-3 bg-surface border border-hairline rounded space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-soft">
                Aspetto terminale &amp; Bastion Host (ereditabili da cartella)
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
                <span className="text-muted font-medium">Tema del terminale</span>
                <select
                  value={colorScheme}
                  onChange={(e) => setColorScheme(e.target.value)}
                  className="w-full px-2.5 py-2 bg-canvas border border-hairline rounded text-strong"
                >
                  <option value="">
                    Eredita ({inheritedThemeSpec.name}
                    {inherited.colorSchemeSource.kind === 'folder'
                      ? ` · da "${inherited.colorSchemeSource.label}"`
                      : ''}
                    )
                  </option>
                  <TerminalThemeOptions themes={allThemes} />
                </select>
              </label>

              <label className="space-y-1.5">
                <span className="text-muted font-medium">Bastion / Jump Host (ProxyJump)</span>
                <select
                  disabled={protocol !== 'ssh'}
                  value={bastionSessionId}
                  onChange={(e) => setBastionSessionId(e.target.value)}
                  className="w-full px-2.5 py-2 bg-canvas border border-hairline rounded text-strong disabled:opacity-50"
                >
                  <option value="">
                    Eredita (
                    {inheritedBastion && inheritedBastion.id !== editingSession?.id
                      ? `${inheritedBastion.name} · da "${inherited.bastionSource.label}"`
                      : 'Connessione diretta'}
                    )
                  </option>
                  <option value="none">Connessione diretta (ignora ereditato)</option>
                  {bastionCandidates.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.host})
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="space-y-1.5 pt-1 border-t border-hairline">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted font-medium">
                  Colore identificativo (scheda e pallino elenco)
                </span>
                <span className="text-[10.5px] text-subtle">
                  {accentColor === 'none'
                    ? 'Nessuno'
                    : accentColor
                      ? accentColor
                      : inherited.accentColor
                        ? `Eredita da "${inherited.accentColorSource.label}"`
                        : 'Predefinito'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setAccentColor('')}
                  className={`px-2 py-1 text-[11px] rounded border cursor-pointer ${
                    accentColor === ''
                      ? 'bg-hover border-accent text-strong font-medium'
                      : 'bg-canvas border-hairline text-muted hover:text-strong'
                  }`}
                >
                  {inherited.accentColor ? 'Eredita' : 'Nessuno'}
                </button>
                {inherited.accentColor && (
                  <button
                    type="button"
                    onClick={() => setAccentColor('none')}
                    className={`px-2 py-1 text-[11px] rounded border cursor-pointer ${
                      accentColor === 'none'
                        ? 'bg-hover border-accent text-strong font-medium'
                        : 'bg-canvas border-hairline text-muted hover:text-strong'
                    }`}
                  >
                    Nessuno
                  </button>
                )}
                {ACCENT_COLOR_PRESETS.map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    title={preset.label}
                    onClick={() => setAccentColor(preset.value)}
                    className={`w-5 h-5 rounded-full border-2 cursor-pointer transition-transform ${
                      accentColor.toLowerCase() === preset.value.toLowerCase()
                        ? 'border-white scale-110'
                        : 'border-transparent hover:scale-105'
                    }`}
                    style={{ backgroundColor: preset.value }}
                  />
                ))}
                <label
                  title="Scegli colore personalizzato"
                  className="inline-flex items-center gap-1 px-2 py-0.5 bg-canvas border border-hairline rounded text-[11px] text-muted hover:text-strong cursor-pointer"
                >
                  <input
                    type="color"
                    value={
                      accentColor && accentColor !== 'none'
                        ? accentColor
                        : inherited.accentColor || '#38BDF8'
                    }
                    onChange={(e) => setAccentColor(e.target.value)}
                    className="w-4 h-4 bg-transparent border-0 p-0 cursor-pointer"
                  />
                  <span>Altro</span>
                </label>
              </div>
            </div>
          </div>

          {/* PTY & TUI Compatibility Options */}
          <div className="p-3 bg-surface border border-hairline rounded space-y-2">
            <div className="text-[11px] font-medium text-soft">
              Opzioni PTY per tmux &amp; Textual (TERM=xterm-256color)
            </div>
            <div className="flex flex-wrap items-center gap-5">
              <label className="flex items-center gap-2 text-muted cursor-pointer">
                <input
                  type="checkbox"
                  checked={trueColor}
                  onChange={(e) => setTrueColor(e.target.checked)}
                  className="accent-accent"
                />
                <span>COLORTERM=truecolor (24-bit)</span>
              </label>
              <label className="flex items-center gap-2 text-muted cursor-pointer">
                <input
                  type="checkbox"
                  checked={osc52Clipboard}
                  onChange={(e) => setOsc52Clipboard(e.target.checked)}
                  className="accent-accent"
                />
                <span>Clipboard remota OSC 52</span>
              </label>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-hairline">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs text-muted hover:text-strong rounded cursor-pointer"
            >
              Annulla
            </button>
            <button
              type="submit"
              className="px-4 py-2 bg-accent hover:bg-accent-strong text-on-accent font-semibold text-xs rounded cursor-pointer"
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
      <div className="w-full max-w-3xl h-[75vh] flex flex-col bg-surface border border-line rounded-lg overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-hairline shrink-0">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-strong truncate">
              Editor SFTP · {fileState.fileName}
            </div>
            <div className="text-xs font-mono text-subtle truncate">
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
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-accent hover:bg-accent-strong text-on-accent font-semibold text-xs rounded cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              Salva su server
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-subtle hover:text-strong rounded cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          spellCheck={false}
          className="flex-1 w-full p-4 bg-terminal text-fg font-mono text-xs leading-relaxed resize-none outline-none"
        />
      </div>
    </div>
  );
};

interface TunnelModalProps {
  open: boolean;
  editingTunnel?: SshTunnel | null;
  sshSessions: SessionProfile[];
  citrixRdshMode: boolean;
  onClose: () => void;
  onSave: (tunnel: SshTunnel) => void;
}

export const TunnelModal: React.FC<TunnelModalProps> = ({
  open,
  editingTunnel = null,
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
  const [autoStart, setAutoStart] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editingTunnel) {
      setName(editingTunnel.name);
      setSessionId(editingTunnel.sessionId || sshSessions[0]?.id || '');
      setType(editingTunnel.type);
      setLocalPort(editingTunnel.localPort);
      setRemoteHost(editingTunnel.type === 'dynamic' ? '127.0.0.1' : editingTunnel.remoteHost);
      setRemotePort(editingTunnel.remotePort || 8080);
      setAutoStart(Boolean(editingTunnel.autoStart));
    } else {
      setName('');
      setSessionId(sshSessions[0]?.id || '');
      setType('local');
      setLocalPort(8088);
      setRemoteHost('127.0.0.1');
      setRemotePort(8080);
      setAutoStart(false);
    }
  }, [open, editingTunnel, sshSessions]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !sessionId) return;
    const validLocal = Math.min(65535, Math.max(1024, Number(localPort) || 8088));
    const validRemote =
      type === 'dynamic' ? 0 : Math.min(65535, Math.max(1, Number(remotePort) || 8080));
    onSave({
      id: editingTunnel?.id || `tun-${Date.now()}`,
      name: name.trim(),
      sessionId,
      type,
      localPort: validLocal,
      remoteHost: type === 'dynamic' ? 'dynamic' : remoteHost.trim() || '127.0.0.1',
      remotePort: validRemote,
      autoStart,
      active: editingTunnel ? editingTunnel.active : false,
      ephemeralPort: editingTunnel?.ephemeralPort ?? 50000 + (validLocal % 9000),
      transferredKb: editingTunnel?.transferredKb ?? 0,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-md bg-surface border border-line rounded-lg overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-hairline">
          <h2 className="text-base font-semibold text-strong">
            {editingTunnel ? 'Modifica Tunnel SSH' : 'Nuovo Tunnel SSH'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-subtle hover:text-strong rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          <label className="block space-y-1.5">
            <span className="text-muted font-medium">Nome regola</span>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="es. Redis Produzione"
              className="w-full px-3 py-2 bg-canvas border border-hairline rounded text-strong"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1.5">
              <span className="text-muted font-medium">Server SSH (Bastion)</span>
              <select
                value={sessionId}
                onChange={(e) => setSessionId(e.target.value)}
                className="w-full px-3 py-2 bg-canvas border border-hairline rounded text-strong"
              >
                {sshSessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1.5">
              <span className="text-muted font-medium">Modalità forwarding</span>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as TunnelType)}
                className="w-full px-3 py-2 bg-canvas border border-hairline rounded text-strong"
              >
                <option value="local">Local Forwarding (-L)</option>
                <option value="remote">Remote Forwarding (-R)</option>
                <option value="dynamic">Dynamic SOCKS5 (-D)</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <label className="space-y-1.5">
              <span className="text-muted font-medium">Porta locale</span>
              <input
                type="number"
                min={1024}
                max={65535}
                value={localPort}
                onChange={(e) => setLocalPort(Number(e.target.value))}
                className="w-full px-3 py-2 bg-canvas border border-hairline rounded text-strong font-mono tabular-nums"
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-muted font-medium">Host target</span>
              <input
                type="text"
                disabled={type === 'dynamic'}
                value={type === 'dynamic' ? 'dynamic' : remoteHost}
                onChange={(e) => setRemoteHost(e.target.value)}
                className="w-full px-3 py-2 bg-canvas border border-hairline rounded text-strong font-mono disabled:opacity-40"
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-muted font-medium">Porta target</span>
              <input
                type="number"
                min={1}
                max={65535}
                disabled={type === 'dynamic'}
                value={type === 'dynamic' ? 0 : remotePort}
                onChange={(e) => setRemotePort(Number(e.target.value))}
                className="w-full px-3 py-2 bg-canvas border border-hairline rounded text-strong font-mono tabular-nums disabled:opacity-40"
              />
            </label>
          </div>

          <label className="flex items-start gap-2.5 p-2.5 bg-surface border border-hairline rounded cursor-pointer">
            <input
              type="checkbox"
              checked={autoStart}
              onChange={(e) => setAutoStart(e.target.checked)}
              className="accent-accent mt-0.5"
            />
            <span className="space-y-0.5">
              <span className="block text-strong font-medium">
                Avvio automatico (Autostart)
              </span>
              <span className="block text-[11px] text-subtle">
                Avvia automaticamente questo tunnel appena la sessione SSH associata si connette.
              </span>
            </span>
          </label>

          {citrixRdshMode && (
            <div className="p-2.5 bg-elevated border border-warning/40 rounded text-[11px] text-warning">
              In modalità Citrix/RDSH la porta locale verrà allocata dinamicamente su porta effimera per prevenire conflitti con altri utenti connessi allo stesso Terminal Server.
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-hairline">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs text-muted hover:text-strong rounded cursor-pointer"
            >
              Annulla
            </button>
            <button
              type="submit"
              className="px-4 py-2 bg-accent hover:bg-accent-strong text-on-accent font-semibold text-xs rounded cursor-pointer"
            >
              {editingTunnel ? 'Salva modifiche' : 'Salva tunnel'}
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
  sessions: SessionProfile[];
  tunnels: SshTunnel[];
  customThemes?: CustomTerminalTheme[];
  onClose: () => void;
  onSave: (folder: {
    id?: string;
    name: string;
    parentId: string | null;
    colorScheme: TerminalColorSchemeId | null;
    bastionSessionId: string | null;
    accentColor: string | null;
  }) => void;
}

export const FolderModal: React.FC<FolderModalProps> = ({
  open,
  editingFolder,
  defaultParentId,
  folders,
  sessions,
  tunnels,
  customThemes = [],
  onClose,
  onSave,
}) => {
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState<string>('');
  const [colorScheme, setColorScheme] = useState<string>('');
  const [bastionSessionId, setBastionSessionId] = useState<string>('');
  const [accentColor, setAccentColor] = useState<string>('');

  const sshSessions = useMemo(
    () => sessions.filter((s) => s.protocol === 'ssh'),
    [sessions]
  );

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

  const allThemes = useMemo(() => getAllTerminalThemes(customThemes), [customThemes]);
  const inheritedTheme = resolveTerminalTheme(inherited.colorScheme, customThemes);
  const activePreviewTheme = colorScheme
    ? resolveTerminalTheme(colorScheme as TerminalColorSchemeId, customThemes)
    : inheritedTheme;
  const inheritedBastion = inherited.bastionSessionId
    ? sessions.find((s) => s.id === inherited.bastionSessionId) || null
    : null;

  useEffect(() => {
    if (!open) return;
    if (editingFolder) {
      setName(editingFolder.name);
      setParentId(editingFolder.parentId || '');
      setColorScheme(editingFolder.colorScheme || '');
      setBastionSessionId(editingFolder.bastionSessionId || '');
      setAccentColor(editingFolder.accentColor || '');
    } else {
      setName('');
      setParentId(defaultParentId || '');
      setColorScheme('');
      setBastionSessionId('');
      setAccentColor('');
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
      bastionSessionId: bastionSessionId || null,
      accentColor: accentColor || null,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-md max-h-[90vh] flex flex-col bg-surface border border-line rounded-lg overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-hairline shrink-0">
          <h2 className="text-base font-semibold text-strong">
            {editingFolder ? 'Impostazioni cartella' : 'Nuova cartella sessioni'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-subtle hover:text-strong rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs overflow-y-auto">
          <label className="block space-y-1.5">
            <span className="text-muted font-medium">Nome cartella</span>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="es. Produzione, Clienti EU..."
              className="w-full px-3 py-2 bg-canvas border border-hairline rounded text-strong"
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

          <div className="p-3 bg-surface border border-hairline rounded space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-soft">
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
              <span className="text-muted font-medium">Tema del terminale</span>
              <select
                value={colorScheme}
                onChange={(e) => setColorScheme(e.target.value)}
                className="w-full px-2.5 py-2 bg-canvas border border-hairline rounded text-strong"
              >
                <option value="">
                  Eredita ({inheritedTheme.name}
                  {inherited.colorSchemeSource.kind === 'folder'
                    ? ` · da "${inherited.colorSchemeSource.label}"`
                    : ''}
                  )
                </option>
                <TerminalThemeOptions themes={allThemes} />
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-muted font-medium">
                Bastion / Jump Host (ProxyJump)
              </span>
              <select
                value={bastionSessionId}
                onChange={(e) => setBastionSessionId(e.target.value)}
                className="w-full px-2.5 py-2 bg-canvas border border-hairline rounded text-strong"
              >
                <option value="">
                  Eredita (
                  {inheritedBastion
                    ? `${inheritedBastion.name} · da "${inherited.bastionSource.label}"`
                    : 'Connessione diretta'}
                  )
                </option>
                <option value="none">Connessione diretta (ignora ereditato)</option>
                {sshSessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.host})
                  </option>
                ))}
              </select>
            </label>

            <div className="space-y-1.5">
              <span className="text-muted font-medium block">
                Colore identificativo (ereditato dalle sessioni)
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setAccentColor('')}
                  className={`px-2 py-1 text-[11px] rounded border cursor-pointer ${
                    accentColor === ''
                      ? 'bg-hover border-accent text-strong font-medium'
                      : 'bg-canvas border-hairline text-muted hover:text-strong'
                  }`}
                >
                  {inherited.accentColor ? 'Eredita' : 'Nessuno'}
                </button>
                {ACCENT_COLOR_PRESETS.map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    title={preset.label}
                    onClick={() => setAccentColor(preset.value)}
                    className={`w-5 h-5 rounded-full border-2 cursor-pointer transition-transform ${
                      accentColor.toLowerCase() === preset.value.toLowerCase()
                        ? 'border-white scale-110'
                        : 'border-transparent hover:scale-105'
                    }`}
                    style={{ backgroundColor: preset.value }}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-hairline">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs text-muted hover:text-strong rounded cursor-pointer"
            >
              Annulla
            </button>
            <button
              type="submit"
              className="px-4 py-2 bg-accent hover:bg-accent-strong text-on-accent font-semibold text-xs rounded cursor-pointer"
            >
              {editingFolder ? 'Salva impostazioni' : 'Crea cartella'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
