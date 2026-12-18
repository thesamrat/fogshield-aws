import { useState } from 'react'
import { ChevronDown, Database, Loader2, MessageSquareText, RefreshCw } from 'lucide-react'

const VERDICT_STYLE = {
  HOLD: { label: 'Wait', className: 'bg-emerald-400/15 text-emerald-300 ring-emerald-400/40' },
  SPRINT: { label: 'Run', className: 'bg-amber-300/15 text-amber-200 ring-amber-300/40' },
  UPSTREAM_BAILOUT: { label: 'Get off early', className: 'bg-rose-500/15 text-rose-300 ring-rose-500/40' },
}

const AGENT_LABEL = {
  strands_bedrock: 'AI on Bedrock',
  deterministic_fallback: 'no AI (fallback)',
  local_preview: 'browser preview',
}

function istTime(iso) {
  if (!iso) return '--:--'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '--:--'
  return d.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
}

/** One row from either a DynamoDB item (GET /trips) or an in-memory analyze result. */
export function toDispatchRow(item) {
  return {
    trip_id: item.trip_id ?? item.aws_trace?.trip_id,
    timestamp_utc: item.timestamp_utc ?? item.aws_trace?.timestamp_utc,
    junction: item.input?.junction_code ?? item.physics?.junction ?? '—',
    verdict: item.rescue_card?.verdict,
    survival: item.physics?.survival_probability,
    agent_mode: item.aws_trace?.agent_mode ?? item.agent_mode,
    passenger_message: item.passenger_message ?? item.input?.passenger_message ?? null,
  }
}

/**
 * Recent Dispatches: GET /trips straight from DynamoDB in LIVE_AWS mode, or the runs of
 * this browser session in LOCAL_PREVIEW mode.
 */
export default function DispatchLog({ rows, source, status, error, onRefresh, newestId }) {
  const [open, setOpen] = useState(true)
  const live = source === 'dynamodb'
  const title = live ? 'Recent advice, saved in DynamoDB' : 'Recent advice (this browser only)'

  return (
    <section className="panel overflow-hidden" aria-labelledby="dispatch-log-title">
      <div className="flex items-center gap-2 px-4 py-3">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls="dispatch-log-body"
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <Database className={`h-4 w-4 shrink-0 ${live ? 'text-emerald-300' : 'text-amber-300'}`} aria-hidden="true" />
          <span id="dispatch-log-title" className="truncate font-display text-[15px] font-bold text-slate-100">
            {title}
          </span>
          <span className="shrink-0 rounded bg-white/5 px-1.5 font-mono text-[11px] text-slate-400">{rows.length}</span>
          <ChevronDown className={`ml-auto h-4 w-4 shrink-0 text-slate-400 transition-transform duration-300 ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
        {live && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={status === 'loading'}
            aria-label="Refresh dispatches from DynamoDB"
            className="rounded-md p-1.5 text-slate-400 transition hover:bg-white/5 hover:text-slate-100 disabled:cursor-wait"
          >
            {status === 'loading' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}
          </button>
        )}
      </div>

      <div id="dispatch-log-body" className={`grid transition-[grid-template-rows] duration-300 ease-out ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
        <div className="overflow-hidden">
          <div className="border-t border-white/[0.07] px-4 pb-3 pt-2">
            <p className="mb-2 font-mono text-[11px] text-slate-500">
              {live ? 'GET /trips · table FogShieldTrips · newest first' : 'Preview mode: kept in this browser, not saved anywhere'}
            </p>
            {error && (
              <p role="alert" className="mb-2 font-mono text-[11.5px] text-rose-300">
                {error}
              </p>
            )}
            {rows.length === 0 ? (
              <p className="py-3 text-center text-sm text-slate-500">Nothing yet. Pick a story to create one.</p>
            ) : (
              <ul className="space-y-1" aria-live="polite">
                {rows.map((r, i) => {
                  const v = VERDICT_STYLE[r.verdict] ?? { label: r.verdict ?? '?', className: 'bg-white/5 text-slate-300 ring-white/10' }
                  return (
                    <li
                      key={`${r.trip_id}-${r.timestamp_utc}-${i}`}
                      className={`flex items-center gap-2.5 rounded-lg px-2 py-1.5 font-mono text-[12.5px] ${i === 0 && r.trip_id === newestId ? 'animate-row-in' : ''}`}
                    >
                      <span className="w-[58px] shrink-0 tabular-nums text-slate-500">{istTime(r.timestamp_utc)}</span>
                      <span className="shrink-0 font-bold text-signal-cyan">{r.trip_id}</span>
                      <span className="hidden shrink-0 text-slate-400 sm:inline">{r.junction}</span>
                      <span className={`shrink-0 rounded px-1.5 py-px text-[11px] font-bold ring-1 ${v.className}`}>{v.label}</span>
                      <span className="shrink-0 tabular-nums text-slate-300">{r.survival ?? '?'}%</span>
                      {r.passenger_message && (
                        <span title={r.passenger_message} className="shrink-0 text-amber-300">
                          <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
                          <span className="sr-only">Passenger asked: {r.passenger_message}</span>
                        </span>
                      )}
                      <span className="ml-auto hidden truncate text-[11px] text-slate-500 md:inline">{AGENT_LABEL[r.agent_mode] ?? r.agent_mode}</span>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
