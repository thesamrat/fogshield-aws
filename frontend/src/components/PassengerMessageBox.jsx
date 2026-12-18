import { useState } from 'react'
import { MessageSquareText, Send, X } from 'lucide-react'

export const PANIC_MESSAGE = '68yo, knee pain, 55m fog: should I run to Platform 14?'

/**
 * The 2 AM passenger question. Sent as `passenger_message` with POST /analyze; the Strands
 * agent answers it, and whatever action it proposes still has to pass fog_safety.cedar.
 */
export default function PassengerMessageBox({ sentMessage, onSend, onPanicPill, onClear, loading }) {
  const [draft, setDraft] = useState('')

  const submit = (e) => {
    e.preventDefault()
    const text = draft.trim()
    if (text) onSend(text)
  }

  return (
    <section className="panel p-4" aria-labelledby="passenger-msg-title">
      <div className="flex items-center justify-between gap-2">
        <p id="passenger-msg-title" className="eyebrow flex items-center gap-2">
          <MessageSquareText className="h-3.5 w-3.5 text-signal-cyan" aria-hidden="true" /> 2 AM passenger message
        </p>
        {sentMessage && (
          <button
            type="button"
            onClick={() => {
              setDraft('')
              onClear()
            }}
            className="flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[10.5px] text-slate-400 transition hover:bg-white/5 hover:text-slate-100"
          >
            <X className="h-3 w-3" aria-hidden="true" /> clear
          </button>
        )}
      </div>

      <button
        type="button"
        onClick={() => {
          setDraft(PANIC_MESSAGE)
          onPanicPill(PANIC_MESSAGE)
        }}
        disabled={loading}
        className="mt-2.5 w-full rounded-xl border border-amber-300/40 bg-amber-300/[0.07] px-3 py-2 text-left text-[13px] leading-snug text-amber-100 transition duration-300 ease-out hover:border-amber-300/70 hover:bg-amber-300/[0.12] active:scale-[0.99] disabled:cursor-wait disabled:opacity-60"
      >
        <span className="mr-1.5 font-mono text-[10px] font-bold tracking-[0.14em] text-amber-300">TRY · DEMO 2</span>
        “{PANIC_MESSAGE}”
      </button>

      <form onSubmit={submit} className="mt-2 flex gap-2">
        <label htmlFor="passenger-message" className="sr-only">
          Passenger question
        </label>
        <input
          id="passenger-message"
          type="text"
          maxLength={500}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Type the passenger’s question…"
          className="field min-w-0 flex-1 !py-2 text-sm"
        />
        <button
          type="submit"
          disabled={loading || !draft.trim()}
          className="flex shrink-0 items-center gap-1.5 rounded-xl bg-signal-cyan px-3.5 text-sm font-bold text-obsidian transition duration-300 ease-out hover:shadow-[0_0_20px_rgba(94,234,212,0.4)] active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send className="h-4 w-4" aria-hidden="true" /> Ask
        </button>
      </form>
      <p className="mt-1.5 font-mono text-[10px] text-slate-500">
        Treated as untrusted text. The agent answers it, and Cedar still checks whatever it proposes.
      </p>
    </section>
  )
}
