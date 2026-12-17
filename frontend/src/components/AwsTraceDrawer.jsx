import { useState } from 'react'
import { ChevronUp, Terminal } from 'lucide-react'

/**
 * Collapsible "AWS Live Trace" telemetry bar pinned to the bottom of the screen,
 * so every recording frame shows which AWS resources served the request.
 */
export default function AwsTraceDrawer({ result }) {
  const [open, setOpen] = useState(false)
  const trace = result?.aws_trace ?? {}
  const mode = trace.mode ?? result?.mode ?? 'IDLE'
  const live = mode === 'LIVE_AWS'

  const summary = [
    ['MODE', mode],
    ['trip_id', trace.trip_id ?? '—'],
    ['dynamodb_table', trace.dynamodb_table ?? 'FogShieldTrips'],
    ['lambda_request_id', trace.lambda_request_id ?? '—'],
    ['timestamp_utc', trace.timestamp_utc ?? '—'],
  ]
  const details = [
    ...summary,
    ['agent_mode', trace.agent_mode ?? result?.agent_mode ?? '—'],
    ['dynamodb_status', trace.dynamodb_status ?? '—'],
    ['cedar_override', trace.cedar_override === undefined ? '—' : String(trace.cedar_override)],
    ['weather_source', result?.live_weather?.source ?? '—'],
  ]
  if (trace.api_url) details.push(['api_url', `${trace.api_url}/analyze`])
  if (result?.agent_error) details.push(['agent_note', result.agent_error])
  if (result?.api_error) details.push(['api_error', result.api_error])

  return (
    <section
      className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-700 bg-slate-950/95 shadow-[0_-8px_30px_rgba(0,0,0,0.5)] backdrop-blur"
      aria-label="AWS Live Trace"
    >
      <div className="mx-auto max-w-7xl px-4 md:px-8">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls="aws-trace-panel"
          className="flex w-full items-center gap-3 py-2.5 text-left"
        >
          <span className="flex shrink-0 items-center gap-2 text-sm font-semibold">
            <Terminal className="h-4 w-4 text-cyan-300" aria-hidden="true" /> AWS Live Trace
          </span>
          <span
            className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px] font-bold ${
              live ? 'bg-emerald-400 text-emerald-950' : result ? 'bg-amber-300 text-amber-950' : 'bg-slate-700 text-slate-200'
            }`}
          >
            {mode}
          </span>
          <span className="hidden min-w-0 flex-1 gap-4 overflow-hidden font-mono text-xs text-slate-300 md:flex">
            {summary.slice(1).map(([k, v]) => (
              <span key={k} className={k === 'trip_id' || k === 'dynamodb_table' ? 'shrink-0' : 'min-w-0 truncate'}>
                <span className="text-slate-500">{k}=</span>
                {v}
              </span>
            ))}
          </span>
          <ChevronUp
            className={`ml-auto h-4 w-4 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
          <span className="sr-only">{open ? 'Collapse' : 'Expand'} trace details</span>
        </button>

        {open && (
          <div id="aws-trace-panel" className="max-h-[50vh] overflow-auto border-t border-slate-800 pb-4 pt-3">
            {result ? (
              <div className="grid gap-4 lg:grid-cols-2">
                <dl className="grid grid-cols-[auto,1fr] content-start gap-x-4 gap-y-1.5 font-mono text-xs">
                  {details.map(([k, v]) => (
                    <div key={k} className="contents">
                      <dt className="text-slate-400">{k}</dt>
                      <dd className="break-all text-slate-100">{v}</dd>
                    </div>
                  ))}
                </dl>
                <pre className="max-h-64 overflow-auto rounded-lg bg-slate-900 p-3 text-[11px] text-slate-300" aria-label="Raw response JSON">
                  {JSON.stringify(result, null, 2)}
                </pre>
              </div>
            ) : (
              <p className="text-xs text-slate-400">Run the co-pilot to see the Lambda / DynamoDB trace.</p>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
