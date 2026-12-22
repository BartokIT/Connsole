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
      <div className="w-full max-w-3xl h-[80vh] flex flex-col bg-[#151922] border border-[#354259] rounded-lg overflow-hidden">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-5 py-3.5 bg-[#10141C] border-b border-[#262E3D] shrink-0">
          <div className="space-y-0.5">
            <h2 className="text-base font-semibold text-white">
              Import / Export Sessioni YAML
            </h2>
            <p className="text-xs text-[#8B98AD]">
              Formato dichiarativo Git-friendly con gerarchia cartelle completa e nessuna password in chiaro.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#A8B5C8] hover:text-white hover:bg-[#1E2636] rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Mode Tabs */}
        <div className="flex items-center gap-2 px-5 pt-3 bg-[#0D1016] border-b border-[#2D384D] shrink-0">
          <button
            type="button"
            onClick={() => setTab('export')}
            className={`px-4 py-2 text-xs rounded-t-md border-t-2 border-x cursor-pointer whitespace-nowrap ${
              tab === 'export'
                ? 'bg-[#1D2535] border-t-[#4CC2FF] border-x-[#384660] text-white font-semibold -mb-px'
                : 'bg-[#121722] border-t-transparent border-x-transparent text-[#B4C0D3] hover:text-white mb-1'
            }`}
          >
            Esporta YAML ({folders.length} cartelle · {sessions.length} sessioni)
          </button>
          <button
            type="button"
            onClick={() => setTab('import')}
            className={`px-4 py-2 text-xs rounded-t-md border-t-2 border-x cursor-pointer whitespace-nowrap ${
              tab === 'import'
                ? 'bg-[#1D2535] border-t-[#4CC2FF] border-x-[#384660] text-white font-semibold -mb-px'
                : 'bg-[#121722] border-t-transparent border-x-transparent text-[#B4C0D3] hover:text-white mb-1'
            }`}
          >
            Importa YAML (.yaml / .yml)
          </button>
        </div>

        {/* TAB 1: EXPORT YAML */}
        {tab === 'export' ? (
          <div className="flex-1 flex flex-col min-h-0 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="text-xs text-[#9AA7BC]">
                Anteprima pronta per backup, versionamento Git o condivisione con il team.
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyYaml}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#1C2434] hover:bg-[#253045] border border-[#354259] text-xs font-medium text-[#E6EDF3] rounded cursor-pointer whitespace-nowrap"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-[#4ADE80]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copied ? 'Copiato' : 'Copia YAML'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadYaml}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#4CC2FF] hover:bg-[#70D0FF] text-[#0D1016] text-xs font-semibold rounded cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Scarica connsole-sessions.yaml
                </button>
              </div>
            </div>

            <pre className="flex-1 min-h-0 overflow-auto p-4 bg-[#0A0D12] border border-[#262E3D] rounded-md font-mono text-xs leading-relaxed text-[#D8E1EB]">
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
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#1C2434] hover:bg-[#253045] border border-[#354259] text-xs font-medium text-white rounded cursor-pointer whitespace-nowrap"
                >
                  <FileUp className="w-3.5 h-3.5 text-[#4CC2FF]" />
                  Carica file .yaml
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setImportText(SAMPLE_IMPORT_YAML);
                    setLoadedFileName('esempio-enterprise.yaml');
                  }}
                  className="px-2.5 py-1.5 text-xs text-[#9AA7BC] hover:text-[#4CC2FF] cursor-pointer whitespace-nowrap"
                >
                  Inserisci esempio YAML
                </button>
                {loadedFileName && (
                  <span className="text-xs font-mono text-[#7DD3FC] truncate max-w-[200px]">
                    {loadedFileName}
                  </span>
                )}
              </div>

              {/* Merge vs Replace segmented switch */}
              <div className="flex items-center gap-1 p-1 bg-[#0A0D13] border border-[#262E3D] rounded text-xs">
                <button
                  type="button"
                  onClick={() => setImportMode('merge')}
                  className={`px-2.5 py-1 rounded cursor-pointer whitespace-nowrap ${
                    importMode === 'merge'
                      ? 'bg-[#1D2535] text-white font-semibold border border-[#4CC2FF]/50'
                      : 'text-[#9AA7BC] hover:text-white border border-transparent'
                  }`}
                >
                  Unisci alle esistenti
                </button>
                <button
                  type="button"
                  onClick={() => setImportMode('replace')}
                  className={`px-2.5 py-1 rounded cursor-pointer whitespace-nowrap ${
                    importMode === 'replace'
                      ? 'bg-[#2A1C1E] text-[#FCA5A5] font-semibold border border-[#EF4444]/50'
                      : 'text-[#9AA7BC] hover:text-white border border-transparent'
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
              className="flex-1 min-h-0 w-full p-4 bg-[#0A0D12] border border-[#262E3D] rounded-md font-mono text-xs leading-relaxed text-[#E6EDF3] placeholder-[#566378] resize-none outline-none"
            />

            {/* Live YAML Validation Status & Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1 shrink-0">
              <div className="text-xs">
                {!parsePreview ? (
                  <span className="text-[#8B98AD]">
                    Supporta file esportati da Connsole o YAML manuali con <span className="font-mono text-[#C9D4E3]">folderPath</span>.
                  </span>
                ) : parsePreview.ok ? (
                  <span className="inline-flex items-center gap-1.5 text-[#4ADE80] font-medium">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    YAML valido: {parsePreview.folders.length} cartelle · {parsePreview.sessions.length} sessioni pronte ({importMode === 'merge' ? 'unione' : 'sostituzione'}).
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-[#F87171]">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    {parsePreview.error}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs text-[#A8B5C8] hover:text-white rounded cursor-pointer"
                >
                  Annulla
                </button>
                <button
                  type="button"
                  disabled={!parsePreview || !parsePreview.ok}
                  onClick={handleConfirmImport}
                  className="px-4 py-2 bg-[#4CC2FF] hover:bg-[#70D0FF] disabled:opacity-40 disabled:cursor-not-allowed text-[#0D1016] font-semibold text-xs rounded cursor-pointer whitespace-nowrap"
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
