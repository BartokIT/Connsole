import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { AlertTriangle, RotateCw } from 'lucide-react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebglAddon } from '@xterm/addon-webgl';
import '@xterm/xterm/css/xterm.css';
import { SessionProfile } from '../types';
import { TerminalThemeSpec } from '../data/terminalThemes';
import {
  BastionHopPayload,
  LocalPtyRequest,
  ProxySettings,
  tauriBridge,
} from '../lib/tauriBridge';

export interface XtermCanvasHandle {
  focus: () => void;
  findNext: (query: string) => boolean;
  findPrevious: (query: string) => boolean;
  clearSearch: () => void;
  writeCommand: (command: string) => void;
  reconnect: () => void;
}

interface XtermCanvasProps {
  session: SessionProfile;
  bastionSession?: SessionProfile | null;
  themeSpec: TerminalThemeSpec;
  fontFamily?: string;
  fontSize?: number;
  lineHeight?: number;
  proxySettings?: ProxySettings | null;
  reconnectSeq?: number;
  citrixRdshMode: boolean;
  allowOsc52Clipboard?: boolean;
  initialCommand?: string;
  isActive: boolean;
  onFocus?: () => void;
  onNotify?: (msg: string) => void;
  onBackendChange?: (backendLabel: string) => void;
  onPtyReady?: (ptyId: string | null) => void;
  onOsc7CwdChange?: (newCwd: string) => void;
  onAlternateBufferChange?: (isAlternate: boolean) => void;
}

const CITRIX_FLUSH_INTERVAL_MS = 33; // ~30fps throttle for Citrix HDX / RDSH

function resolveLocalShell(session: SessionProfile): LocalPtyRequest['shell'] {
  if (session.protocol === 'wsl') return 'wsl';
  if (session.protocol === 'bash') return 'bash';
  if (session.protocol === 'powershell') return 'powershell';
  return 'cmd';
}

function parseOsc7Path(oscData: string): string | null {
  const trimmed = oscData.trim();
  if (!trimmed) return null;
  try {
    if (trimmed.startsWith('file://')) {
      const url = new URL(trimmed);
      const decoded = decodeURIComponent(url.pathname);
      return decoded || null;
    }
    if (trimmed.startsWith('/')) {
      return decodeURIComponent(trimmed);
    }
  } catch {
    const match = trimmed.match(/^file:\/\/[^/]*(\/.*)$/);
    if (match?.[1]) {
      try {
        return decodeURIComponent(match[1]);
      } catch {
        return match[1];
      }
    }
  }
  return null;
}

function parseOscTitlePath(title: string): string | null {
  // Estrae il percorso da titoli shell standard tipo "user@host: /etc/nginx" o "user@host:/home/user"
  const match = title.match(/^[^:\r\n]+:\s*(\/[^\r\n]*|~(?:\/[^\r\n]*)?)\s*$/);
  return match?.[1]?.trim() || null;
}

function decodeBase64Utf8(b64: string): string | null {
  try {
    const clean = b64.replace(/\s+/g, '');
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return null;
  }
}

interface HostKeyPromptState {
  host: string;
  port: number;
  line: string;
  fingerprint: string;
  isBastion: boolean;
  resolve: (accept: boolean) => void;
}

function parseHostKeyChangedError(msg: string): {
  host: string;
  port: number;
  line: string;
  fingerprint: string;
  isBastion: boolean;
} | null {
  const idx = msg.indexOf('HOST_KEY_CHANGED|');
  if (idx === -1) return null;
  const isBastion = msg.slice(0, idx).toLowerCase().includes('bastion');
  const parts = msg.slice(idx).split('|');
  if (parts.length < 5) return null;
  return {
    host: parts[1],
    port: Number(parts[2]) || 22,
    line: parts[3],
    fingerprint: parts.slice(4).join('|').trim(),
    isBastion,
  };
}

