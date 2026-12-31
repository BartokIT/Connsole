import React, { useEffect, useRef, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { tauriBridge } from '../lib/tauriBridge';
import { setVaultAsker } from '../lib/vaultUnlock';

const MIN_MASTER_LENGTH = 8;

interface VaultRequest {
  creating: boolean;
  resolve: (unlocked: boolean) => void;
}

/** Crea o sblocca il vault cifrato quando `ensureVaultUnlocked` lo richiede. */
export function VaultUnlockDialog({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const [request, setRequest] = useState<VaultRequest | null>(null);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setVaultAsker(
      (creating) => new Promise<boolean>((resolve) => setRequest({ creating, resolve })),
    );
    return () => setVaultAsker(null);
  }, []);

  useEffect(() => onOpenChange(request !== null), [request, onOpenChange]);

  // Il terminale che si sta aprendo prende il fuoco: senza questo la master password
  // verrebbe digitata lì
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!request) return;
    const keepFocus = () => {
      if (!dialogRef.current?.contains(document.activeElement)) inputRef.current?.focus();
    };
    keepFocus();
    document.addEventListener('focusin', keepFocus);
    return () => document.removeEventListener('focusin', keepFocus);
  }, [request]);

  if (!request) return null;
  const { creating } = request;

  const close = (unlocked: boolean) => {
    request.resolve(unlocked);
    setRequest(null);
    setPassword('');
    setConfirmation('');
    setError(null);
    setBusy(false);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating && password.length < MIN_MASTER_LENGTH) {
      setError(`La master password deve avere almeno ${MIN_MASTER_LENGTH} caratteri.`);
      return;
    }
    if (creating && password !== confirmation) {
      setError('Le due password non coincidono.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await tauriBridge.vaultUnlockPortable(password);
      close(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  const inputClass =
    'w-full px-3 py-2 bg-[#0D1016] border border-[#262E3D] rounded text-[#E6EDF3] focus:border-[#4CC2FF] outline-none';
  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="vault-title"
      // Il secondo clic di un doppio clic su una sessione non deve togliere il fuoco al campo
      onMouseDown={(e) => {
        if (!(e.target as HTMLElement).closest('input, button')) e.preventDefault();
      }}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
    >
      <form
        onSubmit={submit}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !busy) close(false);
        }}
        className="w-full max-w-md bg-[#151922] border border-[#2D374B] rounded-lg shadow-2xl overflow-hidden text-xs text-[#E6EDF3]"
      >
        <div className="flex items-center gap-2.5 px-5 py-3.5 bg-[#11151D] border-b border-[#262E3D]">
          <KeyRound className="w-4 h-4 text-[#4CC2FF] shrink-0" />
          <h3 id="vault-title" className="text-sm font-semibold">
            {creating ? 'Crea il vault cifrato' : 'Sblocca il vault cifrato'}
          </h3>
        </div>

        <div className="p-5 space-y-3 leading-relaxed text-[#CBD5E1]">
          <p>
            {creating
              ? 'Scegli una master password: protegge le password delle sessioni salvate nel vault. Non è recuperabile: se la dimentichi, dovrai reinserirle.'
              : 'Inserisci la master password. Il vault resta sbloccato fino alla chiusura di Connsole.'}
          </p>
          <label className="block space-y-1.5">
            <span className="text-[#9AA7BC] font-medium">Master password</span>
            <input
              type="password"
              ref={inputRef}
              autoFocus
              autoComplete="off"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={inputClass}
            />
          </label>
          {creating && (
            <label className="block space-y-1.5">
              <span className="text-[#9AA7BC] font-medium">Ripeti la master password</span>
              <input
                type="password"
                autoComplete="off"
                value={confirmation}
                onChange={(e) => setConfirmation(e.target.value)}
                className={inputClass}
              />
            </label>
          )}
          {error && (
            <p role="alert" className="text-[#FCA5A5]">
              {error}
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3 bg-[#11151D] border-t border-[#262E3D]">
          <button
            type="button"
            disabled={busy}
            onClick={() => close(false)}
            className="px-3.5 py-2 bg-[#1C222E] hover:bg-[#262F40] border border-[#2D374B] font-medium rounded cursor-pointer disabled:opacity-50"
          >
            Annulla
          </button>
          <button
            type="submit"
            disabled={busy || !password}
            className="px-3.5 py-2 bg-[#4CC2FF] hover:bg-[#7DD3FF] text-[#0D1016] font-semibold rounded cursor-pointer disabled:opacity-50"
          >
            {creating ? 'Crea vault' : 'Sblocca'}
          </button>
        </div>
      </form>
    </div>
  );
}
