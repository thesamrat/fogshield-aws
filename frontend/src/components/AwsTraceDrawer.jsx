import { useState } from 'react'
import { ChevronDown, Terminal } from 'lucide-react'

/** Collapsible "AWS Live Trace" drawer. */
export default function AwsTraceDrawer({ result }) {
  const [open, setOpen] = useState(true)
  const trace = result?.aws_trace ?? {}
  const live = String(trace.mode || result?.mode || '').startsWith('LIVE_AWS')

  const rows = [
    ['MODE', trace.mode ?? result?.mode ?? '—'],
    ['trip_id', trace.trip_id ?? result?.trip_id ?? '—'],
    ['dynamodb_table', trace.dynamodb_table ?? 'FogShieldTrips'],
    ['lambda_request_id', trace.lambda_request_id ?? '—'],
    ['dynamodb_status', trace.dynamodb_status ?? '—'],
    ['timestamp_utc', trace.timestamp_utc ?? '—'],
    ['weather_source', result?.live_weather?.source ?? '—'],
  ]
  if (trace.api_url) rows.push(['api_url', `${trace.api_url}/analyze`])
  if (result?.agent_error) rows.push(['note', result.agent_error])

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/80">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls="aws-trace-panel"
        className="flex w-full items-center justify-between gap-2 rounded-2xl px-4 py-3 text-left"
      >
        <span className="flex items-center gap-2 text-sm font-semibold">
          <Terminal className="h-4 w-4 text-cyan-300" aria-hidden="true" /> AWS Live Trace
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
              live ? 'bg-emerald-400 text-emerald-950' : 'bg-slate-700 text-slate-200'
            }`}
          >
            {result ? (live ? 'LIVE' : 'LOCAL') : 'IDLE'}
          </span>
        </span>
        <ChevronDown className={`h-4 w-4 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>

      {open && (
        <div id="aws-trace-panel" className="border-t border-slate-800 px-4 pb-4 pt-3">
          {result ? (
            <>
              <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1.5 font-mono text-xs">
                {rows.map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-slate-400">{k}</dt>
                    <dd className="break-all text-slate-100">{String(v)}</dd>
                  </div>
                ))}
              </dl>
              <details className="mt-3">
                <summary className="cursor-pointer text-xs text-slate-400 hover:text-slate-200">Raw response JSON</summary>
                <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-slate-950 p-3 text-[11px] text-slate-300">
                  {JSON.stringify(result, null, 2)}
                </pre>
              </details>
            </>
          ) : (
            <p className="text-xs text-slate-400">Run the co-pilot to see the Lambda / DynamoDB trace.</p>
          )}
        </div>
      )}
    </section>
  )
}
