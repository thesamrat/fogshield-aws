import { ArrowRight } from 'lucide-react'

const ON = '#34D399'
const WARN = '#FBBF24'
const OFF = 'rgba(148,163,184,0.45)'

/**
 * The request path for the last dispatch, one chip per AWS piece. A chip is lit only when
 * the response proves that piece took part, so the recording shows exactly what ran.
 */
export default function AwsServiceStrip({ result, apiUrl }) {
  const trace = result?.aws_trace ?? {}
  const live = trace.mode === 'LIVE_AWS'
  const host = typeof window !== 'undefined' ? window.location.hostname : ''
  const onAmplify = host.endsWith('amplifyapp.com')
  const agentOn = trace.agent_mode === 'strands_bedrock'
  const saved = String(trace.dynamodb_status ?? '').startsWith('PUT_ITEM_OK')

  const chips = [
    {
      name: 'Amplify',
      detail: onAmplify ? 'hosting' : 'local',
      color: onAmplify ? ON : OFF,
    },
    { name: 'API Gateway', detail: live ? 'HTTP API' : result && apiUrl ? 'no answer' : 'idle', color: live ? ON : OFF },
    { name: 'Lambda', detail: live ? trace.region ?? 'python3.12' : 'idle', color: live ? ON : OFF },
    {
      name: 'Strands · Bedrock',
      detail: agentOn ? shortModel(trace.bedrock_model_id) : live ? 'fell back' : 'idle',
      color: agentOn ? ON : live ? WARN : OFF,
    },
    { name: 'Cedar', detail: result ? `${result.cedar_audit?.decision ?? '—'} · ${result.cedar_audit?.policy_id ?? ''}` : 'idle', color: result ? ON : OFF },
    { name: 'DynamoDB', detail: saved ? 'PutItem OK' : live ? 'not saved' : 'idle', color: saved ? ON : live ? WARN : OFF },
  ]

  return (
    <nav aria-label="AWS request path" className="flex flex-wrap items-center gap-x-1.5 gap-y-2">
      {chips.map((c, i) => (
        <span key={c.name} className="inline-flex items-center gap-1.5">
          {i > 0 && <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-600" aria-hidden="true" />}
          <span
            className="inline-flex items-center gap-1.5 rounded-lg border px-2 py-1.5 transition-colors duration-300 ease-out"
            style={{ borderColor: c.color === OFF ? 'rgba(255,255,255,0.08)' : `${c.color}66`, background: c.color === OFF ? 'transparent' : `${c.color}14` }}
          >
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: c.color, boxShadow: c.color === OFF ? 'none' : `0 0 8px ${c.color}` }} aria-hidden="true" />
            <span className="text-[13px] font-bold leading-none text-slate-100">{c.name}</span>
            <span className="max-w-[14rem] truncate font-mono text-[11.5px] leading-none text-slate-400">{c.detail}</span>
          </span>
        </span>
      ))}
    </nav>
  )
}

function shortModel(id) {
  if (!id) return 'Bedrock'
  return id.replace(/^(global|us|eu|apac|jp|au)\./, '').replace(/^anthropic\./, '').replace(/-\d{8}-v\d+:\d+$/, '')
}
