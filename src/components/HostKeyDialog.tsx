import { AlertTriangle, ShieldQuestion } from 'lucide-react';

/** Chiave host che il backend non accetta senza conferma: di un server nuovo, o cambiata. */
export interface HostKeyQuestion {
  kind: 'new' | 'changed';
  host: string;
  port: number;
  line: string;
  fingerprint: string;
  isBastion: boolean;
}

/** Riconosce negli errori SSH `HOST_KEY_NEW|host|porta|riga|impronta` e `HOST_KEY_CHANGED|…`. */
export function parseHostKeyError(msg: string): HostKeyQuestion | null {
  const match = /HOST_KEY_(NEW|CHANGED)\|/.exec(msg);
  if (!match) return null;
  const parts = msg.slice(match.index).split('|');
  if (parts.length < 5) return null;
  return {
    kind: match[1] === 'NEW' ? 'new' : 'changed',
    host: parts[1],
    port: Number(parts[2]) || 22,
    line: parts[3],
    fingerprint: parts.slice(4).join('|').trim(),
    isBastion: msg.slice(0, match.index).toLowerCase().includes('bastion'),
  };
}

export function HostKeyDialog({
  question,
  onAnswer,
}: {
  question: HostKeyQuestion;
  onAnswer: (accept: boolean) => void;
}) {
  const isNew = question.kind === 'new';
  const Icon = isNew ? ShieldQuestion : AlertTriangle;
  const server = (
    <span className="font-mono font-semibold text-white">
      {question.host}:{question.port}
    </span>
  );
  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
    >
      <div className="w-full max-w-lg bg-[#151922] border border-[#F59E0B]/60 rounded-lg shadow-2xl overflow-hidden text-xs text-[#E6EDF3]">
        <div className="flex items-center gap-2.5 px-5 py-3.5 bg-[#211A10] border-b border-[#F59E0B]/35">
          <Icon className="w-4 h-4 text-[#FBBF24] shrink-0" />
          <h3 className="text-sm font-semibold text-[#FDE68A]">
            {isNew ? 'Server SSH sconosciuto' : 'Chiave host SSH modificata'}
            {question.isBastion ? ' (Bastion)' : ''}
          </h3>
        </div>

        <div className="p-5 space-y-3 leading-relaxed text-[#CBD5E1]">
          {isNew ? (
            <p>
              È la prima connessione a {server}: la sua chiave non è ancora in{' '}
              <span className="font-mono text-[#9AA7BC]">~/.ssh/known_hosts</span>.
            </p>
          ) : (
            <p>
              La chiave del server {server} non corrisponde a quella salvata in{' '}
              <span className="font-mono text-[#9AA7BC]">~/.ssh/known_hosts</span> (riga{' '}
              {question.line}).
            </p>
          )}
          <div className="p-2.5 bg-[#0D1016] border border-[#262E3D] rounded font-mono text-[11px] space-y-1">
            <div className="text-[#8B98AD]">
              {isNew ? 'Fingerprint SHA-256:' : 'Nuovo fingerprint SHA-256:'}
            </div>
            <div className="text-[#4CC2FF] break-all">{question.fingerprint}</div>
          </div>
          <p className="text-[11px] text-[#9AA7BC]">
            {isNew
              ? "Se puoi, confronta l'impronta con quella comunicata da chi gestisce il server. Accettandola viene salvata e non verrà più chiesta."
              : 'Questo succede se il server o il container è stato ricreato, oppure in caso di attacco Man-in-the-Middle. Vuoi accettare la nuova chiave e aggiornare known_hosts?'}
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3 bg-[#11151D] border-t border-[#262E3D]">
          <button
            type="button"
            autoFocus
            onClick={() => onAnswer(false)}
            className="px-3.5 py-2 bg-[#1C222E] hover:bg-[#262F40] border border-[#2D374B] text-[#E6EDF3] font-medium rounded cursor-pointer"
          >
            Rifiuta connessione
          </button>
          <button
            type="button"
            onClick={() => onAnswer(true)}
            className="px-3.5 py-2 bg-[#F59E0B] hover:bg-[#FBBF24] text-[#0D1016] font-semibold rounded cursor-pointer"
          >
            {isNew ? 'Accetta e salva chiave' : 'Accetta e aggiorna chiave'}
          </button>
        </div>
      </div>
    </div>
  );
}
