import { tauriBridge } from './tauriBridge';

/** Chiede la master password all'utente; `false` se annulla. */
type VaultAsker = (creating: boolean) => Promise<boolean>;

let asker: VaultAsker | null = null;
let pending: Promise<boolean> | null = null;

/** Registrata da `VaultUnlockDialog`, l'unica finestra che chiede la master password. */
export function setVaultAsker(next: VaultAsker | null): void {
  asker = next;
}

/**
 * Sblocca il vault portabile se serve, chiedendo la master password. Più richieste insieme
 * (es. più schede che si collegano) condividono la stessa finestra.
 *
 * `create`: se il vault non esiste ancora lo si crea; altrimenti è un errore, perché non
 * può contenere la password cercata.
 */
export async function ensureVaultUnlocked({ create }: { create: boolean }): Promise<boolean> {
  const status = await tauriBridge.vaultStatus();
  if (!status.allowPortableVault) {
    throw new Error('Vault cifrato disabilitato dalla policy aziendale.');
  }
  if (status.portableVaultUnlocked) return true;
  if (!status.portableVaultExists && !create) {
    throw new Error(
      'Il vault cifrato non è ancora stato creato: modifica la sessione e inserisci la password da salvare.',
    );
  }
  if (!asker) throw new Error('Finestra del vault non disponibile.');
  pending ??= asker(!status.portableVaultExists).finally(() => {
    pending = null;
  });
  return pending;
}
