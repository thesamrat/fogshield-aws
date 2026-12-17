import { useState } from 'react'
import { Check, Copy, MessageCircle, ShieldAlert, ShieldCheck, ShieldX, Smartphone } from 'lucide-react'

const VERDICT_STYLE = {
  HOLD: { label: 'HOLD', sub: 'Stay on board', cls: 'bg-emerald-400 text-emerald-950' },
  SPRINT: { label: 'SPRINT', sub: 'Fast platform change', cls: 'bg-cyan-300 text-cyan-950' },
  UPSTREAM_BAILOUT: { label: 'BAIL OUT', sub: 'Deboard one junction early', cls: 'bg-amber-400 text-amber-950' },
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  }
}

function CedarBadge({ trace }) {
  const final = [...trace].reverse().find((t) => t.cedar_decision === 'ALLOW')
  const denied = trace.filter((t) => t.cedar_decision === 'DENY')
  return (
    <div className="rounded-xl border border-slate-700 bg-slate-950 p-3" aria-label="AWS Cedar safety guardrail decision">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">AWS Cedar Safety Guardrail</span>
        {final ? (
          <span className="flex items-center gap-1 rounded-md bg-emerald-400 px-2 py-0.5 text-xs font-extrabold text-emerald-950">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" /> ALLOW · {final.proposed_action}
          </span>
        ) : (
          <span className="flex items-center gap-1 rounded-md bg-red-400 px-2 py-0.5 text-xs font-extrabold text-red-950">
            <ShieldX className="h-3.5 w-3.5" aria-hidden="true" /> DENY
          </span>
        )}
      </div>
      <ol className="space-y-1 font-mono text-[11px]">
        {trace.map((t, i) => (
          <li key={`${t.proposed_action}-${i}`} className="flex flex-wrap items-center gap-x-2">
            <span className="text-slate-300">Action::"{t.proposed_action}"</span>
            <span aria-hidden="true" className="text-slate-500">→</span>
            <span className={t.cedar_decision === 'ALLOW' ? 'font-bold text-emerald-300' : 'font-bold text-red-300'}>
              {t.cedar_decision}
            </span>
            <span className="text-slate-400">({t.reasons.join(', ')})</span>
            {t.source && <span className="text-slate-500">[{t.source}]</span>}
          </li>
        ))}
      </ol>
      {denied.length > 0 && final && (
        <p className="mt-2 flex items-start gap-1.5 text-[11px] text-amber-200">
          <ShieldAlert className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Cedar blocked {denied.map((d) => d.proposed_action).join(', ')} and forced {final.proposed_action}.
        </p>
      )}
    </div>
  )
}

/** The 2 AM Bilingual Rescue Card. */
export default function RescueCard({ result }) {
  const [copied, setCopied] = useState(false)
  const card = result.rescue_card
  const style = VERDICT_STYLE[card.verdict] ?? VERDICT_STYLE.HOLD
  const prob = result.physics.survival_probability
  const sms = card.family_sms

  const onCopy = async () => {
    if (await copyText(sms)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  return (
    <article className="space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-5" aria-labelledby="rescue-title">
      <header className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-400">2 AM Rescue Card</p>
          <h2 id="rescue-title" className="mt-1 flex items-center gap-2">
            <span className={`whitespace-nowrap rounded-lg px-3 py-1 text-xl font-black tracking-wide ${style.cls}`}>{style.label}</span>
            <span className="text-sm text-slate-300">{style.sub}</span>
          </h2>
        </div>
        <div className="text-right">
          <p className="text-3xl font-black tabular-nums text-slate-50">{prob}%</p>
          <p className="text-[11px] text-slate-400">connection survival</p>
        </div>
      </header>

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Corridor physics">
        {[
          ['Hidden creep', `+${result.physics.hidden_creep_mins} min`, 'text-amber-200'],
          ['Train 2 domino', `+${result.physics.train2_domino_delay_mins} min`, result.physics.train2_domino_delay_mins > 0 ? 'text-emerald-300' : 'text-slate-100'],
          ['Effective buffer', `${result.physics.effective_buffer_mins} min`, 'text-slate-100'],
          ['Transfer time', `${result.physics.transfer_mins} min`, 'text-slate-100'],
        ].map(([k, v, cls]) => (
          <div key={k} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2">
            <dt className="text-[11px] text-slate-400">{k}</dt>
            <dd className={`font-mono text-sm font-bold tabular-nums ${cls}`}>{v}</dd>
          </div>
        ))}
      </dl>

      <div className="space-y-3">
        <section aria-label="English action">
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-cyan-300">English</p>
          <p className="text-[15px] leading-relaxed text-slate-50">{card.english_action}</p>
        </section>
        <section aria-label="Hindi action" lang="hi">
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-cyan-300">हिंदी</p>
          <p className="font-hindi text-base leading-relaxed text-slate-50">{card.hindi_action}</p>
        </section>
      </div>

      <CedarBadge trace={result.cedar_trace} />

      <section className="rounded-xl border border-slate-700 bg-slate-950 p-3" aria-label="Family update message">
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-300">Family WhatsApp / SMS</p>
        <p className="mb-3 text-sm text-slate-200">{sms}</p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onCopy}
            className="flex items-center gap-1.5 rounded-lg bg-cyan-400 px-3 py-2 text-sm font-bold text-slate-950 hover:bg-cyan-300"
          >
            {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
            {copied ? 'Copied' : 'Copy family update'}
          </button>
          <a
            href={`https://wa.me/?text=${encodeURIComponent(sms)}`}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1.5 rounded-lg border border-emerald-500/60 px-3 py-2 text-sm font-semibold text-emerald-300 hover:bg-emerald-500/10"
          >
            <MessageCircle className="h-4 w-4" aria-hidden="true" /> WhatsApp
          </a>
          <a
            href={`sms:?&body=${encodeURIComponent(sms)}`}
            className="flex items-center gap-1.5 rounded-lg border border-slate-600 px-3 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-800"
          >
            <Smartphone className="h-4 w-4" aria-hidden="true" /> SMS
          </a>
        </div>
        <span className="sr-only" aria-live="polite">{copied ? 'Family update copied to clipboard' : ''}</span>
      </section>
    </article>
  )
}