export const XtermCanvas = React.forwardRef<XtermCanvasHandle, XtermCanvasProps>(
  (
    {
      session,
      bastionSession,
      themeSpec,
      fontFamily = '"JetBrains Mono", Consolas, "Cascadia Mono", monospace',
      fontSize = 13,
      lineHeight = 1.35,
      proxySettings = null,
      reconnectSeq = 0,
      citrixRdshMode,
      allowOsc52Clipboard = true,
      initialCommand,
      isActive,
      onFocus,
      onNotify,
      onBackendChange,
      onPtyReady,
      onOsc7CwdChange,
      onAlternateBufferChange,
    },
    ref,
  ) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const [hostKeyPrompt, setHostKeyPrompt] = useState<HostKeyPromptState | null>(null);
    const [disconnectedReason, setDisconnectedReason] = useState<string | null>(null);
    const [localReconnectTick, setLocalReconnectTick] = useState(0);
    const termRef = useRef<Terminal | null>(null);
    const fitAddonRef = useRef<FitAddon | null>(null);
    const searchAddonRef = useRef<SearchAddon | null>(null);
    const webglAddonRef = useRef<WebglAddon | null>(null);
    const ptyIdRef = useRef<string | null>(null);
    const isSshRef = useRef<boolean>(session.protocol === 'ssh');
    const citrixModeRef = useRef<boolean>(citrixRdshMode);
    const osc52AllowedRef = useRef<boolean>(allowOsc52Clipboard && session.osc52Clipboard);
    const osc52WarnedRef = useRef<boolean>(false);
    const pendingChunksRef = useRef<Uint8Array[]>([]);
    const flushTimerRef = useRef<number | null>(null);
    const encoderRef = useRef<TextEncoder>(new TextEncoder());
    const onOsc7Ref = useRef(onOsc7CwdChange);
    const onAltBufRef = useRef(onAlternateBufferChange);
    const onNotifyRef = useRef(onNotify);
    const onPtyReadyRef = useRef(onPtyReady);

    citrixModeRef.current = citrixRdshMode;
    isSshRef.current = session.protocol === 'ssh';
    osc52AllowedRef.current = allowOsc52Clipboard && session.osc52Clipboard;
    onOsc7Ref.current = onOsc7CwdChange;
    onAltBufRef.current = onAlternateBufferChange;
    onNotifyRef.current = onNotify;
    onPtyReadyRef.current = onPtyReady;

    useImperativeHandle(
      ref,
      () => ({
        focus: () => {
          termRef.current?.focus();
        },
        findNext: (query: string) => {
          if (!query.trim()) return false;
          return searchAddonRef.current?.findNext(query) ?? false;
        },
        findPrevious: (query: string) => {
          if (!query.trim()) return false;
          return searchAddonRef.current?.findPrevious(query) ?? false;
        },
        clearSearch: () => {
          searchAddonRef.current?.clearDecorations();
        },
        writeCommand: (command: string) => {
          const ptyId = ptyIdRef.current;
          if (!ptyId) return;
          const payload = encoderRef.current.encode(`${command}\r`);
          tauriBridge.writePtyInput(ptyId, payload, isSshRef.current).catch(() => {});
        },
        reconnect: () => {
          setDisconnectedReason(null);
          setLocalReconnectTick((v) => v + 1);
        },
      }),
      [],
    );

    // Ascolta evento ssh-disconnected emesso dal backend Rust quando la connessione SSH cade
    useEffect(() => {
      if (session.protocol !== 'ssh') return;
      let unlisten: (() => void) | null = null;
      listen<{ ptyId: string; reason: string }>('ssh-disconnected', (ev) => {
        if (ptyIdRef.current && ev.payload?.ptyId === ptyIdRef.current) {
          ptyIdRef.current = null;
          onPtyReadyRef.current?.(null);
          setDisconnectedReason(
            ev.payload.reason || 'Connessione SSH interrotta.'
          );
        }
      })
        .then((fn) => {
          unlisten = fn;
        })
        .catch(() => {});
      return () => {
        unlisten?.();
      };
    }, [session.protocol]);

    // Mount xterm.js + connect to native ConPTY or SSHv2 (russh) session
    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      let disposed = false;
      setDisconnectedReason(null);
      const isSsh = session.protocol === 'ssh';
      isSshRef.current = isSsh;
      osc52WarnedRef.current = false;

      const term = new Terminal({
        theme: themeSpec.xtermTheme,
        fontFamily,
        fontSize,
        lineHeight,
        cursorBlink: !citrixModeRef.current,
        cursorStyle: 'bar',
        scrollback: 10000,
        allowProposedApi: true,
        macOptionIsMeta: true,
      });

      const fitAddon = new FitAddon();
      const searchAddon = new SearchAddon();
      term.loadAddon(fitAddon);
      term.loadAddon(searchAddon);

      term.open(container);
      fitAddon.fit();

      termRef.current = term;
      fitAddonRef.current = fitAddon;
      searchAddonRef.current = searchAddon;

      // Load WebGL only when not in Citrix/RDSH mode
      const attachWebglIfAllowed = () => {
        if (citrixModeRef.current || webglAddonRef.current) return;
        try {
          const webgl = new WebglAddon();
          webgl.onContextLoss(() => {
            webgl.dispose();
            webglAddonRef.current = null;
          });
          term.loadAddon(webgl);
          webglAddonRef.current = webgl;
        } catch {
          webglAddonRef.current = null;
        }
      };

      attachWebglIfAllowed();

      // Track Alternate Screen (CSI ?1049h / ?1049l) for tmux / Textual SFTP sync pause
      const bufferDisposable = term.buffer.onBufferChange((activeBuf) => {
        onAltBufRef.current?.(activeBuf.type === 'alternate');
      });

      // OSC 7: sincronizzazione directory corrente con pannello SFTP (in pausa su Alternate Screen)
      let sawOsc7 = false;
      const osc7Disposable = term.parser.registerOscHandler(7, (data: string) => {
        if (term.buffer.active.type === 'alternate') {
          return true;
        }
        const parsedPath = parseOsc7Path(data);
        if (parsedPath) {
          sawOsc7 = true;
          onOsc7Ref.current?.(parsedPath);
        }
        return true;
      });

      // Fallback OSC 0 / OSC 2 (titolo finestra "user@host:/path") per server senza OSC 7
      const handleTitleOsc = (title: string) => {
        if (sawOsc7 || term.buffer.active.type === 'alternate') {
          return false;
        }
        const parsed = parseOscTitlePath(title);
        if (parsed) {
          onOsc7Ref.current?.(parsed);
        }
        return false;
      };
      const osc0Disposable = term.parser.registerOscHandler(0, handleTitleOsc);
      const osc2Disposable = term.parser.registerOscHandler(2, handleTitleOsc);

      // OSC 52: clipboard remota (rispetta policy.allowOsc52Clipboard e session.osc52Clipboard)
      const osc52Disposable = term.parser.registerOscHandler(52, (data: string) => {
        const sepIdx = data.indexOf(';');
        if (sepIdx === -1) return true;
        const payload = data.slice(sepIdx + 1);
        // Ignora query di lettura clipboard ('?') per sicurezza
        if (!payload || payload === '?') return true;

        if (!osc52AllowedRef.current) {
          if (!osc52WarnedRef.current) {
            osc52WarnedRef.current = true;
            onNotifyRef.current?.(
              'Clipboard remota OSC 52 bloccata dalla policy aziendale o dalle impostazioni sessione.',
            );
          }
          return true;
        }

        const decoded = decodeBase64Utf8(payload);
        if (decoded !== null) {
          navigator.clipboard?.writeText(decoded).catch(() => {});
        }
        return true;
      });

      // Reserve Ctrl+Shift+* for Connsole app shortcuts; handle Copy/Paste cleanly without double paste;
      // pass Ctrl+B, Tab, Esc, Alt+Arrows, F1-F12 (and Ctrl+C without selection) directly to PTY.
      term.attachCustomKeyEventHandler((ev: KeyboardEvent) => {
        const key = ev.key.toUpperCase();

        // Copy: Ctrl+Shift+C (always if selection) or Ctrl+C (only when text is selected; otherwise SIGINT)
        if (ev.ctrlKey && !ev.altKey && !ev.metaKey && key === 'C') {
          if (ev.shiftKey || term.hasSelection()) {
            if (ev.type === 'keydown') {
              const selection = term.getSelection();
              if (selection) {
                ev.preventDefault();
                ev.stopPropagation();
                navigator.clipboard?.writeText(selection).catch(() => {});
                if (!ev.shiftKey) {
                  term.clearSelection();
                }
              }
            }
            return false;
          }
          return true;
        }

        // Paste: Ctrl+V or Ctrl+Shift+V — preventDefault() avoids WebView2 firing a second native paste event
        if (ev.ctrlKey && !ev.altKey && !ev.metaKey && key === 'V') {
          ev.preventDefault();
          ev.stopPropagation();
          if (ev.type === 'keydown' && !ev.repeat) {
            navigator.clipboard
              ?.readText()
              .then((text) => {
                if (text) {
                  term.paste(text);
                }
              })
              .catch(() => {});
          }
          return false;
        }

        if (ev.ctrlKey && ev.shiftKey && !ev.altKey && !ev.metaKey) {
          // Let all other Ctrl+Shift+* shortcuts bubble up to the app
          return false;
        }
        return true;
      });

      const flushPendingChunks = () => {
        flushTimerRef.current = null;
        const chunks = pendingChunksRef.current;
        if (chunks.length === 0 || disposed) return;
        pendingChunksRef.current = [];

        let totalLen = 0;
        for (const c of chunks) totalLen += c.length;
        const merged = new Uint8Array(totalLen);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.length;
        }
        term.write(merged);
      };

      const handleIncomingBytes = (chunk: Uint8Array) => {
        if (disposed) return;
        if (!citrixModeRef.current) {
          term.write(chunk);
          return;
        }
        pendingChunksRef.current.push(chunk);
        if (flushTimerRef.current === null) {
          flushTimerRef.current = window.setTimeout(
            flushPendingChunks,
            CITRIX_FLUSH_INTERVAL_MS,
          );
        }
      };

      let promptHandler: ((data: string) => void) | null = null;

      const dataDisposable = term.onData((data) => {
        if (promptHandler) {
          promptHandler(data);
          return;
        }
        const ptyId = ptyIdRef.current;
        if (!ptyId) return;
        const bytes = encoderRef.current.encode(data);
        tauriBridge.writePtyInput(ptyId, bytes, isSshRef.current).catch(() => {});
      });

      const promptPasswordInTerminal = (promptLabel: string): Promise<string | null> =>
        new Promise((resolve) => {
          if (disposed) {
            resolve(null);
            return;
          }
          let buffer = '';
          term.write(promptLabel);
          term.focus();
          promptHandler = (chunk: string) => {
            if (disposed) {
              promptHandler = null;
              resolve(null);
              return;
            }
            for (let i = 0; i < chunk.length; i += 1) {
              const ch = chunk[i];
              if (ch === '\x03') {
                // Ctrl+C annulla il prompt
                term.write('^C\r\n');
                promptHandler = null;
                resolve(null);
                return;
              }
              if (ch === '\r' || ch === '\n') {
                term.write('\r\n');
                promptHandler = null;
                resolve(buffer);
                return;
              }
              if (ch === '\x7f' || ch === '\b') {
                if (buffer.length > 0) {
                  buffer = buffer.slice(0, -1);
                }
                continue;
              }
              if (ch === '\x1b') {
                // Ignora sequenze escape (frecce, ecc.)
                break;
              }
              if (ch >= ' ') {
                buffer += ch;
              }
            }
          };
        });

      const binaryDisposable = term.onBinary((data) => {
        const ptyId = ptyIdRef.current;
        if (!ptyId) return;
        const bytes = new Uint8Array(data.length);
        for (let i = 0; i < data.length; i += 1) {
          bytes[i] = data.charCodeAt(i) & 0xff;
        }
        tauriBridge.writePtyInput(ptyId, bytes, isSshRef.current).catch(() => {});
      });

      const resizeDisposable = term.onResize(({ cols, rows }) => {
        const ptyId = ptyIdRef.current;
        if (!ptyId) return;
        tauriBridge.resizePty(ptyId, cols, rows, isSshRef.current).catch(() => {});
      });

      let resizeTimer: number | null = null;
      const resizeObserver = new ResizeObserver(() => {
        if (disposed) return;
        const doFit = () => {
          resizeTimer = null;
          if (!disposed) {
            try {
              fitAddon.fit();
            } catch {
              // Ignore transient zero-size measurements during split transitions
            }
          }
        };
        if (citrixModeRef.current) {
          if (resizeTimer !== null) window.clearTimeout(resizeTimer);
          resizeTimer = window.setTimeout(doFit, 50);
        } else {
          window.requestAnimationFrame(doFit);
        }
      });
      resizeObserver.observe(container);

      if (isSsh) {
        const connectSsh = async () => {
          if (bastionSession) {
            term.writeln(
              `\x1b[36m[connsole-ssh]\x1b[0m Connessione SSHv2 a ${session.username}@${session.host}:${session.port || 22} via Bastion ${bastionSession.username}@${bastionSession.host}:${bastionSession.port || 22}...`,
            );
          } else {
            term.writeln(
              `\x1b[36m[connsole-ssh]\x1b[0m Connessione SSHv2 a ${session.username}@${session.host}:${session.port || 22} (${session.authMethod})...`,
            );
          }

          const needsInteractivePrompt =
            session.authMethod === 'password-prompt' ||
            bastionSession?.authMethod === 'password-prompt';
          const maxAttempts = needsInteractivePrompt ? 3 : 1;

          for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
            if (disposed) return;

            let bastionPayload: BastionHopPayload | null = null;
            if (bastionSession) {
              let bastionPassword: string | undefined;
              if (bastionSession.authMethod === 'password-prompt') {
                const entered = await promptPasswordInTerminal(
                  `[Bastion] ${bastionSession.username}@${bastionSession.host}'s password: `,
                );
                if (entered === null || disposed) {
                  if (!disposed) {
                    term.writeln('\x1b[33m[connsole-ssh] Connessione annullata dall\'utente.\x1b[0m');
                  }
                  return;
                }
                bastionPassword = entered;
              }
              bastionPayload = {
                sessionId: bastionSession.id,
                host: bastionSession.host,
                port: bastionSession.port || 22,
                username: bastionSession.username,
                authMethod: bastionSession.authMethod,
                keyPath: bastionSession.keyPath,
                password: bastionPassword,
              };
            }

            let targetPassword: string | undefined;
            if (session.authMethod === 'password-prompt') {
              const entered = await promptPasswordInTerminal(
                `${session.username}@${session.host}'s password: `,
              );
              if (entered === null || disposed) {
                if (!disposed) {
                  term.writeln('\x1b[33m[connsole-ssh] Connessione annullata dall\'utente.\x1b[0m');
                }
                return;
              }
              targetPassword = entered;
            }

            let acceptChangedHostKey = false;
            while (!disposed) {
              try {
                const res = await tauriBridge.openSshPty(
                  {
                    sessionId: session.id,
                    host: session.host,
                    port: session.port || 22,
                    username: session.username,
                    authMethod: session.authMethod,
                    keyPath: session.keyPath,
                    termType: session.termType || 'xterm-256color',
                    cols: Math.max(20, term.cols),
                    rows: Math.max(4, term.rows),
                    autoTunnelId: session.autoTunnelId,
                    bastion: bastionPayload,
                    password: targetPassword,
                    trueColor: session.trueColor,
                    acceptChangedHostKey,
                  },
                  handleIncomingBytes,
                );
                if (disposed) {
                  tauriBridge.closePty(res.ptyId, true).catch(() => {});
                  return;
                }
                ptyIdRef.current = res.ptyId;
                onPtyReadyRef.current?.(res.ptyId);
                onBackendChange?.(`ssh:${res.negotiatedCipher}`);
                fitAddon.fit();
                tauriBridge.resizePty(res.ptyId, term.cols, term.rows, true).catch(() => {});
                if (isActive) {
                  term.focus();
                }
                return;
              } catch (err: unknown) {
                if (disposed) return;
                const msg = err instanceof Error ? err.message : String(err);
                const changed = parseHostKeyChangedError(msg);
                if (changed && !acceptChangedHostKey) {
                  term.writeln(
                    `\x1b[33m[connsole-ssh] ATTENZIONE: la chiave host di ${changed.host}:${changed.port} è cambiata (known_hosts riga ${changed.line}, fingerprint ${changed.fingerprint}).\x1b[0m`,
                  );
                  const accepted = await new Promise<boolean>((resolve) => {
                    setHostKeyPrompt({ ...changed, resolve });
                  });
                  setHostKeyPrompt(null);
                  if (disposed) return;
                  if (accepted) {
                    acceptChangedHostKey = true;
                    term.writeln(
                      `\x1b[36m[connsole-ssh]\x1b[0m Accettazione nuova chiave host e riconnessione in corso...`,
                    );
                    continue;
                  }
                  term.writeln(
                    `\x1b[31m[connsole-ssh] Connessione rifiutata dall'utente: chiave host modificata non accettata.\x1b[0m`,
                  );
                  setDisconnectedReason('Chiave host modificata non accettata.');
                  onNotifyRef.current?.(
                    `Connessione SSH rifiutata (${changed.host}:${changed.port}): chiave host modificata.`,
                  );
                  return;
                }

                term.writeln(`\x1b[31m[connsole-ssh] ${msg}\x1b[0m`);
                if (attempt < maxAttempts && needsInteractivePrompt) {
                  term.writeln(
                    `\x1b[33mRiprova (${attempt}/${maxAttempts - 1} tentativi rimasti)...\x1b[0m`,
                  );
                  break;
                }
                setDisconnectedReason(msg);
                onNotifyRef.current?.(`Errore SSH (${session.name}): ${msg}`);
                return;
              }
            }
          }
        };

        void connectSsh();
      } else {
        const shell = resolveLocalShell(session);
        tauriBridge
          .openLocalPty(
            {
              shell,
              cwd: session.defaultPath || undefined,
              cols: Math.max(20, term.cols),
              rows: Math.max(4, term.rows),
              proxy: proxySettings,
            },
            handleIncomingBytes,
          )
          .then((res) => {
            if (disposed) {
              tauriBridge.closePty(res.ptyId, false).catch(() => {});
              return;
            }
            ptyIdRef.current = res.ptyId;
            onPtyReadyRef.current?.(res.ptyId);
            onBackendChange?.(res.backend);
            fitAddon.fit();
            tauriBridge.resizePty(res.ptyId, term.cols, term.rows, false).catch(() => {});
            if (initialCommand && initialCommand.trim()) {
              window.setTimeout(() => {
                if (!disposed && ptyIdRef.current === res.ptyId) {
                  const bytes = encoderRef.current.encode(`${initialCommand.trim()}\r`);
                  tauriBridge.writePtyInput(res.ptyId, bytes, false).catch(() => {});
                }
              }, 450);
            }
            if (isActive) {
              term.focus();
            }
          })
          .catch((err: unknown) => {
            if (disposed) return;
            const msg = err instanceof Error ? err.message : String(err);
            term.writeln(`\x1b[31m[connsole-conpty] Errore avvio PTY (${shell}): ${msg}\x1b[0m`);
            onNotifyRef.current?.(`Impossibile avviare ConPTY (${shell}): ${msg}`);
          });
      }

      return () => {
        disposed = true;
        onAltBufRef.current?.(false);
        resizeObserver.disconnect();
        if (resizeTimer !== null) window.clearTimeout(resizeTimer);
        if (flushTimerRef.current !== null) {
          window.clearTimeout(flushTimerRef.current);
          flushTimerRef.current = null;
        }
        pendingChunksRef.current = [];
        bufferDisposable.dispose();
        osc7Disposable.dispose();
        osc0Disposable.dispose();
        osc2Disposable.dispose();
        osc52Disposable.dispose();
        dataDisposable.dispose();
        binaryDisposable.dispose();
        resizeDisposable.dispose();
        if (webglAddonRef.current) {
          webglAddonRef.current.dispose();
          webglAddonRef.current = null;
        }
        const activePtyId = ptyIdRef.current;
        ptyIdRef.current = null;
        onPtyReadyRef.current?.(null);
        if (activePtyId) {
          tauriBridge.closePty(activePtyId, isSsh).catch(() => {});
        }
        term.dispose();
        termRef.current = null;
        fitAddonRef.current = null;
        searchAddonRef.current = null;
      };
      // Re-open PTY/SSH when connection identity, endpoint, or reconnect counter changes
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
      session.id,
      session.protocol,
      session.host,
      session.port,
      session.username,
      session.authMethod,
      bastionSession?.id,
      reconnectSeq,
      localReconnectTick,
    ]);

    // Sync xterm.js color scheme & typography dynamically without disconnecting
    useEffect(() => {
      const term = termRef.current;
      if (!term) return;
      term.options.theme = themeSpec.xtermTheme;
      term.options.fontFamily = fontFamily;
      term.options.fontSize = fontSize;
      term.options.lineHeight = lineHeight;
      try {
        fitAddonRef.current?.fit();
      } catch {
        // Ignore transient resize errors
      }
    }, [themeSpec, fontFamily, fontSize, lineHeight]);

    // Adapt renderer dynamically when Citrix/RDSH mode toggles
    useEffect(() => {
      const term = termRef.current;
      if (!term) return;
      term.options.cursorBlink = !citrixRdshMode;

      if (citrixRdshMode) {
        if (webglAddonRef.current) {
          webglAddonRef.current.dispose();
          webglAddonRef.current = null;
        }
      } else if (!webglAddonRef.current) {
        try {
          const webgl = new WebglAddon();
          webgl.onContextLoss(() => {
            webgl.dispose();
            webglAddonRef.current = null;
          });
          term.loadAddon(webgl);
          webglAddonRef.current = webgl;
        } catch {
          webglAddonRef.current = null;
        }
      }
    }, [citrixRdshMode]);

    // Refit and focus xterm when tab/pane becomes visible & active
    useEffect(() => {
      if (!isActive) return;
      const raf = window.requestAnimationFrame(() => {
        try {
          fitAddonRef.current?.fit();
        } catch {
          // Ignore transient layout measurements
        }
        termRef.current?.focus();
      });
      return () => window.cancelAnimationFrame(raf);
    }, [isActive]);

    return (
      <div
        className="relative w-full h-full min-h-0 overflow-hidden"
        style={{ backgroundColor: themeSpec.xtermTheme.background }}
      >
        {/* Padding sul wrapper: FitAddon misura l'altezza del contenitore di xterm includendone il padding */}
        <div
          onMouseDown={onFocus}
          onContextMenu={(e) => e.preventDefault()}
          className="w-full h-full min-h-0 px-2 py-1.5 overflow-hidden"
        >
          <div ref={containerRef} className="w-full h-full min-h-0 overflow-hidden" />
        </div>

        {session.protocol === 'ssh' && disconnectedReason && (
          <div className="absolute bottom-3 left-3 right-3 z-20 flex items-center justify-between gap-3 px-3.5 py-2.5 bg-[#1B1618]/95 border border-[#F59E0B]/55 rounded-md shadow-xl text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-[#FBBF24] shrink-0" />
              <div className="min-w-0">
                <div className="font-semibold text-[#FDE68A]">Connessione SSH disconnessa</div>
                <div className="text-[11px] text-[#CBD5E1] truncate">{disconnectedReason}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setDisconnectedReason(null);
                setLocalReconnectTick((v) => v + 1);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#4CC2FF] hover:bg-[#70D0FF] text-[#0D1016] font-semibold rounded text-xs cursor-pointer shrink-0"
            >
              <RotateCw className="w-3.5 h-3.5" />
              <span>Riconnetti</span>
            </button>
          </div>
        )}

        {hostKeyPrompt && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          >
            <div className="w-full max-w-lg bg-[#151922] border border-[#F59E0B]/60 rounded-lg shadow-2xl overflow-hidden text-xs text-[#E6EDF3]">
              <div className="flex items-center gap-2.5 px-5 py-3.5 bg-[#211A10] border-b border-[#F59E0B]/35">
                <AlertTriangle className="w-4 h-4 text-[#FBBF24] shrink-0" />
                <h3 className="text-sm font-semibold text-[#FDE68A]">
                  Chiave host SSH modificata{hostKeyPrompt.isBastion ? ' (Bastion)' : ''}
                </h3>
              </div>

              <div className="p-5 space-y-3 leading-relaxed text-[#CBD5E1]">
                <p>
                  La chiave del server{' '}
                  <span className="font-mono font-semibold text-white">
                    {hostKeyPrompt.host}:{hostKeyPrompt.port}
                  </span>{' '}
                  non corrisponde a quella salvata in{' '}
                  <span className="font-mono text-[#9AA7BC]">~/.ssh/known_hosts</span> (riga{' '}
                  {hostKeyPrompt.line}).
                </p>
                <div className="p-2.5 bg-[#0D1016] border border-[#262E3D] rounded font-mono text-[11px] space-y-1">
                  <div className="text-[#8B98AD]">Nuovo fingerprint SHA-256:</div>
                  <div className="text-[#4CC2FF] break-all">{hostKeyPrompt.fingerprint}</div>
                </div>
                <p className="text-[11px] text-[#9AA7BC]">
                  Questo succede se il server o il container è stato ricreato, oppure in caso di attacco Man-in-the-Middle. Vuoi accettare la nuova chiave e aggiornare <span className="font-mono">known_hosts</span>?
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 px-5 py-3 bg-[#11151D] border-t border-[#262E3D]">
                <button
                  type="button"
                  autoFocus
                  onClick={() => hostKeyPrompt.resolve(false)}
                  className="px-3.5 py-2 bg-[#1C222E] hover:bg-[#262F40] border border-[#2D374B] text-[#E6EDF3] font-medium rounded cursor-pointer"
                >
                  Rifiuta connessione
                </button>
                <button
                  type="button"
                  onClick={() => hostKeyPrompt.resolve(true)}
                  className="px-3.5 py-2 bg-[#F59E0B] hover:bg-[#FBBF24] text-[#0D1016] font-semibold rounded cursor-pointer"
                >
                  Accetta e aggiorna chiave
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  },
);

XtermCanvas.displayName = 'XtermCanvas';
