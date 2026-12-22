import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckSquare,
  Copy,
  Download,
  ExternalLink,
  Search,
  Square,
} from 'lucide-react';
import appLogo from '../assets/images/conduit_app_logo_1797872520961.jpg';
import {
  buildBlueprintMarkdown,
  CITRIX_CHECKLIST,
  CODE_SNIPPETS,
  ROADMAP_MILESTONES,
  RUST_CRATES,
  RustCrateSpec,
  TUI_CAPABILITIES,
} from '../data/blueprintData';
import { BlueprintSectionId } from '../types';

interface BlueprintViewProps {
  activeSection: BlueprintSectionId;
  onSelectSection: (section: BlueprintSectionId) => void;
  onJumpToPrototypeDemo: (mode: 'tmux' | 'textual' | 'citrix') => void;
  onNotify: (msg: string) => void;
}

const SECTIONS: { id: BlueprintSectionId; index: string; label: string }[] = [
  { id: 'architecture', index: '01', label: 'Architettura di Sistema' },
  { id: 'tui-compat', index: '02', label: 'Compatibilità tmux & Textual' },
  { id: 'citrix-rdsh', index: '03', label: 'Citrix & Terminal Server (RDSH)' },
  { id: 'crates', index: '04', label: 'Matrice Crate Rust & Tauri' },
  { id: 'ipc', index: '05', label: 'Contratti IPC Binari' },
  { id: 'security', index: '06', label: 'Sicurezza, Vault & Credenziali' },
  { id: 'roadmap', index: '07', label: 'Roadmap di Sviluppo V1' },
];

const CRATE_CATEGORIES: ('Tutte' | RustCrateSpec['category'])[] = [
  'Tutte',
  'SSH & Rete',
  'PTY & OS',
  'Sicurezza',
  'Storage & IPC',
  'Frontend',
];

