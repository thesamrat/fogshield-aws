import { useEffect, useState } from 'react'
import { ArrowDown, Check, Copy, MessageCircle, ShieldCheck, Smartphone } from 'lucide-react'

const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)'

export const TONE = {
  hold: { accent: '#34D399', status: 'CONNECTION SAFE', bar: 'rgba(52,211,153,0.16)' },
  caution: { accent: '#FBBF24', status: 'CONNECTION AT RISK', bar: 'rgba(251,191,36,0.16)' },
  bailout: { accent: '#F43F5E', status: 'CONNECTION LOST · REROUTE', bar: 'rgba(244,63,94,0.18)' },
  idle: { accent: '#5EEAD4', status: 'STANDBY', bar: 'rgba(94,234,212,0.1)' },
}

const VERDICT = {
  HOLD: { label: 'HOLD', sub: 'Stay on board. Do not cancel.', bg: '#34D399', fg: '#04150E' },
  SPRINT: { label: 'SPRINT', sub: 'Fast platform change, cleared by Cedar', bg: '#FBBF24', fg: '#1A1204' },
  UPSTREAM_BAILOUT: { label: 'BAIL OUT', sub: 'Deboard one junction early', bg: '#FBBF24', fg: '#1A1204' },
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

function SurvivalRing({ value, color }) {
  const r = 34
  const c = 2 * Math.PI * r
  return (
    <div className="relative h-[88px] w-[88px] shrink-0" role="img" aria-label={`Connection survival ${value} percent`}>
      <svg viewBox="0 0 88 88" className="h-full w-full -rotate-90">
        <circle cx="44" cy="44" r={r} fill="none" stroke="rgba(148,163,184,0.14)" strokeWidth="7" />
        <circle
          cx="44"
          cy="44"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - value / 100)}
          style={{ transition: `stroke-dashoffset 600ms ${EASE}, stroke 300ms ${EASE}`, filter: `drop-shadow(0 0 6px ${color})` }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-mono text-2xl font-extrabold leading-none tabular-nums text-slate-50">{value}%</span>
        <span className="mt-1 font-mono text-[8.5px] tracking-[0.16em] text-slate-400">SURVIVAL</span>
      </div>
    </div>
  )
}

