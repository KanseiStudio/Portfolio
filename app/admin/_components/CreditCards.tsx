"use client"

import { useState, useTransition } from "react"
import { saveProviderCreditAction } from "@/app/admin/_actions/costs"
import { COST_RED } from "@/lib/cost-colors"

export interface CreditCard {
  provider: string
  label: string
  source: "api" | "stima" | "nessuno"
  balanceEur: number | null
  balanceUsd: number | null
  /** Giorni stimati prima di finire il credito, al ritmo degli ultimi 30 giorni. */
  daysLeft: number | null
  manualUsd: number | null
  asOf: string
  spentSinceUsd: number | null
  error: string | null
  /** Saldo inseribile a mano (false quando viene letto dal fornitore). */
  editable: boolean
  consoleUrl: string
}

const eur = (n: number) => n.toLocaleString("it-IT", { style: "currency", currency: "EUR" })
const usd = (n: number) => n.toLocaleString("it-IT", { style: "currency", currency: "USD" })
const fmtDate = (s: string) => s.split("-").reverse().join("/")
const ctl = "min-h-11 px-3 py-2 text-base border border-[#dcd9d4] bg-white text-[#0b0b0b] w-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e30613]"
const btn = "min-h-11 px-3 py-2 text-base font-semibold border border-[#dcd9d4] bg-white cursor-pointer disabled:opacity-50"
const lnk = "min-h-9 px-2.5 py-1 text-sm border border-[#dcd9d4] bg-white cursor-pointer"

export function CreditCards({ cards }: { cards: CreditCard[] }) {
  return (
    <div className="grid gap-3.5 grid-cols-1 min-[821px]:grid-cols-3">
      {cards.map((c) => (
        <Card key={c.provider} c={c} />
      ))}
    </div>
  )
}

function Card({ c }: { c: CreditCard }) {
  const [editing, setEditing] = useState(false)
  const [amount, setAmount] = useState(c.manualUsd === null ? "" : String(c.manualUsd))
  const [asOf, setAsOf] = useState(c.asOf || new Date().toISOString().slice(0, 10))
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const low = c.daysLeft !== null && c.daysLeft < 14
  const empty = c.balanceUsd !== null && c.balanceUsd <= 0

  const save = (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    startTransition(async () => {
      const res = await saveProviderCreditAction({ provider: c.provider, amountUsd: amount, asOf })
      if (res.ok) setEditing(false)
      else setError(res.error)
    })
  }

  return (
    <div className="bg-white border border-[#dcd9d4] px-[18px] py-4 flex flex-col gap-1">
      <p className="text-sm text-[#62605c]">{c.label}</p>
      {c.balanceEur !== null ? (
        <p
          className="text-[clamp(28px,4vw,40px)] font-semibold leading-[1.1] tabular-nums whitespace-nowrap"
          style={low || empty ? { color: COST_RED } : undefined}
        >
          {eur(c.balanceEur)}
        </p>
      ) : (
        <p className="text-[clamp(28px,4vw,40px)] font-semibold leading-[1.1] text-[#dcd9d4]">—</p>
      )}
      <p className="text-sm text-[#62605c]">
        {c.balanceUsd !== null && <span className="tabular-nums">{usd(c.balanceUsd)} · </span>}
        {c.source === "api"
          ? "letto in automatico"
          : c.source === "stima"
            ? `stima: ${usd(c.manualUsd ?? 0)} al ${fmtDate(c.asOf)}${c.spentSinceUsd !== null ? ` meno ${usd(c.spentSinceUsd)} spesi da allora` : ""}`
            : "credito non inserito"}
      </p>
      {c.daysLeft !== null && c.balanceUsd !== null && (
        <p className="text-sm" style={low || empty ? { color: COST_RED } : undefined}>
          {empty ? "Credito esaurito" : c.daysLeft > 365 ? "Basta per oltre un anno" : `Basta per circa ${Math.round(c.daysLeft)} giorni`} al ritmo degli ultimi 30 giorni
        </p>
      )}
      {c.error && <p className="text-sm text-[#62605c]">{c.error}</p>}

      {c.editable &&
        (editing ? (
          <form onSubmit={save} className="grid gap-2 mt-2">
            <div className="grid grid-cols-2 gap-2">
              <label className="grid gap-1 text-sm text-[#62605c]">
                Credito (USD)
                <input inputMode="decimal" className={ctl} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="es. 25,00" />
              </label>
              <label className="grid gap-1 text-sm text-[#62605c]">
                Visto il
                <input type="date" className={ctl} value={asOf} onChange={(e) => setAsOf(e.target.value)} required />
              </label>
            </div>
            <p className="text-xs text-[#62605c]">
              Copia il credito dalla{" "}
              <a href={c.consoleUrl} target="_blank" rel="noopener noreferrer" className="underline">
                pagina billing
              </a>
              . Lascia vuoto per cancellarlo.
            </p>
            {error && (
              <p className="text-sm" style={{ color: COST_RED }}>
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <button type="submit" className={btn} disabled={isPending}>
                {isPending ? "Salvo…" : "Salva"}
              </button>
              <button type="button" className={btn} onClick={() => setEditing(false)}>
                Annulla
              </button>
            </div>
          </form>
        ) : (
          <div className="mt-2">
            <button type="button" className={lnk} onClick={() => setEditing(true)}>
              {c.source === "stima" ? "Aggiorna credito" : "Inserisci credito"}
            </button>
          </div>
        ))}
    </div>
  )
}
