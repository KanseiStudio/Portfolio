"use client"

import { useState, useTransition } from "react"
import { Pencil, Plus, Trash2, EyeOff, Eye, Radio } from "lucide-react"
import {
  saveToolCostAction,
  deleteToolCostAction,
  setToolCostActiveAction,
  type ToolCostInput,
} from "@/app/admin/_actions/costs"

export interface CostRow {
  id: string
  name: string
  category: string
  kind: string
  amount: number
  currency: string
  period: string
  renewsOn: string
  nextRenewal: string | null
  daysToRenewal: number | null
  provider: string
  url: string
  notes: string
  active: boolean
  monthlyEur: number
  isLive: boolean
  monthToDateEur: number | null
}

export interface ProviderRow {
  provider: "anthropic" | "openai"
  label: string
  configured: boolean
  error: string | null
  monthToDateEur: number | null
  lastMonthEur: number | null
  linked: boolean
}

const KIND_LABEL: Record<string, string> = { abbonamento: "Abbonamento", api: "API", una_tantum: "Una tantum" }

const eur = (n: number) => n.toLocaleString("it-IT", { style: "currency", currency: "EUR" })
const fmtDate = (s: string | null) => (s ? s.split("-").reverse().join("/") : "")

const EMPTY: ToolCostInput = {
  name: "",
  category: "",
  kind: "abbonamento",
  amount: "",
  currency: "EUR",
  period: "mese",
  renewsOn: "",
  provider: "",
  url: "",
  notes: "",
  active: true,
}

const field =
  "w-full border border-ks-hairline-active bg-transparent px-3 py-2 text-small font-body focus:outline-none focus:border-ks-fg/40"
const label = "grid gap-1 text-small"