function CedarSeal() {
  return (
    <svg viewBox="0 0 80 80" className="h-16 w-16 shrink-0" aria-hidden="true">
      <defs>
        <path id="seal-text" d="M 40 40 m -29 0 a 29 29 0 1 1 58 0 a 29 29 0 1 1 -58 0" />
      </defs>
      <g className="animate-[spin_40s_linear_infinite]" style={{ transformOrigin: '40px 40px' }}>
        <circle cx="40" cy="40" r="38" fill="none" stroke="#34D399" strokeOpacity="0.5" strokeWidth="1" strokeDasharray="2 3" />
        <text fontFamily="JetBrains Mono, monospace" fontSize="7.2" fontWeight="700" letterSpacing="1.6" fill="#6EE7B7">
          <textPath href="#seal-text">AWS CEDAR · POLICY VERIFIED · DETERMINISTIC ·</textPath>
        </text>
      </g>
      <circle cx="40" cy="40" r="22" fill="#052117" stroke="#34D399" strokeWidth="1.5" />
      <path d="M40 29 l9 4 v6 c0 6 -4 10 -9 12 c-5 -2 -9 -6 -9 -12 v-6 z" fill="none" stroke="#6EE7B7" strokeWidth="1.8" />
      <path d="M36 40 l3 3 l6 -6" fill="none" stroke="#6EE7B7" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

function CedarPanel({ trace }) {
  const final = [...trace].reverse().find((t) => t.cedar_decision === 'ALLOW')
  return (
    <section
      className="relative overflow-hidden rounded-xl border border-emerald-400/20 bg-[linear-gradient(135deg,rgba(6,40,28,0.55),rgba(6,9,15,0.9))] p-4"
      aria-label="AWS Cedar safety guardrail decision"
    >
      <div className="flex items-start gap-3">
        <CedarSeal />
        <div className="min-w-0 flex-1">
          <p className="eyebrow !text-emerald-300/90">AWS Cedar safety guardrail</p>
          <p className="mt-0.5 font-mono text-[11px] text-slate-400">policy set: fog_safety.cedar · principal: Passenger</p>
          <ol className="mt-3 space-y-1.5">
            {trace.map((t, i) => {
              const allow = t.cedar_decision === 'ALLOW'
              return (
                <li key={`${t.proposed_action}-${i}`}>
                  {i > 0 && (
                    <div className="flex items-center gap-1.5 py-0.5 pl-3 font-mono text-[10px] text-slate-500" aria-hidden="true">
                      <ArrowDown className="h-3 w-3" /> {trace[i - 1].cedar_decision === 'DENY' ? 'deterministic pivot' : 're-check'}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    {allow ? (
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-400 px-2 py-1 font-mono text-[11.5px] font-extrabold text-emerald-950 shadow-[0_0_18px_rgba(52,211,153,0.35)]">
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" /> ALLOW: {t.proposed_action}
                      </span>
                    ) : (
                      <span className="inline-block animate-stamp rounded-[4px] border-[2.5px] border-rose-500 px-2 py-0.5 font-mono text-sm font-black tracking-[0.2em] text-rose-400 [text-shadow:0_0_10px_rgba(244,63,94,0.5)]">
                        DENY
                      </span>
                    )}
                    <span className="font-mono text-[12px] text-slate-200">
                      Action::"{t.proposed_action}"
                    </span>
                    <span className={`font-mono text-[11px] ${allow ? 'text-emerald-300/80' : 'text-rose-300'}`}>
                      {t.reasons.join(', ')}
                    </span>
                    {t.source && <span className="rounded bg-white/5 px-1.5 font-mono text-[10px] text-slate-400">via {t.source}</span>}
                  </div>
                </li>
              )
            })}
          </ol>
        </div>
      </div>
      {!final && <p className="mt-3 font-mono text-xs text-rose-300">No action permitted by policy.</p>}
    </section>
  )
}

function ActionButton({ onAction, children, flashLabel, className, href, target }) {
  const [flash, setFlash] = useState(false)
  useEffect(() => {
    if (!flash) return undefined
    const id = setTimeout(() => setFlash(false), 1800)
    return () => clearTimeout(id)
  }, [flash])
  const handle = async (e) => {
    const ok = onAction ? await onAction(e) : true
    if (ok !== false) setFlash(true)
  }
  const base = `inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2.5 text-sm font-bold transition duration-300 ease-out active:scale-95 ${className}`
  const content = flash ? (
    <>
      <Check className="h-4 w-4" aria-hidden="true" /> {flashLabel}
    </>
  ) : (
    children
  )
  return href ? (
    <a href={href} target={target} rel="noreferrer" onClick={handle} className={base}>
      {content}
    </a>
  ) : (
    <button type="button" onClick={handle} className={base}>
      {content}
    </button>
  )
}

/** The 2 AM Rescue Card, styled as an emergency railway dispatch ticket. */
export default function RescueCard({ result, tone = 'idle' }) {
  const card = result.rescue_card
  const v = VERDICT[card.verdict] ?? VERDICT.HOLD
  const t = TONE[tone] ?? TONE.idle
  const p = result.physics
  const sms = card.family_sms
  const trip = result.trip_id ?? result.aws_trace?.trip_id
  const [copied, setCopied] = useState(false)

  return (
    <article className="panel overflow-hidden" aria-labelledby="rescue-title">
      {/* status bar */}
      <div
        className="flex items-center justify-between gap-3 border-b border-white/[0.07] px-5 py-2 transition-colors duration-300 ease-out"
        style={{ background: t.bar }}
      >
        <span className="flex items-center gap-2 font-mono text-[10.5px] font-bold tracking-[0.16em]" style={{ color: t.accent }}>
          <span className="h-2 w-2 rounded-full" style={{ background: t.accent, boxShadow: `0 0 10px ${t.accent}` }} aria-hidden="true" />
          {t.status}
        </span>
        <span className="truncate font-mono text-[10.5px] text-slate-400">NR DISPATCH · {trip}</span>
      </div>

      <div className="space-y-4 px-6 py-5">
        <header className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="eyebrow">2 AM rescue card</p>
            <h2 id="rescue-title" className="mt-1.5">
              <span
                className="inline-block whitespace-nowrap rounded-lg px-3.5 py-1 font-display text-3xl font-bold tracking-tight transition-colors duration-300 ease-out"
                style={{ background: v.bg, color: v.fg, boxShadow: `0 0 30px -6px ${v.bg}` }}
              >
                {v.label}
              </span>
            </h2>
            <p className="mt-2 text-sm text-slate-300">{v.sub}</p>
          </div>
          <SurvivalRing value={p.survival_probability} color={t.accent} />
        </header>

        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Corridor physics">
          {[
            ['HIDDEN CREEP', `+${p.hidden_creep_mins}m`, '#FBBF24'],
            ['T2 DOMINO', `+${p.train2_domino_delay_mins}m`, p.train2_domino_delay_mins > 0 ? '#34D399' : '#E2E8F0'],
            ['BUFFER', `${p.effective_buffer_mins}m`, p.effective_buffer_mins < p.transfer_mins ? '#FB7185' : '#E2E8F0'],
            ['TRANSFER', `${p.transfer_mins}m`, '#E2E8F0'],
          ].map(([k, val, color]) => (
            <div key={k} className="rounded-lg border border-white/[0.07] bg-obsidian px-3 py-2">
              <dt className="font-mono text-[9.5px] tracking-[0.14em] text-slate-500">{k}</dt>
              <dd className="font-mono text-base font-bold tabular-nums" style={{ color }}>
                {val}
              </dd>
            </div>
          ))}
        </dl>

        <div className="perforation" aria-hidden="true" />

        <div className="grid gap-3">
          <section aria-label="English action" className="rounded-xl border border-white/[0.08] bg-obsidian/70 p-4">
            <p className="eyebrow mb-1.5 flex items-center gap-2">
              <span className="rounded bg-white/10 px-1.5 py-0.5 text-slate-200">EN</span> English
            </p>
            <p className="text-[15.5px] leading-relaxed text-slate-50">{card.english_action}</p>
          </section>
          <section aria-label="Hindi action" lang="hi" className="rounded-xl border border-white/[0.08] bg-obsidian/70 p-4">
            <p className="eyebrow mb-1.5 flex items-center gap-2">
              <span className="rounded bg-white/10 px-1.5 py-0.5 text-slate-200">HI</span>
              <span className="font-hindi normal-case tracking-normal">हिंदी</span>
            </p>
            <p className="font-hindi text-[16.5px] leading-[1.8] text-slate-50">{card.hindi_action}</p>
          </section>
        </div>

        <CedarPanel trace={result.cedar_trace} />

        <section className="rounded-xl border border-white/[0.08] bg-obsidian/70 p-4" aria-label="Family update message">
          <p className="eyebrow mb-1.5">Family WhatsApp / SMS</p>
          <p className="mb-3 text-sm leading-relaxed text-slate-200">{sms}</p>
          <div className="flex flex-wrap gap-2">
            <ActionButton
              onAction={async () => {
                const ok = await copyText(sms)
                setCopied(ok)
                setTimeout(() => setCopied(false), 1800)
                return ok
              }}
              flashLabel="Copied"
              className={copied ? 'bg-emerald-400 text-emerald-950 shadow-[0_0_20px_rgba(52,211,153,0.45)]' : 'bg-signal-cyan text-obsidian hover:shadow-[0_0_20px_rgba(94,234,212,0.4)]'}
            >
              <Copy className="h-4 w-4" aria-hidden="true" /> Copy family update
            </ActionButton>
            <ActionButton
              href={`https://wa.me/?text=${encodeURIComponent(sms)}`}
              target="_blank"
              flashLabel="Opening WhatsApp"
              className="border border-emerald-400/50 text-emerald-300 hover:bg-emerald-400/10"
            >
              <MessageCircle className="h-4 w-4" aria-hidden="true" /> WhatsApp
            </ActionButton>
            <ActionButton
              href={`sms:?&body=${encodeURIComponent(sms)}`}
              flashLabel="Opening SMS"
              className="border border-white/15 text-slate-200 hover:bg-white/5"
            >
              <Smartphone className="h-4 w-4" aria-hidden="true" /> SMS
            </ActionButton>
          </div>
          <span className="sr-only" aria-live="polite">
            {copied ? 'Family update copied to clipboard' : ''}
          </span>
        </section>
      </div>
    </article>
  )
}
