import {
  ActiveTuiMode,
  SessionProfile,
  TerminalLine,
  VirtualFileNode,
} from '../types';

export function normalizeUnixPath(base: string, target: string): string {
  if (!target || target === '~') return base.startsWith('/home/') ? base : '/home/deploy';
  const raw = target.startsWith('/') ? target : `${base === '/' ? '' : base}/${target}`;
  const parts = raw.split('/').filter(Boolean);
  const stack: string[] = [];
  for (const part of parts) {
    if (part === '.') continue;
    if (part === '..') {
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return '/' + stack.join('/');
}

export function findNodeByPath(
  root: VirtualFileNode | undefined,
  path: string
): VirtualFileNode | null {
  if (!root) return null;
  if (path === '/' || !path) return root;
  const segments = path.split('/').filter(Boolean);
  let current: VirtualFileNode = root;
  for (const seg of segments) {
    if (current.type !== 'dir' || !current.children) return null;
    const next = current.children.find((child) => child.name === seg);
    if (!next) return null;
    current = next;
  }
  return current;
}

export function cloneNode(node: VirtualFileNode): VirtualFileNode {
  return {
    ...node,
    children: node.children ? node.children.map(cloneNode) : undefined,
  };
}

export function mutateFileSystem(
  root: VirtualFileNode,
  dirPath: string,
  mutator: (dir: VirtualFileNode) => boolean
): { updated: VirtualFileNode; ok: boolean } {
  const cloned = cloneNode(root);
  const dir = findNodeByPath(cloned, dirPath);
  if (!dir || dir.type !== 'dir') {
    return { updated: root, ok: false };
  }
  if (!dir.children) dir.children = [];
  const ok = mutator(dir);
  return { updated: ok ? cloned : root, ok };
}

export interface CommandResult {
  lines: Omit<TerminalLine, 'id'>[];
  newCwd?: string;
  clear?: boolean;
  enterTui?: ActiveTuiMode;
  updatedFs?: VirtualFileNode;
}

export function executeShellCommand(
  rawInput: string,
  session: SessionProfile,
  cwd: string,
  hostFs?: VirtualFileNode
): CommandResult {
  const trimmed = rawInput.trim();
  if (!trimmed) return { lines: [] };

  const parts = trimmed.split(/\s+/);
  const cmd = parts[0].toLowerCase();
  const args = parts.slice(1);

  if (cmd === 'clear' || cmd === 'cls') {
    return { lines: [], clear: true };
  }

  if (cmd === 'help') {
    if (session.protocol === 'powershell') {
      return {
        lines: [
          { text: 'Comandi disponibili (PowerShell 7 / ConPTY simulato):', tone: 'accent' },
          { text: '  Get-Process         Elenca i processi Windows attivi', tone: 'default' },
          { text: '  Get-Service         Stato servizi Windows (OpenSSH, Citrix, Docker)', tone: 'default' },
          { text: '  wsl --list -v       Verifica distribuzioni WSL2 installate', tone: 'default' },
          { text: '  ipconfig            Configurazione interfacce di rete', tone: 'default' },
          { text: '  textual-demo        Avvia una TUI interattiva stile Python Textual', tone: 'info' },
          { text: '  pwd · ls · clear    Navigazione base e pulizia buffer', tone: 'default' },
        ],
      };
    }
    return {
      lines: [
        { text: 'Comandi disponibili (Shell Linux / SSH simulata):', tone: 'accent' },
        { text: '  ls / ll / ls -la    Lista file nella directory corrente (sincronizzata SFTP)', tone: 'default' },
        { text: '  cd <percorso>       Cambia cartella (aggiorna SFTP via OSC 7)', tone: 'default' },
        { text: '  cat <file>          Mostra il contenuto di un file remoto', tone: 'default' },
        { text: '  mkdir / touch / rm  Crea o elimina file/cartelle (riflesso subito in SFTP)', tone: 'default' },
        { text: '  tmux                Entra in sessione tmux interattiva (Alternate Screen)', tone: 'info' },
        { text: '  textual-demo        Avvia dashboard CLI widget Python Textual cliccabile', tone: 'info' },
        { text: '  docker ps · df -h · free -m · ps aux · systemctl status nginx · git status', tone: 'default' },
        { text: '  uname -a · env · echo $TERM · pwd · clear', tone: 'default' },
      ],
    };
  }

  if (cmd === 'tmux') {
    return {
      lines: [
        { text: '[connsole-pty] Attivazione Alternate Screen (CSI ?1049h) · Mouse SGR 1006 · OSC 52', tone: 'info' },
      ],
      enterTui: 'tmux',
    };
  }

  if (cmd === 'textual-demo' || cmd === 'textual') {
    return {
      lines: [
        { text: '[connsole-pty] Avvio app Python Textual (COLORTERM=truecolor · DEC Mode 2026)', tone: 'info' },
      ],
      enterTui: 'textual',
    };
  }

  if (cmd === 'pwd') {
    return { lines: [{ text: cwd, tone: 'default' }] };
  }

  if (cmd === 'whoami') {
    return { lines: [{ text: session.username, tone: 'default' }] };
  }

  if (cmd === 'hostname') {
    return { lines: [{ text: session.name, tone: 'default' }] };
  }

  if (cmd === 'echo' && args[0] === '$TERM') {
    return { lines: [{ text: session.termType, tone: 'success' }] };
  }

  if (cmd === 'env') {
    return {
      lines: [
        { text: `USER=${session.username}`, tone: 'default' },
        { text: `HOST=${session.host}`, tone: 'default' },
        { text: `TERM=${session.termType}`, tone: 'success' },
        { text: `COLORTERM=${session.trueColor ? 'truecolor' : '256color'}`, tone: 'success' },
        { text: `CONNSOLE_OSC52=${session.osc52Clipboard ? 'enabled' : 'disabled'}`, tone: 'info' },
        { text: `PWD=${cwd}`, tone: 'default' },
      ],
    };
  }

  // PowerShell-specific commands
  if (session.protocol === 'powershell') {
    if (cmd === 'get-process') {
      return {
        lines: [
          { text: 'NPM(K)    PM(M)      WS(M)     CPU(s)      Id  ProcessName', tone: 'muted' },
          { text: '------    -----      -----     ------      --  -----------', tone: 'muted' },
          { text: '    18    24.10      38.42       1.12    4812  Connsole', tone: 'accent' },
          { text: '    34    62.80      81.14       3.45    5090  msedgewebview2', tone: 'default' },
          { text: '    14    18.25      29.10       0.84    6120  pwsh', tone: 'default' },
          { text: '     9     6.40      11.02       0.12    2214  ssh-agent', tone: 'success' },
        ],
      };
    }
    if (cmd === 'get-service') {
      return {
        lines: [
          { text: 'Status   Name               DisplayName', tone: 'muted' },
          { text: '------   ----               -----------', tone: 'muted' },
          { text: 'Running  ssh-agent          OpenSSH Authentication Agent', tone: 'success' },
          { text: 'Running  TermService        Remote Desktop Services', tone: 'info' },
          { text: 'Running  CtxSvc             Citrix HDX Graphics Service', tone: 'info' },
          { text: 'Stopped  wuauserv           Windows Update', tone: 'muted' },
        ],
      };
    }
    if (cmd === 'wsl') {
      return {
        lines: [
          { text: '  NAME                   STATE           VERSION', tone: 'muted' },
          { text: '* Ubuntu-24.04           Running         2', tone: 'success' },
          { text: '  docker-desktop         Running         2', tone: 'default' },
        ],
      };
    }
    if (cmd === 'ipconfig') {
      return {
        lines: [
          { text: 'Windows IP Configuration', tone: 'accent' },
          { text: '  Ethernet adapter vEthernet (WSL):   172.28.144.1', tone: 'default' },
          { text: '  Ethernet adapter Corp-LAN:          10.14.22.108', tone: 'default' },
        ],
      };
    }
    if (cmd === 'ls' || cmd === 'dir') {
      return {
        lines: [
          { text: 'Mode                 LastWriteTime         Length Name', tone: 'muted' },
          { text: '----                 -------------         ------ ----', tone: 'muted' },
          { text: 'd-----        20/12/2026     16:12                connsole-tauri', tone: 'accent' },
          { text: 'd-----        18/12/2026     11:04                infra-ansible', tone: 'accent' },
          { text: '-a----        21/12/2026     09:15           2418 Cargo.toml', tone: 'default' },
          { text: '-a----        21/12/2026     09:18           1092 README.md', tone: 'default' },
        ],
      };
    }
  }

  // Linux / SSH / WSL filesystem commands
  if (cmd === 'ls' || cmd === 'll') {
    const targetPath = args.find((a) => !a.startsWith('-'))
      ? normalizeUnixPath(cwd, args.find((a) => !a.startsWith('-'))!)
      : cwd;
    const node = findNodeByPath(hostFs, targetPath);
    if (!node) {
      return {
        lines: [{ text: `ls: impossibile accedere a '${targetPath}': File o directory non esistente`, tone: 'error' }],
      };
    }
    if (node.type === 'file') {
      return {
        lines: [{ text: `${node.permissions}  1 ${session.username}  ${String(node.size).padStart(7)}  ${node.modified}  ${node.name}`, tone: 'default' }],
      };
    }
    const longMode = cmd === 'll' || args.some((a) => a.includes('l'));
    const children = node.children || [];
    if (children.length === 0) {
      return { lines: [{ text: '(directory vuota)', tone: 'muted' }] };
    }
    if (longMode) {
      return {
        lines: [
          { text: `totale ${children.length * 4}`, tone: 'muted' },
          ...children.map((ch) => ({
            text: `${ch.permissions}  1 ${session.username.padEnd(8)} ${String(ch.size).padStart(7)}  ${ch.modified}  ${ch.type === 'dir' ? `${ch.name}/` : ch.name}`,
            tone: (ch.type === 'dir' ? 'accent' : 'default') as TerminalLine['tone'],
          })),
        ],
      };
    }
    return {
      lines: [
        {
          text: children.map((c) => (c.type === 'dir' ? `${c.name}/` : c.name)).join('   '),
          tone: 'default',
        },
      ],
    };
  }

  if (cmd === 'cd') {
    const destArg = args[0] || session.defaultPath;
    const targetPath = destArg === '~' ? session.defaultPath : normalizeUnixPath(cwd, destArg);
    if (!hostFs) {
      return { lines: [], newCwd: targetPath };
    }
    const node = findNodeByPath(hostFs, targetPath);
    if (!node || node.type !== 'dir') {
      return {
        lines: [{ text: `bash: cd: ${destArg}: File o directory non esistente`, tone: 'error' }],
      };
    }
    return { lines: [], newCwd: targetPath };
  }

  if (cmd === 'cat') {
    const fileArg = args[0];
    if (!fileArg) {
      return { lines: [{ text: 'Uso: cat <nome_file>', tone: 'warning' }] };
    }
    const targetPath = normalizeUnixPath(cwd, fileArg);
    const node = findNodeByPath(hostFs, targetPath);
    if (!node) {
      return { lines: [{ text: `cat: ${fileArg}: File o directory non esistente`, tone: 'error' }] };
    }
    if (node.type === 'dir') {
      return { lines: [{ text: `cat: ${fileArg}: È una directory`, tone: 'error' }] };
    }
    const contentLines = (node.content || '').split('\n');
    return {
      lines: contentLines.map((line) => ({
        text: line,
        tone: line.trim().startsWith('#') ? 'muted' : 'default',
      })),
    };
  }

  if (cmd === 'mkdir' && hostFs) {
    const dirName = args[0];
    if (!dirName) return { lines: [{ text: 'Uso: mkdir <nome_cartella>', tone: 'warning' }] };
    const cleanName = dirName.replace(/\//g, '');
    const res = mutateFileSystem(hostFs, cwd, (dir) => {
      if (dir.children?.some((c) => c.name === cleanName)) return false;
      dir.children?.push({
        name: cleanName,
        type: 'dir',
        permissions: 'drwxr-xr-x',
        size: 4096,
        modified: '2026-12-21 05:30',
        children: [],
      });
      return true;
    });
    if (!res.ok) {
      return { lines: [{ text: `mkdir: impossibile creare '${cleanName}': esiste già`, tone: 'error' }] };
    }
    return {
      lines: [{ text: `Cartella '${cleanName}' creata (SFTP aggiornato).`, tone: 'success' }],
      updatedFs: res.updated,
    };
  }

  if (cmd === 'touch' && hostFs) {
    const fileName = args[0];
    if (!fileName) return { lines: [{ text: 'Uso: touch <nome_file>', tone: 'warning' }] };
    const cleanName = fileName.replace(/\//g, '');
    const res = mutateFileSystem(hostFs, cwd, (dir) => {
      if (dir.children?.some((c) => c.name === cleanName)) return false;
      dir.children?.push({
        name: cleanName,
        type: 'file',
        permissions: '-rw-r--r--',
        size: 0,
        modified: '2026-12-21 05:30',
        content: '',
      });
      return true;
    });
    if (!res.ok) {
      return { lines: [{ text: `Timestamp aggiornato per '${cleanName}'.`, tone: 'muted' }] };
    }
    return {
      lines: [{ text: `File '${cleanName}' creato (visibile nel pannello SFTP).`, tone: 'success' }],
      updatedFs: res.updated,
    };
  }

  if (cmd === 'rm' && hostFs) {
    const targetName = args.find((a) => !a.startsWith('-'));
    if (!targetName) return { lines: [{ text: 'Uso: rm <file>', tone: 'warning' }] };
    const res = mutateFileSystem(hostFs, cwd, (dir) => {
      const idx = dir.children?.findIndex((c) => c.name === targetName) ?? -1;
      if (idx === -1) return false;
      dir.children?.splice(idx, 1);
      return true;
    });
    if (!res.ok) {
      return { lines: [{ text: `rm: impossibile rimuovere '${targetName}': non trovato`, tone: 'error' }] };
    }
    return {
      lines: [{ text: `Rimosso '${targetName}'.`, tone: 'warning' }],
      updatedFs: res.updated,
    };
  }

  if (cmd === 'uname') {
    return {
      lines: [
        {
          text: `Linux ${session.name} 6.8.0-49-generic #49-Ubuntu SMP PREEMPT_DYNAMIC x86_64 GNU/Linux`,
          tone: 'default',
        },
      ],
    };
  }

  if (cmd === 'df') {
    return {
      lines: [
        { text: 'Filesystem      Size  Used Avail Use% Mounted on', tone: 'muted' },
        { text: '/dev/nvme0n1p1   80G   31G   46G  41% /', tone: 'default' },
        { text: '/dev/nvme1n1    200G   88G  102G  47% /var/lib/postgresql', tone: 'default' },
        { text: 'tmpfs           7.8G   14M  7.8G   1% /run', tone: 'muted' },
      ],
    };
  }

  if (cmd === 'free') {
    return {
      lines: [
        { text: '               total        used        free      shared  buff/cache   available', tone: 'muted' },
        { text: 'Mem:           15982        4820        6140         214        5022       10740', tone: 'default' },
        { text: 'Swap:           4096           0        4096', tone: 'muted' },
      ],
    };
  }

  if (cmd === 'ps') {
    return {
      lines: [
        { text: 'USER       PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND', tone: 'muted' },
        { text: 'root      1482  0.2  0.4  58120 14210 ?        Ss   Dec18   2:14 nginx: master process', tone: 'default' },
        { text: 'deploy    2904  1.4  2.1 412840 94120 ?        Ssl  Dec20  18:40 /usr/local/bin/core-api', tone: 'success' },
        { text: 'postgres  3110  0.6  4.8 921400 21400 ?        Ss   Dec18   9:02 postgres: main writer', tone: 'default' },
        { text: `${session.username.padEnd(10)}8841  0.0  0.1  14220  5140 pts/0    Ss   05:18   0:00 -bash`, tone: 'accent' },
      ],
    };
  }

  if (cmd === 'docker') {
    return {
      lines: [
        { text: 'CONTAINER ID   IMAGE                              STATUS          PORTS', tone: 'muted' },
        { text: 'a4f92c810b12   registry.internal/core-api:2.14.3  Up 18 hours     127.0.0.1:8080->8080/tcp', tone: 'success' },
        { text: 'c71d0e593a04   redis:7.4-alpine                   Up 12 days      127.0.0.1:6379->6379/tcp', tone: 'success' },
        { text: 'f03b9a11e7c9   prom/node-exporter:v1.8.2          Up 12 days      127.0.0.1:9100->9100/tcp', tone: 'default' },
      ],
    };
  }

  if (cmd === 'systemctl') {
    const svc = args[1] || 'nginx';
    return {
      lines: [
        { text: `● ${svc}.service - High Performance Reverse Proxy (${session.name})`, tone: 'success' },
        { text: `     Loaded: loaded (/lib/systemd/system/${svc}.service; enabled)`, tone: 'default' },
        { text: '     Active: active (running) since Fri 2026-12-18 17:40:12 UTC; 2 days ago', tone: 'success' },
        { text: '   Main PID: 1482 (nginx) · Tasks: 5 · Memory: 28.4M', tone: 'muted' },
      ],
    };
  }

  if (cmd === 'git') {
    return {
      lines: [
        { text: 'On branch main', tone: 'accent' },
        { text: "Your branch is up to date with 'origin/main'.", tone: 'success' },
        { text: 'nothing to commit, working tree clean', tone: 'muted' },
      ],
    };
  }

  return {
    lines: [
      {
        text: `${session.protocol === 'powershell' ? 'pwsh' : 'bash'}: '${parts[0]}' non riconosciuto. Digita 'help' per l'elenco comandi o 'tmux' / 'textual-demo'.`,
        tone: 'warning',
      },
    ],
  };
}
