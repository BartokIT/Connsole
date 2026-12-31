import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileUp,
  X,
} from 'lucide-react';
import { SessionFolder, SessionProfile } from '../types';
import {
  exportSessionsToYaml,
  parseSessionsYaml,
} from '../utils/sessionYaml';

interface SessionsYamlModalProps {
  open: boolean;
  initialTab: 'export' | 'import';
  folders: SessionFolder[];
  sessions: SessionProfile[];
  onClose: () => void;
  onImportConfirm: (
    folders: SessionFolder[],
    sessions: SessionProfile[],
    mode: 'merge' | 'replace'
  ) => void;
  onNotify: (msg: string) => void;
}

const SAMPLE_IMPORT_YAML = `# Esempio YAML Connsole (puoi definire anche solo folderPath)
version: 1
app: Connsole
folders:
  - id: fld-clienti
    name: Clienti Enterprise
    parentId: null
  - id: fld-clienti-fin
    name: Banking Core
    parentId: fld-clienti
sessions:
  - name: fin-bastion-mi-01
    folderId: fld-clienti-fin
    protocol: ssh
    host: 10.88.12.40
    port: 22
    username: opsbank
    authMethod: portable-vault
    defaultPath: /opt/services
    trueColor: true
    osc52Clipboard: true
`;

