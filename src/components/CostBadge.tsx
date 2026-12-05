import { useState, useSyncExternalStore } from 'react';
import { money, secs } from '../lib/format';
import { getCostLog, sessionTotal, subscribeCost } from '../lib/openrouter';

export function CostBadge({ placement = 'below' }: { placement?: 'below' | 'above' }) {
  const log = useSyncExternalStore(subscribeCost, getCostLog);
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="chip tabular-nums">
        Spent {money(sessionTotal(log))}
      </button>
      {open && (
        <div className={`absolute right-0 z-30 w-72 rounded-xl border border-line bg-surface p-3 text-xs shadow-lg ${placement === 'above' ? 'bottom-full mb-2' : 'mt-2'}`}>
          <p className="mb-2 font-semibold">AI calls this session ({log.length})</p>
          {log.length === 0 ? (
            <p className="text-muted">No calls yet.</p>
          ) : (
            <ul className="max-h-64 space-y-1 overflow-auto">
              {log.map((e, i) => (
                <li key={i} className="flex justify-between gap-2">
                  <span className="min-w-0 break-all">{e.op}{e.photoName && ` · ${e.photoName}`} · {e.model.split('/').pop()}</span>
                  <span className="tabular-nums">{secs(e.ms)} · {e.tokensIn != null || e.tokensOut != null ? `${(e.tokensIn ?? 0) + (e.tokensOut ?? 0)} tok · ` : ''}{money(e.cost)}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-muted">Opening Shot details or comparing photos adds no charge. A dash means the provider did not report the cost.</p>
        </div>
      )}
    </div>
  );
}