function CodeBlock({
  title,
  language,
  code,
  onNotify,
}: {
  title: string;
  language: string;
  code: string;
  onNotify: (msg: string) => void;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    onNotify(`Snippet '${title}' copiato negli appunti.`);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="border border-[#262E3D] rounded-md overflow-hidden bg-[#0A0D12]">
      <div className="flex items-center justify-between px-4 py-2 bg-[#151922] border-b border-[#262E3D] text-xs">
        <div className="flex items-center gap-2 text-[#C9D4E3] font-medium">
          <span>{title}</span>
          <span className="text-[#566378]" aria-hidden="true">·</span>
          <span className="text-[#7D8A9E] font-mono text-[11px]">{language}</span>
        </div>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs text-[#C9D4E3] hover:text-white bg-[#1C222E] border border-[#2D374B] rounded cursor-pointer whitespace-nowrap"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-[#4ADE80]" /> : <Copy className="w-3.5 h-3.5" />}
          {copied ? 'Copiato' : 'Copia codice'}
        </button>
      </div>
      <pre className="p-4 overflow-x-auto text-xs leading-relaxed font-mono text-[#D8E1EB]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export const BlueprintView: React.FC<BlueprintViewProps> = ({
  activeSection,
  onSelectSection,
  onJumpToPrototypeDemo,
  onNotify,
}) => {
  const [crateFilter, setCrateFilter] = useState<'Tutte' | RustCrateSpec['category']>('Tutte');
  const [crateSearch, setCrateSearch] = useState('');
  const [checkedCitrixIds, setCheckedCitrixIds] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem('micaterm_citrix_checklist');
      return saved ? JSON.parse(saved) : { 'ctx-gpu': true, 'ctx-webview2': true };
    } catch {
      return { 'ctx-gpu': true, 'ctx-webview2': true };
    }
  });

  const toggleCitrixCheck = (id: string) => {
    setCheckedCitrixIds((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        localStorage.setItem('micaterm_citrix_checklist', JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const filteredCrates = useMemo(() => {
    const q = crateSearch.trim().toLowerCase();
    return RUST_CRATES.filter((c) => {
      const matchCat = crateFilter === 'Tutte' || c.category === crateFilter;
      const matchQ =
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.purpose.toLowerCase().includes(q) ||
        c.citrixNote.toLowerCase().includes(q);
      return matchCat && matchQ;
    });
  }, [crateFilter, crateSearch]);

  const completedCitrixCount = CITRIX_CHECKLIST.filter((i) => checkedCitrixIds[i.id]).length;

  const handleExportMarkdown = () => {
    const md = buildBlueprintMarkdown();
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Connsole-Blueprint-Windows-Rust-Tauri.md';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify('Specifica architetturale scaricata in Markdown (.md).');
  };

  return (
    <div className="flex flex-1 min-h-0 bg-[#0D1016]">
      {/* Blueprint Index Sidebar */}
      <aside className="w-[272px] shrink-0 bg-[#151922] border-r border-[#262E3D] flex flex-col justify-between min-h-0">
        <div className="p-4 space-y-4 overflow-y-auto">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-md overflow-hidden border border-[#30405A] bg-[#12161F] shrink-0 flex items-center justify-center">
              <img
                src={appLogo}
                alt="Logo Connsole"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover scale-[1.28]"
              />
            </span>
            <div className="min-w-0 space-y-0.5">
              <h2 className="text-sm font-semibold text-[#E6EDF3] truncate">
                Connsole · Blueprint
              </h2>
              <p className="text-[11px] text-[#8B98AD] truncate">
                Rust + Tauri v2 · ConPTY · RDSH
              </p>
            </div>
          </div>

          <nav className="space-y-1">
            {SECTIONS.map((sec) => {
              const active = activeSection === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => onSelectSection(sec.id)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded text-left text-xs transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#1C222E] text-[#4CC2FF] font-medium border border-[#2D374B]'
                      : 'text-[#9AA7BC] hover:text-[#E6EDF3] hover:bg-[#1A202B] border border-transparent'
                  }`}
                >
                  <span className="font-mono text-[11px] text-[#6E7C91] tabular-nums">
                    {sec.index}
                  </span>
                  <span className="truncate">{sec.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-[#262E3D] space-y-2 shrink-0">
          <button
            type="button"
            onClick={handleExportMarkdown}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 bg-[#4CC2FF] hover:bg-[#70D0FF] text-[#0D1016] font-semibold text-xs rounded cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Esporta Specifica (.md)
          </button>
        </div>
      </aside>

      {/* Blueprint Main Content */}
      <main className="flex-1 min-w-0 overflow-y-auto px-8 py-8">
        <div className="max-w-4xl mx-auto space-y-8">
          {/* SECTION 01: SYSTEM ARCHITECTURE */}
          {activeSection === 'architecture' && (
            <section className="space-y-6">
              <div className="space-y-2 border-b border-[#262E3D] pb-5">
                <div className="text-xs text-[#8B98AD]">
                  01 · Architettura di Sistema · Target Windows 11 &amp; Windows Server RDSH
                </div>
                <h1 className="text-2xl font-bold text-[#E6EDF3]">
                  Core nativo Rust + Tauri v2 per client terminale all-in-one
                </h1>
                <p className="text-sm text-[#9AA7BC] leading-relaxed">
                  Connsole separa il motore di rete e pseudo-terminale (scritto in Rust su runtime asincrono Tokio) dal livello di presentazione (WebView2 + React + xterm.js). Questa scelta riduce l&apos;impronta RAM a ~35–55 MB per istanza — un fattore decisivo rispetto a Electron quando si aprono decine di sessioni o si esegue l&apos;app su farm Citrix multi-utente.
                </p>
              </div>

              <div className="border border-[#262E3D] rounded-md bg-[#0A0D12] p-5 overflow-x-auto">
                <pre className="font-mono text-xs leading-relaxed text-[#C9D4E3]">
{`┌───────────────────────────────────────────────────────────────────────────┐
│         Windows 11 Desktop  /  Citrix VDA Seamless Session (RDSH)         │
├───────────────────────────────────────────────────────────────────────────┤
│  Frontend WebView2 (LocalAppData isolato per utente, Machine-Wide)        │
│  ┌────────────────────┐  ┌─────────────────────────────────────────────┐  │
│  │ Session Tree &     │  │ xterm.js v5 (Renderer Adattivo)             │  │
│  │ SFTP File Browser  │  │ • Desktop: WebGL 60fps + Mica               │  │
│  │ • OSC 7 Sync       │  │ • Citrix/RDSH: Canvas/DOM 30fps + Solid UI  │  │
│  │ • Async \\\\Client\\$ │  │ • TrueColor 24-bit · Mouse SGR · OSC 52     │  │
│  └─────────┬──────────┘  └──────────────────────┬──────────────────────┘  │
│            │ invoke() (CRUD, SFTP, Resize)      │ IPC Binary Channel      │
├────────────┼────────────────────────────────────┼─────────────────────────┤
│  Rust Core Runtime (tokio async · Local\\<SessionId> Mutex · GPO Policy)   │
│  ┌─────────────────┐  ┌──────────────────────────┐  ┌──────────────────┐  │
│  │ Session & Vault │  │ Connection Multiplexer   │  │ Local PTY & OS   │  │
│  │ • SQLite (UPM   │  │ • russh (SSHv2 PTY +     │  │ • ConPTY Engine  │  │
│  │   Journal Safe) │  │   COLORTERM=truecolor)   │  │   (pwsh / WSL2)  │  │
│  │ • Win Cred Mgr  │  │ • russh-sftp (Chunked)   │  │ • SM_REMOTESESS  │  │
│  │ • Portable Vault│  │ • Port Forward + RDSH    │  │ • Seamless Win32 │  │
│  │   (Argon2+AES)  │  │   Loopback Guard / VIP   │  │   Titlebar Mode  │  │
│  └─────────────────┘  └──────────────────────────┘  └──────────────────┘  │
└───────────────────────────────────────────────────────────────────────────┘`}
                </pre>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 bg-[#151922] border border-[#262E3D] rounded-md space-y-2">
                  <div className="text-sm font-semibold text-[#E6EDF3]">
                    Multiplexing SSH Reale
                  </div>
                  <p className="text-xs text-[#9AA7BC] leading-relaxed">
                    Una singola sessione TCP `russh` apre simultaneamente il canale shell PTY, il sottosistema SFTP sincronizzato e i canali di port forwarding senza richiedere una seconda autenticazione.
                  </p>
                </div>
                <div className="p-4 bg-[#151922] border border-[#262E3D] rounded-md space-y-2">
                  <div className="text-sm font-semibold text-[#E6EDF3]">
                    ConPTY Nativo Windows
                  </div>
                  <p className="text-xs text-[#9AA7BC] leading-relaxed">
                    Le shell locali (PowerShell 7, WSL2, CMD) usano la Pseudo Console nativa di Windows 10/11 e Windows Server 2019+, eliminando wrapper legacy come WinPTY.
                  </p>
                </div>
                <div className="p-4 bg-[#151922] border border-[#262E3D] rounded-md space-y-2">
                  <div className="text-sm font-semibold text-[#E6EDF3]">
                    Basso Consumo su VDA
                  </div>
                  <p className="text-xs text-[#9AA7BC] leading-relaxed">
                    Binario unico da ~12 MB condiviso in sola lettura in Program Files con profilo WebView2 isolato per sessione utente e renderer adattivo per ambienti Citrix senza vGPU.
                  </p>
                </div>
              </div>
            </section>
          )}

          {/* SECTION 02: TMUX & TEXTUAL TUI COMPATIBILITY */}
          {activeSection === 'tui-compat' && (
            <section className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#262E3D] pb-5">
                <div className="space-y-2 max-w-2xl">
                  <div className="text-xs text-[#8B98AD]">
                    02 · Motore PTY &amp; Emulazione Terminale · Full TUI Compliance
                  </div>
                  <h1 className="text-2xl font-bold text-[#E6EDF3]">
                    Supporto integrale per tmux e framework a widget CLI (Textual)
                  </h1>
                  <p className="text-sm text-[#9AA7BC] leading-relaxed">
                    Applicazioni come Python Textual, Ratatui, Bubble Tea e tmux richiedono emulazione Xterm completa: colori TrueColor a 24 bit, eventi mouse SGR, alternate screen buffer, resize SIGWINCH istantaneo e streaming binario privo di jitter.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onJumpToPrototypeDemo('tmux')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#1C222E] hover:bg-[#252E40] border border-[#2D374B] text-xs font-medium text-[#E6EDF3] rounded cursor-pointer whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-[#4CC2FF]" />
                    Prova demo tmux
                  </button>
                  <button
                    type="button"
                    onClick={() => onJumpToPrototypeDemo('textual')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#4CC2FF] hover:bg-[#70D0FF] text-xs font-semibold text-[#0D1016] rounded cursor-pointer whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Prova demo Textual
                  </button>
                </div>
              </div>

              <div className="border border-[#262E3D] rounded-md overflow-hidden bg-[#151922]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#11151D] border-b border-[#262E3D] text-[#8B98AD]">
                      <th className="py-2.5 px-4 font-medium">Requisito TUI</th>
                      <th className="py-2.5 px-4 font-medium">Sequenza / Protocollo</th>
                      <th className="py-2.5 px-4 font-medium">Implementazione Connsole</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#222A38]">
                    {TUI_CAPABILITIES.map((row) => (
                      <tr key={row.capability} className="hover:bg-[#19202D]">
                        <td className="py-3 px-4 align-top">
                          <div className="font-medium text-[#E6EDF3]">{row.capability}</div>
                          <div className="text-[11px] text-[#7D8A9E] mt-0.5">{row.requiredBy}</div>
                        </td>
                        <td className="py-3 px-4 align-top font-mono text-[11px] text-[#7DD3FC]">
                          {row.sequence}
                        </td>
                        <td className="py-3 px-4 align-top text-[#C9D4E3] leading-relaxed">
                          {row.implementation}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="p-4 bg-[#151922] border border-[#262E3D] rounded-md space-y-2">
                <div className="text-sm font-semibold text-[#E6EDF3]">
                  Regola d&apos;oro per le scorciatoie da tastiera e SFTP in TUI
                </div>
                <p className="text-xs text-[#9AA7BC] leading-relaxed">
                  Tutte le scorciatoie di Connsole (nuova tab, split, copia/incolla, multi-exec) vanno confinate al prefisso <span className="font-mono text-[#E6EDF3]">Ctrl+Shift+*</span>. In questo modo <span className="font-mono text-[#E6EDF3]">Ctrl+B</span> (prefisso tmux), <span className="font-mono text-[#E6EDF3]">Alt+Frecce</span>, <span className="font-mono text-[#E6EDF3]">Tab</span>, <span className="font-mono text-[#E6EDF3]">Esc</span> e <span className="font-mono text-[#E6EDF3]">F1–F12</span> raggiungono intatti il processo remoto. Inoltre, quando il buffer entra in Alternate Screen (<span className="font-mono text-[#E6EDF3]">?1049h</span>), la sincronizzazione automatica SFTP si mette in pausa in modo trasparente.
                </p>
              </div>

              <CodeBlock
                title="Negoziazione PTY russh + Streaming Binario Tauri v2"
                language="Rust"
                code={CODE_SNIPPETS.rustPtyAndTui}
                onNotify={onNotify}
              />
            </section>
          )}

          {/* SECTION 03: CITRIX & TERMINAL SERVER (RDSH) */}
          {activeSection === 'citrix-rdsh' && (
            <section className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#262E3D] pb-5">
                <div className="space-y-2 max-w-2xl">
                  <div className="text-xs text-[#8B98AD]">
                    03 · Deployment Enterprise · Citrix Virtual Apps / Windows Server RDSH
                  </div>
                  <h1 className="text-2xl font-bold text-[#E6EDF3]">
                    Peculiarità tecniche per Terminal Server Citrix multi-utente
                  </h1>
                  <p className="text-sm text-[#9AA7BC] leading-relaxed">
                    Esporre un&apos;app Rust + Tauri v2 tramite Citrix Virtual Apps introduce vincoli critici su GPU, banda grafica ICA/HDX, profili roaming UPM/FSLogix e condivisione dello stack TCP/IP tra utenti sullo stesso VDA.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onJumpToPrototypeDemo('citrix')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#4CC2FF] hover:bg-[#70D0FF] text-xs font-semibold text-[#0D1016] rounded cursor-pointer whitespace-nowrap shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Attiva Modalità Citrix nel Prototipo
                </button>
              </div>

              {/* Interactive Golden Image Readiness Checklist */}
              <div className="border border-[#262E3D] rounded-md bg-[#151922] overflow-hidden">
                <div className="flex items-center justify-between px-4 py-3 bg-[#11151D] border-b border-[#262E3D]">
                  <div className="text-xs font-semibold text-[#E6EDF3]">
                    Checklist di predisposizione Golden Image &amp; Runtime Citrix
                  </div>
                  <div className="text-xs font-mono text-[#8B98AD] tabular-nums">
                    {completedCitrixCount} / {CITRIX_CHECKLIST.length} verificati
                  </div>
                </div>
                <div className="divide-y divide-[#222A38]">
                  {CITRIX_CHECKLIST.map((item) => {
                    const checked = !!checkedCitrixIds[item.id];
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => toggleCitrixCheck(item.id)}
                        className="w-full flex items-start gap-3 px-4 py-3.5 text-left hover:bg-[#19202D] cursor-pointer"
                      >
                        <span className="mt-0.5 text-[#4CC2FF] shrink-0">
                          {checked ? (
                            <CheckSquare className="w-4 h-4" />
                          ) : (
                            <Square className="w-4 h-4 text-[#6E7C91]" />
                          )}
                        </span>
                        <div className="flex-1 min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span
                              className={`font-semibold ${
                                checked ? 'text-[#8B98AD] line-through' : 'text-[#E6EDF3]'
                              }`}
                            >
                              {item.title}
                            </span>
                            <span className="text-[#566378]" aria-hidden="true">·</span>
                            <span className="text-[#8B98AD]">{item.area}</span>
                            <span className="text-[#566378]" aria-hidden="true">·</span>
                            <span
                              className={
                                item.severity === 'Critico'
                                  ? 'text-[#F87171] font-medium'
                                  : item.severity === 'Alto'
                                    ? 'text-[#FBBF24] font-medium'
                                    : 'text-[#7DD3FC]'
                              }
                            >
                              {item.severity}
                            </span>
                          </div>
                          <p className="text-xs text-[#9AA7BC] leading-relaxed">
                            {item.detail}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <CodeBlock
                title="Rilevamento automatico RDSH / Citrix ICA in Rust"
                language="Rust"
                code={CODE_SNIPPETS.rustCitrixDetect}
                onNotify={onNotify}
              />

              <CodeBlock
                title="Bootstrap WebView2 multi-utente (%LOCALAPPDATA% & No-GPU)"
                language="Rust"
                code={CODE_SNIPPETS.citrixWebviewBootstrap}
                onNotify={onNotify}
              />
            </section>
          )}

          {/* SECTION 04: RUST CRATES MATRIX */}
          {activeSection === 'crates' && (
            <section className="space-y-6">
              <div className="space-y-2 border-b border-[#262E3D] pb-5">
                <div className="text-xs text-[#8B98AD]">
                  04 · Dipendenze &amp; Librerie · Stack Rust + Tauri v2
                </div>
                <h1 className="text-2xl font-bold text-[#E6EDF3]">
                  Matrice dei Crate Rust e librerie Frontend consigliate
                </h1>
                <p className="text-sm text-[#9AA7BC]">
                  Filtra per sottosistema per esaminare il ruolo di ciascun crate e le considerazioni specifiche per l&apos;esecuzione su Terminal Server Citrix.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1 p-1 bg-[#151922] border border-[#262E3D] rounded-md">
                  {CRATE_CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCrateFilter(cat)}
                      className={`px-2.5 py-1 text-xs rounded cursor-pointer whitespace-nowrap ${
                        crateFilter === cat
                          ? 'bg-[#1C222E] text-[#4CC2FF] font-medium'
                          : 'text-[#8B98AD] hover:text-[#E6EDF3]'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                <div className="relative w-64">
                  <Search className="w-3.5 h-3.5 text-[#6E7C91] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={crateSearch}
                    onChange={(e) => setCrateSearch(e.target.value)}
                    placeholder="Cerca crate o funzione..."
                    className="w-full pl-8 pr-3 py-1.5 bg-[#151922] border border-[#262E3D] rounded text-xs text-[#E6EDF3] placeholder-[#6E7C91]"
                  />
                </div>
              </div>

              <div className="border border-[#262E3D] rounded-md overflow-hidden bg-[#151922]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#11151D] border-b border-[#262E3D] text-[#8B98AD]">
                      <th className="py-2.5 px-4 font-medium">Crate / Pacchetto</th>
                      <th className="py-2.5 px-4 font-medium">Categoria</th>
                      <th className="py-2.5 px-4 font-medium">Ruolo nel sistema</th>
                      <th className="py-2.5 px-4 font-medium">Nota Citrix / RDSH</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#222A38]">
                    {filteredCrates.map((cr) => (
                      <tr key={cr.name} className="hover:bg-[#19202D]">
                        <td className="py-3 px-4 align-top font-mono">
                          <div className="text-[#4CC2FF] font-medium">{cr.name}</div>
                          <div className="text-[11px] text-[#6E7C91] tabular-nums">{cr.version}</div>
                        </td>
                        <td className="py-3 px-4 align-top text-[#9AA7BC] whitespace-nowrap">
                          {cr.category}
                        </td>
                        <td className="py-3 px-4 align-top text-[#D8E1EB] leading-relaxed">
                          {cr.purpose}
                        </td>
                        <td className="py-3 px-4 align-top text-[#9AA7BC] leading-relaxed">
                          {cr.citrixNote}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* SECTION 05: TAURI IPC CONTRACTS */}
          {activeSection === 'ipc' && (
            <section className="space-y-6">
              <div className="space-y-2 border-b border-[#262E3D] pb-5">
                <div className="text-xs text-[#8B98AD]">
                  05 · Comunicazione Frontend-Backend · Zero-Copy Binary Stream
                </div>
                <h1 className="text-2xl font-bold text-[#E6EDF3]">
                  Contratti IPC Tauri v2 (`invoke` + `Channel&lt;Vec&lt;u8&gt;&gt;`)
                </h1>
                <p className="text-sm text-[#9AA7BC] leading-relaxed">
                  Per evitare colli di bottiglia durante l&apos;output ad alta frequenza (compilazioni, `cat` di log estesi o repaint Textual), lo stream PTY usa i nuovi Channel binari di Tauri v2 invece di `app.emit()` JSON.
                </p>
              </div>

              <div className="border border-[#262E3D] rounded-md overflow-hidden bg-[#151922]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#11151D] border-b border-[#262E3D] text-[#8B98AD]">
                      <th className="py-2.5 px-4 font-medium">Comando IPC</th>
                      <th className="py-2.5 px-4 font-medium">Direzione</th>
                      <th className="py-2.5 px-4 font-medium">Payload / Comportamento</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#222A38]">
                    {[
                      ['ssh_open_pty', 'Frontend -> Rust', 'Apre canale SSH PTY (xterm-256color + truecolor) e collega un Channel<Vec<u8>> dedicato.'],
                      ['pty_write_input', 'Frontend -> Rust', 'Inoltra battute tastiera, paste bracketed e sequenze Mouse SGR 1006 al canale PTY.'],
                      ['pty_resize', 'Frontend -> Rust', 'Invia (cols, rows) con debounce 40ms -> russh window_change() o ConPTY resize().'],
                      ['pty_broadcast_input', 'Frontend -> Rust', 'Modalità Multi-Exec: scrive lo stesso buffer in parallelo su tutti i paneId selezionati.'],
                      ['sftp_list / sftp_read / sftp_write', 'Frontend <-> Rust', 'Operazioni file asincrone su canale russh-sftp multiplexato, con progress Channel.'],
                      ['tunnel_start / tunnel_stop', 'Frontend -> Rust', 'Attiva TCP listener locale (con porta effimera/VIP in RDSH) e inoltra su direct-tcpip.'],
                    ].map(([cmd, dir, desc]) => (
                      <tr key={cmd} className="hover:bg-[#19202D]">
                        <td className="py-3 px-4 font-mono text-[#4CC2FF] whitespace-nowrap">{cmd}</td>
                        <td className="py-3 px-4 text-[#9AA7BC] whitespace-nowrap">{dir}</td>
                        <td className="py-3 px-4 text-[#D8E1EB]">{desc}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <CodeBlock
                title="Wrapper TypeScript IPC per Tauri v2"
                language="TypeScript"
                code={CODE_SNIPPETS.tauriIpcContract}
                onNotify={onNotify}
              />
            </section>
          )}

          {/* SECTION 06: SECURITY & CREDENTIAL VAULT */}
          {activeSection === 'security' && (
            <section className="space-y-6">
              <div className="space-y-2 border-b border-[#262E3D] pb-5">
                <div className="text-xs text-[#8B98AD]">
                  06 · Sicurezza &amp; Governance · Workstation vs Farm Citrix
                </div>
                <h1 className="text-2xl font-bold text-[#E6EDF3]">
                  Architettura credenziali, verifica host key e policy aziendali
                </h1>
                <p className="text-sm text-[#9AA7BC] leading-relaxed">
                  Connsole non memorizza mai password in chiaro nei file JSON o SQLite. Supporta due backend di segreti selezionabili per coprire sia workstation Windows 11 singole sia farm Citrix non persistenti.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-5 bg-[#151922] border border-[#262E3D] rounded-md space-y-2.5">
                  <div className="text-sm font-semibold text-[#E6EDF3]">
                    Modalità Locale: Windows Credential Manager (DPAPI)
                  </div>
                  <p className="text-xs text-[#9AA7BC] leading-relaxed">
                    Ideale per PC Windows 11 personali o aziendali persistenti. Le credenziali sono cifrate dal sistema operativo con la chiave utente Windows tramite crate <span className="font-mono text-[#E6EDF3]">keyring</span> e integrate con OpenSSH Agent / Pageant.
                  </p>
                  <div className="text-[11px] font-mono text-[#7D8A9E]">
                    Zero master password · Sblocco trasparente al login Windows
                  </div>
                </div>

                <div className="p-5 bg-[#151922] border border-[#262E3D] rounded-md space-y-2.5">
                  <div className="text-sm font-semibold text-[#E6EDF3]">
                    Modalità Citrix/FSLogix: Vault Portabile Cifrato
                  </div>
                  <p className="text-xs text-[#9AA7BC] leading-relaxed">
                    Indispensabile su farm VDA multi-server dove DPAPI locale non segue l&apos;utente. I segreti risiedono in <span className="font-mono text-[#E6EDF3]">%APPDATA%\Connsole\vault.bin</span> cifrati con <span className="font-mono text-[#E6EDF3]">Argon2id + AES-256-GCM</span>.
                  </p>
                  <div className="text-[11px] font-mono text-[#7D8A9E]">
                    Roaming sicuro UPM/FSLogix · Memoria azzerata con zeroize
                  </div>
                </div>
              </div>

              <div className="p-5 bg-[#151922] border border-[#262E3D] rounded-md space-y-3">
                <div className="text-sm font-semibold text-[#E6EDF3]">
                  Controlli di sicurezza enterprise (GPO / ProgramData)
                </div>
                <ul className="space-y-2 text-xs text-[#C9D4E3] list-disc pl-5">
                  <li>
                    <strong>Host Key Verification (TOFU / known_hosts)</strong>: verifica rigorosa fingerprint Ed25519/RSA con blocco esplicito in caso di mismatch MITM.
                  </li>
                  <li>
                    <strong>Policy Amministrativa Read-Only</strong>: file <span className="font-mono">C:\ProgramData\Connsole\policy.json</span> per forzare disattivazione port forwarding locale su server Citrix condivisi, bloccare OSC 52 o imporre timeout di blocco vault.
                  </li>
                  <li>
                    <strong>Tauri Capabilities granulari</strong>: nessun accesso arbitrario a filesystem o shell dal WebView2; ogni operazione passa attraverso comandi Rust validati.
                  </li>
                </ul>
              </div>
            </section>
          )}

          {/* SECTION 07: ROADMAP V1 */}
          {activeSection === 'roadmap' && (
            <section className="space-y-6">
              <div className="space-y-2 border-b border-[#262E3D] pb-5">
                <div className="text-xs text-[#8B98AD]">
                  07 · Piano di Implementazione · 12 Settimane verso la V1 Windows
                </div>
                <h1 className="text-2xl font-bold text-[#E6EDF3]">
                  Roadmap tecnica in 4 Milestone
                </h1>
                <p className="text-sm text-[#9AA7BC]">
                  Sequenza incrementale progettata per avere un terminale locale e SSH utilizzabile già alla settimana 6 e completare l&apos;hardening Citrix/RDSH nella fase finale.
                </p>
              </div>

              <div className="space-y-4">
                {ROADMAP_MILESTONES.map((m) => (
                  <div
                    key={m.phase}
                    className="p-5 bg-[#151922] border border-[#262E3D] rounded-md space-y-3"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[#E6EDF3]">
                        {m.phase}: {m.title}
                      </h3>
                      <span className="text-xs font-mono text-[#4CC2FF] tabular-nums">
                        {m.duration}
                      </span>
                    </div>
                    <ul className="space-y-1.5 text-xs text-[#C9D4E3] list-disc pl-5">
                      {m.deliverables.map((d) => (
                        <li key={d}>{d}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </main>
    </div>
  );
};
