import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  Home,
  Link2,
} from 'lucide-react';
import { SessionFolder, SshTunnel } from '../types';
import { TERMINAL_THEMES } from '../data/terminalThemes';
import { getFolderPath } from '../utils/folderTree';

interface FolderTreePickerProps {
  label: string;
  value: string;
  onChange: (folderId: string) => void;
  folders: SessionFolder[];
  tunnels: SshTunnel[];
  rootLabel: string;
  excludedFolderIds?: Set<string>;
  maxHeightClass?: string;
}

export const FolderTreePicker: React.FC<FolderTreePickerProps> = ({
  label,
  value,
  onChange,
  folders,
  tunnels,
  rootLabel,
  excludedFolderIds,
  maxHeightClass = 'max-h-36',
}) => {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const visibleFolders = useMemo(
    () =>
      excludedFolderIds
        ? folders.filter((f) => !excludedFolderIds.has(f.id))
        : folders,
    [folders, excludedFolderIds]
  );

  const selectedPath = useMemo(() => {
    if (!value) return rootLabel;
    return getFolderPath(value, folders);
  }, [value, folders, rootLabel]);

  const renderBranch = (parentId: string | null): React.ReactNode => {
    const children = visibleFolders
      .filter((f) => f.parentId === parentId)
      .sort((a, b) => a.name.localeCompare(b.name, 'it'));

    if (children.length === 0) return null;

    return children.map((folder) => {
      const hasChildren = visibleFolders.some((f) => f.parentId === folder.id);
      const isCollapsed = !!collapsed[folder.id];
      const isSelected = value === folder.id;
      const explicitTheme = folder.colorScheme
        ? TERMINAL_THEMES[folder.colorScheme]
        : null;
      const explicitTunnel =
        folder.autoTunnelId && folder.autoTunnelId !== 'none'
          ? tunnels.find((t) => t.id === folder.autoTunnelId) || null
          : null;

      return (
        <div key={folder.id} className="space-y-0.5">
          <div
            className={`flex items-center gap-1 px-1.5 py-1 rounded border transition-colors ${
              isSelected
                ? 'bg-[#1D2535] border-[#4CC2FF]/55 text-white font-medium'
                : 'border-transparent text-[#C9D4E3] hover:bg-[#161C28] hover:text-white'
            }`}
          >
            {hasChildren ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setCollapsed((prev) => ({
                    ...prev,
                    [folder.id]: !prev[folder.id],
                  }));
                }}
                aria-label={isCollapsed ? 'Espandi cartella' : 'Comprimi cartella'}
                className="p-0.5 text-[#7D8A9E] hover:text-white rounded cursor-pointer shrink-0"
              >
                {isCollapsed ? (
                  <ChevronRight className="w-3 h-3" />
                ) : (
                  <ChevronDown className="w-3 h-3" />
                )}
              </button>
            ) : (
              <span className="w-4 shrink-0" aria-hidden="true" />
            )}

            <button
              type="button"
              onClick={() => onChange(folder.id)}
              className="flex-1 min-w-0 flex items-center gap-1.5 text-left cursor-pointer"
            >
              {isSelected || (hasChildren && !isCollapsed) ? (
                <FolderOpen className="w-3.5 h-3.5 text-[#4CC2FF] shrink-0" />
              ) : (
                <Folder className="w-3.5 h-3.5 text-[#8B98AD] shrink-0" />
              )}
              <span className="truncate">{folder.name}</span>

              {explicitTheme && (
                <span
                  title={`Tema: ${explicitTheme.name}`}
                  className={`w-2 h-2 rounded-xs shrink-0 ${explicitTheme.swatchClasses[1]}`}
                />
              )}
              {explicitTunnel && (
                <span title={`Tunnel automatico: ${explicitTunnel.name}`} className="shrink-0">
                  <Link2 className="w-3 h-3 text-[#FBBF24]" />
                </span>
              )}
            </button>

            {isSelected && (
              <Check className="w-3.5 h-3.5 text-[#4CC2FF] shrink-0 mr-0.5" />
            )}
          </div>

          {hasChildren && !isCollapsed && (
            <div className="ml-3.5 pl-2 border-l border-[#253044] space-y-0.5">
              {renderBranch(folder.id)}
            </div>
          )}
        </div>
      );
    });
  };

  const isRootSelected = value === '';

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[#9AA7BC] font-medium">{label}</span>
        <span className="text-[11px] font-mono text-[#7D8A9E] truncate max-w-[60%]">
          {selectedPath}
        </span>
      </div>

      <div
        role="tree"
        aria-label={label}
        className={`p-1.5 bg-[#0D1016] border border-[#262E3D] rounded overflow-y-auto space-y-0.5 ${maxHeightClass}`}
      >
        <button
          type="button"
          onClick={() => onChange('')}
          className={`w-full flex items-center justify-between gap-2 px-2 py-1 rounded border text-left transition-colors cursor-pointer ${
            isRootSelected
              ? 'bg-[#1D2535] border-[#4CC2FF]/55 text-white font-medium'
              : 'border-transparent text-[#9AA7BC] hover:bg-[#161C28] hover:text-white'
          }`}
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <Home className="w-3.5 h-3.5 text-[#8B98AD] shrink-0" />
            <span className="truncate">{rootLabel}</span>
          </span>
          {isRootSelected && <Check className="w-3.5 h-3.5 text-[#4CC2FF] shrink-0" />}
        </button>

        {visibleFolders.length > 0 && (
          <div className="pt-0.5 space-y-0.5">{renderBranch(null)}</div>
        )}
      </div>
    </div>
  );
};