export function CostsManager({ rows }: { rows: CostRow[] }) {
  const [search, setSearch] = useState("")
  const [category, setCategory] = useState("")
  const [editing, setEditing] = useState<{ id: string | null; data: ToolCostInput } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  const categories = [...new Set(rows.map((r) => r.category))].sort()
  const q = search.toLowerCase()
  const filtered = rows
    .filter((r) => (!category || r.category === category) && (!q || r.name.toLowerCase().includes(q)))
    .sort((a, b) => Number(b.active) - Number(a.active) || b.monthlyEur - a.monthlyEur)

  function openEdit(r?: CostRow) {
    setError(null)
    setEditing(
      r
        ? {
            id: r.id,
            data: {
              name: r.name,
              category: r.category,
              kind: r.kind as ToolCostInput["kind"],
              amount: String(r.amount),
              currency: r.currency as ToolCostInput["currency"],
              period: r.period as ToolCostInput["period"],
              renewsOn: r.renewsOn,
              provider: r.provider,
              url: r.url,
              notes: r.notes,
              active: r.active,
            },
          }
        : { id: null, data: { ...EMPTY } }
    )
  }

  function set<K extends keyof ToolCostInput>(k: K, v: ToolCostInput[K]) {
    setEditing((e) => (e ? { ...e, data: { ...e.data, [k]: v } } : e))
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!editing) return
    startTransition(async () => {
      const res = await saveToolCostAction(editing.id, editing.data)
      if (res.ok) setEditing(null)
      else setError(res.error)
    })
  }

  function remove(r: CostRow) {
    if (!confirm(`Eliminare “${r.name}”? L'operazione non si può annullare.`)) return
    startTransition(async () => {
      const res = await deleteToolCostAction(r.id)
      if (!res.ok) setError(res.error)
    })
  }

  function toggle(r: CostRow) {
    startTransition(async () => {
      const res = await setToolCostActiveAction(r.id, !r.active)
      if (!res.ok) setError(res.error)
    })
  }

  return (
    <div className={isPending ? "opacity-60 pointer-events-none" : ""}>
      <div className="flex flex-wrap items-center gap-3 mb-6">
        <input
          type="search"
          placeholder="Cerca strumento…"
          aria-label="Cerca strumento"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={`${field} w-64`}
        />
        <select aria-label="Filtra per categoria" value={category} onChange={(e) => setCategory(e.target.value)} className={`${field} w-auto`}>
          <option value="">Tutte le categorie</option>
          {categories.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => openEdit()}
          className="ml-auto inline-flex items-center gap-2 border border-ks-fg bg-ks-fg text-ks-bg px-4 py-2 text-small font-medium hover:bg-ks-bg hover:text-ks-fg transition-colors"
        >
          <Plus size={14} strokeWidth={1.5} /> Aggiungi strumento
        </button>
      </div>

      {error && !editing && (
        <p className="mb-4 text-small" role="alert" style={{ color: "#b91c1c" }}>
          {error}
        </p>
      )}

      {editing && (
        <form onSubmit={submit} className="mb-10 border border-ks-hairline-active p-6 grid gap-4 md:grid-cols-2">
          <p className="md:col-span-2 font-display text-xl">{editing.id ? "Modifica strumento" : "Nuovo strumento"}</p>
          <label className={label}>
            Nome
            <input required className={field} value={editing.data.name} onChange={(e) => set("name", e.target.value)} />
          </label>
          <label className={label}>
            Categoria
            <input
              required
              list="cost-categories"
              placeholder="AI, Hosting, Design…"
              className={field}
              value={editing.data.category}
              onChange={(e) => set("category", e.target.value)}
            />
            <datalist id="cost-categories">
              {categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </label>
          <label className={label}>
            Tipo
            <select className={field} value={editing.data.kind} onChange={(e) => set("kind", e.target.value as ToolCostInput["kind"])}>
              <option value="abbonamento">Abbonamento</option>
              <option value="api">API (consumo)</option>
              <option value="una_tantum">Una tantum</option>
            </select>
          </label>
          <div className="grid grid-cols-[1fr_6rem_8rem] gap-3">
            <label className={label}>
              {editing.data.kind === "api" ? "Stima mensile" : "Importo"}
              <input
                required
                type="number"
                step="0.01"
                min="0"
                inputMode="decimal"
                className={field}
                value={String(editing.data.amount ?? "")}
                onChange={(e) => set("amount", e.target.value)}
              />
            </label>
            <label className={label}>
              Valuta
              <select className={field} value={editing.data.currency} onChange={(e) => set("currency", e.target.value as ToolCostInput["currency"])}>
                <option>EUR</option>
                <option>USD</option>
              </select>
            </label>
            <label className={label}>
              Periodo
              <select className={field} value={editing.data.period} onChange={(e) => set("period", e.target.value as ToolCostInput["period"])}>
                <option value="mese">al mese</option>
                <option value="anno">all&apos;anno</option>
              </select>
            </label>
          </div>
          <label className={label}>
            Data di rinnovo
            <input type="date" className={field} value={String(editing.data.renewsOn ?? "")} onChange={(e) => set("renewsOn", e.target.value)} />
          </label>
          <label className={label}>
            Lettura automatica
            <select className={field} value={String(editing.data.provider ?? "")} onChange={(e) => set("provider", e.target.value)}>
              <option value="">Nessuna (importo manuale)</option>
              <option value="anthropic">Anthropic API</option>
              <option value="openai">OpenAI API</option>
            </select>
          </label>
          <label className={label}>
            Link alla fatturazione
            <input type="url" placeholder="https://" className={field} value={String(editing.data.url ?? "")} onChange={(e) => set("url", e.target.value)} />
          </label>
          <label className={label}>
            Note
            <input className={field} value={String(editing.data.notes ?? "")} onChange={(e) => set("notes", e.target.value)} />
          </label>
          <label className="flex items-center gap-2 text-small">
            <input type="checkbox" checked={Boolean(editing.data.active)} onChange={(e) => set("active", e.target.checked)} />
            Attivo (conta nel totale)
          </label>
          {error && (
            <p className="md:col-span-2 text-small" role="alert" style={{ color: "#b91c1c" }}>
              {error}
            </p>
          )}
          <div className="md:col-span-2 flex gap-3">
            <button type="submit" className="border border-ks-fg bg-ks-fg text-ks-bg px-4 py-2 text-small font-medium hover:bg-ks-bg hover:text-ks-fg transition-colors">
              Salva
            </button>
            <button type="button" onClick={() => setEditing(null)} className="border border-ks-hairline-active px-4 py-2 text-small hover:bg-ks-fg/5">
              Annulla
            </button>
          </div>
        </form>
      )}

      {filtered.length === 0 ? (
        <p className="text-base opacity-60 py-8">
          {rows.length === 0 ? "Nessuno strumento ancora. Aggiungi il primo abbonamento o la prima API." : "Nessuno strumento trovato."}
        </p>
      ) : (
        <div className="overflow-x-auto border border-ks-hairline-active">
          <table className="w-full text-small">
            <thead>
              <tr className="border-b border-ks-hairline-active text-left">
                {["Strumento", "Categoria", "Tipo", "Costo", "€ / mese", "Rinnovo", ""].map((h, i) => (
                  <th key={i} className={`px-4 py-3 text-eyebrow font-mono uppercase tracking-widest text-xs opacity-60 font-normal ${i === 3 || i === 4 ? "text-right" : ""}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-ks-hairline-active">
              {filtered.map((r) => (
                <tr key={r.id} className={r.active ? "" : "opacity-45"}>
                  <td className="px-4 py-3">
                    {r.url ? (
                      <a href={r.url} target="_blank" rel="noopener noreferrer" className="font-medium hover:underline underline-offset-4">
                        {r.name}
                      </a>
                    ) : (
                      <span className="font-medium">{r.name}</span>
                    )}
                    {r.notes && <span className="block opacity-60">{r.notes}</span>}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">{r.category}</td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {KIND_LABEL[r.kind] ?? r.kind}
                    {r.isLive && (
                      <span className="ml-2 inline-flex items-center gap-1 opacity-60" title="Spesa letta in automatico">
                        <Radio size={12} strokeWidth={1.5} /> live
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">
                    {r.amount.toLocaleString("it-IT", { minimumFractionDigits: 2 })} {r.currency}/{r.period}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">
                    {eur(r.monthlyEur)}
                    {r.monthToDateEur !== null && <span className="block opacity-60">{eur(r.monthToDateEur)} finora</span>}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">{fmtDate(r.nextRenewal)}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      <IconBtn label="Modifica" onClick={() => openEdit(r)}>
                        <Pencil size={14} strokeWidth={1.5} />
                      </IconBtn>
                      <IconBtn label={r.active ? "Disattiva" : "Riattiva"} onClick={() => toggle(r)}>
                        {r.active ? <EyeOff size={14} strokeWidth={1.5} /> : <Eye size={14} strokeWidth={1.5} />}
                      </IconBtn>
                      <IconBtn label="Elimina" onClick={() => remove(r)}>
                        <Trash2 size={14} strokeWidth={1.5} />
                      </IconBtn>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function IconBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="inline-flex h-9 w-9 items-center justify-center hover:bg-ks-fg/5 focus-visible:outline focus-visible:outline-1 focus-visible:outline-ks-fg"
    >
      {children}
    </button>
  )
}