export const SessionsYamlModal: React.FC<SessionsYamlModalProps> = ({
  open,
  initialTab,
  folders,
  sessions,
  onClose,
  onImportConfirm,
  onNotify,
}) => {
  const [tab, setTab] = useState<'export' | 'import'>(initialTab);
  const [importText, setImportText] = useState('');
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [copied, setCopied] = useState(false);
  const [loadedFileName, setLoadedFileName] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setLoadedFileName(null);
      setCopied(false);
    }
  }, [open, initialTab]);

  const exportedYaml = useMemo(
    () => (open ? exportSessionsToYaml(folders, sessions) : ''),
    [open, folders, sessions]
  );

  const parsePreview = useMemo(() => {
    if (!importText.trim()) return null;
    return parseSessionsYaml(importText);
  }, [importText]);

  if (!open) return null;

  const handleDownloadYaml = () => {
    const blob = new Blob([exportedYaml], {
      type: 'application/x-yaml;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'connsole-sessions.yaml';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify('File connsole-sessions.yaml esportato.');
  };

  const handleCopyYaml = () => {
    navigator.clipboard?.writeText(exportedYaml).catch(() => {});
    setCopied(true);
    onNotify('YAML sessioni copiato negli appunti.');
    setTimeout(() => setCopied(false), 1800);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      setImportText(content);
      setLoadedFileName(file.name);
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handleConfirmImport = () => {
    if (!parsePreview || !parsePreview.ok) return;
    onImportConfirm(parsePreview.folders, parsePreview.sessions, importMode);
    setImportText('');
    setLoadedFileName(null);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-3xl h-[80vh] flex flex-col bg-surface border border-line rounded-lg overflow-hidden">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-5 py-3.5 bg-surface border-b border-hairline shrink-0">
          <div className="space-y-0.5">
            <h2 className="text-base font-semibold text-strong">
              Import / Export Sessioni YAML
            </h2>
            <p className="text-xs text-subtle">
              Formato dichiarativo Git-friendly con gerarchia cartelle completa e nessuna password in chiaro.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-muted hover:text-strong hover:bg-hover rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Mode Tabs */}
        <div className="flex items-center gap-2 px-5 pt-3 bg-canvas border-b border-line shrink-0">
          <button
            type="button"
            onClick={() => setTab('export')}
            className={`px-4 py-2 text-xs rounded-t-md border-t-2 border-x cursor-pointer whitespace-nowrap ${
              tab === 'export'
                ? 'bg-hover border-t-accent border-x-line text-strong font-semibold -mb-px'
                : 'bg-surface border-t-transparent border-x-transparent text-muted hover:text-strong mb-1'
            }`}
          >
            Esporta YAML ({folders.length} cartelle · {sessions.length} sessioni)
          </button>
          <button
            type="button"
            onClick={() => setTab('import')}
            className={`px-4 py-2 text-xs rounded-t-md border-t-2 border-x cursor-pointer whitespace-nowrap ${
              tab === 'import'
                ? 'bg-hover border-t-accent border-x-line text-strong font-semibold -mb-px'
                : 'bg-surface border-t-transparent border-x-transparent text-muted hover:text-strong mb-1'
            }`}
          >
            Importa YAML (.yaml / .yml)
          </button>
        </div>

        {/* TAB 1: EXPORT YAML */}
        {tab === 'export' ? (
          <div className="flex-1 flex flex-col min-h-0 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="text-xs text-muted">
                Anteprima pronta per backup, versionamento Git o condivisione con il team.
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyYaml}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-hover hover:bg-selected border border-line text-xs font-medium text-strong rounded cursor-pointer whitespace-nowrap"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-success" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copied ? 'Copiato' : 'Copia YAML'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadYaml}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-accent hover:bg-accent-strong text-on-accent text-xs font-semibold rounded cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Scarica connsole-sessions.yaml
                </button>
              </div>
            </div>

            <pre className="flex-1 min-h-0 overflow-auto p-4 bg-terminal border border-hairline rounded-md font-mono text-xs leading-relaxed text-fg">
              <code>{exportedYaml}</code>
            </pre>
          </div>
        ) : (
          /* TAB 2: IMPORT YAML */
          <div className="flex-1 flex flex-col min-h-0 p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".yaml,.yml,text/yaml,text/plain"
                  onChange={handleFileUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-hover hover:bg-selected border border-line text-xs font-medium text-strong rounded cursor-pointer whitespace-nowrap"
                >
                  <FileUp className="w-3.5 h-3.5 text-accent" />
                  Carica file .yaml
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setImportText(SAMPLE_IMPORT_YAML);
                    setLoadedFileName('esempio-enterprise.yaml');
                  }}
                  className="px-2.5 py-1.5 text-xs text-muted hover:text-accent cursor-pointer whitespace-nowrap"
                >
                  Inserisci esempio YAML
                </button>
                {loadedFileName && (
                  <span className="text-xs font-mono text-info truncate max-w-[200px]">
                    {loadedFileName}
                  </span>
                )}
              </div>

              {/* Merge vs Replace segmented switch */}
              <div className="flex items-center gap-1 p-1 bg-terminal border border-hairline rounded text-xs">
                <button
                  type="button"
                  onClick={() => setImportMode('merge')}
                  className={`px-2.5 py-1 rounded cursor-pointer whitespace-nowrap ${
                    importMode === 'merge'
                      ? 'bg-hover text-strong font-semibold border border-accent/50'
                      : 'text-muted hover:text-strong border border-transparent'
                  }`}
                >
                  Unisci alle esistenti
                </button>
                <button
                  type="button"
                  onClick={() => setImportMode('replace')}
                  className={`px-2.5 py-1 rounded cursor-pointer whitespace-nowrap ${
                    importMode === 'replace'
                      ? 'bg-danger-soft text-danger font-semibold border border-danger/50'
                      : 'text-muted hover:text-strong border border-transparent'
                  }`}
                >
                  Sostituisci tutto
                </button>
              </div>
            </div>

            <textarea
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              spellCheck={false}
              placeholder="Carica un file .yaml oppure incolla qui la configurazione YAML delle cartelle e sessioni..."
              className="flex-1 min-h-0 w-full p-4 bg-terminal border border-hairline rounded-md font-mono text-xs leading-relaxed text-strong placeholder-faint resize-none outline-none"
            />

            {/* Live YAML Validation Status & Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1 shrink-0">
              <div className="text-xs">
                {!parsePreview ? (
                  <span className="text-subtle">
                    Supporta file esportati da Connsole o YAML manuali con <span className="font-mono text-soft">folderPath</span>.
                  </span>
                ) : parsePreview.ok ? (
                  <span className="inline-flex items-center gap-1.5 text-success font-medium">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    YAML valido: {parsePreview.folders.length} cartelle · {parsePreview.sessions.length} sessioni pronte ({importMode === 'merge' ? 'unione' : 'sostituzione'}).
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-danger">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    {parsePreview.error}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs text-muted hover:text-strong rounded cursor-pointer"
                >
                  Annulla
                </button>
                <button
                  type="button"
                  disabled={!parsePreview || !parsePreview.ok}
                  onClick={handleConfirmImport}
                  className="px-4 py-2 bg-accent hover:bg-accent-strong disabled:opacity-40 disabled:cursor-not-allowed text-on-accent font-semibold text-xs rounded cursor-pointer whitespace-nowrap"
                >
                  Importa sessioni
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
