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
    ['bedrock_model_id', trace.bedrock_model_id ?? '—'],
    ['lambda_function', trace.lambda_function ?? '—'],
    ['region', trace.region ?? '—'],
    ['sam_stack', trace.sam_stack ?? '—'],
    ['api_gateway', trace.api_gateway ?? '—'],
    ['frontend_host', typeof window !== 'undefined' ? window.location.host : '—'],
    ['dynamodb_status', trace.dynamodb_status ?? '—'],
    ['cedar_override', trace.cedar_override === undefined ? '—' : String(trace.cedar_override)],
    ['weather_source', result?.live_weather?.source ?? '—'],
  ]
  if (trace.api_url) details.push(['api_url', `${trace.api_url}/analyze`])
  if (result?.agent_error) details.push(['agent_note', result.agent_error])
  if (result?.api_error) details.push(['api_error', result.api_error])

  return (
    <section
      className="fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-obsidian/90 shadow-[0_-12px_40px_rgba(0,0,0,0.6)] backdrop-blur-md"
      aria-label="AWS Live Trace"
    >
      <div className="mx-auto max-w-[1600px] px-4 md:px-8">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls="aws-trace-panel"
          className="flex w-full items-center gap-3 py-2.5 text-left"
        >
          <span className="flex shrink-0 items-center gap-2 font-display text-sm font-bold tracking-tight">
            <Terminal className="h-4 w-4 text-signal-cyan" aria-hidden="true" /> AWS Live Trace
          </span>
          <span
            className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px] font-bold ${
              live ? 'bg-emerald-400 text-emerald-950 shadow-[0_0_14px_rgba(52,211,153,0.45)]' : result ? 'bg-amber-300 text-amber-950' : 'bg-obsidian-600 text-slate-200'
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
            className={`ml-auto h-4 w-4 shrink-0 text-slate-400 transition-transform duration-300 ease-out ${open ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
          <span className="sr-only">{open ? 'Collapse' : 'Expand'} trace details</span>
        </button>

        <div
          className="grid transition-[grid-template-rows] duration-300 ease-out"
          style={{ gridTemplateRows: open ? '1fr' : '0fr' }}
        >
          <div id="aws-trace-panel" aria-hidden={!open} className="min-h-0 overflow-hidden">
          <div className="max-h-[50vh] overflow-auto border-t border-white/[0.07] pb-4 pt-3">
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
                <pre className="max-h-64 overflow-auto rounded-lg border border-white/[0.06] bg-obsidian-800 p-3 font-mono text-[11px] text-slate-300" aria-label="Raw response JSON">
                  {JSON.stringify(result, null, 2)}
                </pre>
              </div>
            ) : (
              <p className="text-xs text-slate-400">Run the co-pilot to see the Lambda / DynamoDB trace.</p>
            )}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
