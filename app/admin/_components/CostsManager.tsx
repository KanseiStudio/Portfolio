"use client"

import { useRef, useState, useTransition } from "react"
import {
  saveToolCostAction,
  deleteToolCostAction,
  setToolCostActiveAction,
  type ToolCostInput,
} from "@/app/admin/_actions/costs"
import { COST_RED } from "@/lib/cost-colors"

export interface CostRow {
  id: string
  name: string
  category: string
  kind: string
  amount: number
  currency: string
  period: string
  renewsOn: string
  startedOn: string
  nextRenewal: string | null
  provider: string
  ficSupplier: string
  /** Nome del fornitore trovato in Fatture in Cloud, se il collegamento funziona. */
  ficMatched: string | null
  url: string
  notes: string
  active: boolean
  /** Aliquota IVA in % (null = non indicata). */
  vatRate: number | null
  /** Imponibile al mese. */
  monthlyEur: number
  /** Con IVA al mese. */
  monthlyGrossEur: number
  /** Importo del prossimo rinnovo in euro (con o senza IVA secondo la vista). */
  renewalEur: number
  isLive: boolean
  monthToDateEur: number | null
  /** Riga generata dalla lettura automatica, senza voce nel database. */
  readOnly: boolean
}

export interface FicSuggestion {
  name: string
  /** Aliquota ricavata dalle fatture (IVA / imponibile). */
  vatRate: number | null
  total12: number
  avgMonthly: number
  guessPeriod: "mese" | "anno"
  lastAmount: number
  lastMonth: string
}

const KIND_LABEL: Record<string, string> = { abbonamento: "abbonamento", api: "api", una_tantum: "una tantum" }

const eur = (n: number) => n.toLocaleString("it-IT", { style: "currency", currency: "EUR" })
const fmtDate = (s: string | null) => (s ? s.split("-").reverse().join("/") : "")

const EMPTY: ToolCostInput = {
  name: "",
  category: "",
  kind: "abbonamento",
  amount: "",
  vatRate: "",
  currency: "EUR",
  period: "mese",
  renewsOn: "",
  startedOn: "",
  provider: "",
  ficSupplier: "",
  url: "",
  notes: "",
  active: true,
}

// Controlli del prototipo: 44px, bordo chiaro, fondo bianco.
const ctl = "min-h-11 px-3 py-2 text-base border border-[#dcd9d4] bg-white text-[#0b0b0b] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e30613]"
const lbl = "grid gap-1 text-sm text-[#62605c]"
const btn = "min-h-11 px-3 py-2 text-base font-semibold border border-[#dcd9d4] bg-white cursor-pointer disabled:opacity-50"
const btnPri = "min-h-11 px-3 py-2 text-base font-semibold border text-white cursor-pointer"
const lnk = "min-h-9 px-2.5 py-1 text-sm border border-[#dcd9d4] bg-white cursor-pointer"

const FIC_PREVIEW = 12

type SortKey = "name" | "category" | "kind" | "cost" | "net" | "vat" | "gross" | "renewal"
const COLUMNS: { key: SortKey | null; label: string; right?: boolean }[] = [
  { key: "name", label: "Strumento" },
  { key: "category", label: "Categoria" },
  { key: "kind", label: "Tipo" },
  { key: "cost", label: "Costo", right: true },
  { key: "net", label: "Senza IVA / mese", right: true },
  { key: "vat", label: "IVA", right: true },
  { key: "gross", label: "Con IVA / mese", right: true },
  { key: "renewal", label: "Rinnovo" },
  { key: null, label: "" },
]

/** Valore di ordinamento per colonna: testo per i nomi, numero per gli importi; i vuoti vanno sempre in fondo. */
function sortValue(r: CostRow, k: SortKey): string | number | null {
  switch (k) {
    case "name":
      return r.name.toLowerCase()
    case "category":
      return r.category.toLowerCase()
    case "kind":
      return (KIND_LABEL[r.kind] ?? r.kind).toLowerCase()
    case "cost":
      return r.isLive && r.monthToDateEur !== null ? r.monthToDateEur : r.renewalEur
    case "net":
      return r.monthlyEur
    case "vat":
      return r.vatRate
    case "gross":
      return r.monthlyGrossEur
    case "renewal":
      return r.nextRenewal || null
  }
}

function compareRows(a: CostRow, b: CostRow, k: SortKey, dir: 1 | -1): number {
  const va = sortValue(a, k)
  const vb = sortValue(b, k)
  if (va === null || vb === null) return va === vb ? 0 : va === null ? 1 : -1
  if (typeof va === "number" && typeof vb === "number") return (va - vb) * dir
  return String(va).localeCompare(String(vb), "it") * dir
}

export function CostsManager({ rows, ficUnlinked = [] }: { rows: CostRow[]; ficUnlinked?: FicSuggestion[] }) {
  const [search, setSearch] = useState("")
  const [category, setCategory] = useState("")
  const [ficSearch, setFicSearch] = useState("")
  const [ficAll, setFicAll] = useState(false)
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 } | null>(null)
  const [editing, setEditing] = useState<{ id: string | null; data: ToolCostInput } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const dlg = useRef<HTMLDialogElement>(null)

  const categories = [...new Set(rows.map((r) => r.category))].sort()
  const q = search.toLowerCase()
  const filtered = rows
    .filter((r) => (!category || r.category === category) && (!q || r.name.toLowerCase().includes(q)))
    // Gli strumenti disattivati restano sempre in fondo; senza una colonna scelta, dal più costoso.
    .sort(
      (a, b) =>
        Number(b.active) - Number(a.active) ||
        (sort ? compareRows(a, b, sort.key, sort.dir) : b.monthlyEur - a.monthlyEur) ||
        a.name.localeCompare(b.name, "it")
    )

  /** Primo clic: crescente per i testi, decrescente per importi e date; secondo clic inverte; terzo torna all'ordine predefinito. */
  function toggleSort(key: SortKey) {
    const first: 1 | -1 = key === "name" || key === "category" || key === "kind" || key === "renewal" ? 1 : -1
    setSort((s) => (!s || s.key !== key ? { key, dir: first } : s.dir === first ? { key, dir: (-first) as 1 | -1 } : null))
  }

  const fq = ficSearch.trim().toLowerCase()
  const ficMatches = fq ? ficUnlinked.filter((f) => f.name.toLowerCase().includes(fq)) : ficUnlinked
  const ficShown = fq || ficAll ? ficMatches : ficMatches.slice(0, FIC_PREVIEW)

  function openEdit(r?: CostRow, prefill?: Partial<ToolCostInput>) {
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
              vatRate: r.vatRate === null ? "" : String(r.vatRate),
              currency: r.currency as ToolCostInput["currency"],
              period: r.period as ToolCostInput["period"],
              renewsOn: r.renewsOn,
              startedOn: r.startedOn,
              provider: r.provider,
              ficSupplier: r.ficSupplier,
              url: r.url,
              notes: r.notes,
              active: r.active,
            },
          }
        : { id: null, data: { ...EMPTY, ...prefill } }
    )
    dlg.current?.showModal()
  }

  function close() {
    dlg.current?.close()
    setEditing(null)
  }

  function set<K extends keyof ToolCostInput>(k: K, v: ToolCostInput[K]) {
    setEditing((e) => (e ? { ...e, data: { ...e.data, [k]: v } } : e))
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!editing) return
    startTransition(async () => {
      const res = await saveToolCostAction(editing.id, editing.data)
      if (res.ok) close()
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

  const d = editing?.data

  return (
    <div className={isPending ? "opacity-60 pointer-events-none" : ""}>
      <div className="flex flex-wrap gap-2.5 mb-3.5 items-center">
        <input type="search" placeholder="Cerca strumento" aria-label="Cerca strumento" value={search} onChange={(e) => setSearch(e.target.value)} className={`${ctl} w-full sm:w-64`} />
        <select aria-label="Filtra per categoria" value={category} onChange={(e) => setCategory(e.target.value)} className={ctl}>
          <option value="">Tutte le categorie</option>
          {categories.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <select
          aria-label="Ordina per"
          value={sort ? `${sort.key}:${sort.dir}` : ""}
          onChange={(e) => {
            const [k, d] = e.target.value.split(":")
            setSort(k ? { key: k as SortKey, dir: Number(d) as 1 | -1 } : null)
          }}
          className={`${ctl} sm:hidden`}
        >
          <option value="">Ordina: più costosi</option>
          <option value="gross:1">Meno costosi</option>
          <option value="name:1">Nome A–Z</option>
          <option value="name:-1">Nome Z–A</option>
          <option value="category:1">Categoria</option>
          <option value="renewal:1">Rinnovo più vicino</option>
        </select>
        <button type="button" onClick={() => openEdit()} className={btnPri} style={{ background: COST_RED, borderColor: COST_RED }}>
          Aggiungi
        </button>
      </div>

      {error && !editing && (
        <p className="mb-3 text-sm" role="alert" style={{ color: COST_RED }}>
          {error}
        </p>
      )}

      {/* Mobile: schede compatte. */}
      <ul className="sm:hidden bg-white border border-[#dcd9d4]">
        {filtered.length === 0 ? (
          <li className="px-3 py-6 text-sm text-[#62605c]">
            {rows.length === 0 ? "Nessuno strumento ancora. Aggiungi il primo con il pulsante Aggiungi." : "Nessuno strumento trovato."}
          </li>
        ) : (
          filtered.map((r) => (
            <li key={r.id} className={`px-3 py-3 border-b border-[#dcd9d4] last:border-b-0 ${r.active ? "" : "opacity-45"}`}>
              <div className="flex items-baseline justify-between gap-3">
                <p className="min-w-0 font-semibold text-[16px] leading-tight">
                  {r.url ? (
                    <a href={r.url} target="_blank" rel="noopener noreferrer" className="underline-offset-4 hover:underline">
                      {r.name}
                    </a>
                  ) : (
                    r.name
                  )}
                </p>
                <p className="shrink-0 text-[18px] font-semibold tabular-nums">{eur(r.monthlyGrossEur)}</p>
              </div>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-[#62605c]">
                <span>{r.category}</span>
                <span>· {KIND_LABEL[r.kind] ?? r.kind}</span>
                {r.ficMatched && <span className="px-1.5 border border-[#0b0b0b] text-[#0b0b0b]">fatture</span>}
                {r.isLive && (
                  <span className="px-1.5 border" style={{ borderColor: COST_RED, color: COST_RED }}>
                    live
                  </span>
                )}
                <span className="ml-auto">al mese con IVA</span>
              </p>
              <p className="mt-1 flex flex-wrap gap-x-1.5 text-[13px] text-[#62605c] tabular-nums [&>span]:whitespace-nowrap">
                <span>Senza IVA {eur(r.monthlyEur)}</span>
                {r.vatRate !== null && <span>· IVA {r.vatRate.toLocaleString("it-IT")}%</span>}
                {r.vatRate === null && !r.readOnly && <span>· IVA da inserire</span>}
                {r.isLive && r.monthToDateEur !== null && <span>· {eur(r.monthToDateEur)} spesi questo mese (al mese = stima)</span>}
                {r.nextRenewal && <span>· rinnovo {fmtDate(r.nextRenewal)}</span>}
              </p>
              {!r.readOnly && (
                <p className="mt-1.5 flex gap-4 text-sm">
                  <button type="button" className="min-h-8 underline underline-offset-4" onClick={() => openEdit(r)}>
                    Modifica
                  </button>
                  <button type="button" className="min-h-8 underline underline-offset-4" onClick={() => toggle(r)}>
                    {r.active ? "Disattiva" : "Riattiva"}
                  </button>
                  <button type="button" className="min-h-8 underline underline-offset-4" style={{ color: COST_RED }} onClick={() => remove(r)}>
                    Elimina
                  </button>
                </p>
              )}
            </li>
          ))
        )}
      </ul>

      <div className="overflow-x-auto max-sm:hidden">
        <table className="w-full border-collapse bg-white border border-[#dcd9d4] max-sm:text-[13px]">
          <thead className="max-sm:hidden">
            <tr>
              {COLUMNS.map((c, i) => {
                const active = c.key !== null && sort?.key === c.key
                return (
                  <th
                    key={i}
                    aria-sort={active ? (sort!.dir === 1 ? "ascending" : "descending") : undefined}
                    className={`border-b border-[#dcd9d4] text-sm font-semibold whitespace-nowrap ${c.right ? "text-right" : "text-left"} ${c.key ? "p-0" : "px-3 py-2.5"}`}
                  >
                    {c.key ? (
                      <button
                        type="button"
                        onClick={() => toggleSort(c.key!)}
                        className={`w-full min-h-10 px-3 py-2.5 inline-flex items-center gap-1 cursor-pointer hover:text-[#0b0b0b] ${c.right ? "justify-end" : ""} ${active ? "text-[#0b0b0b]" : "text-[#62605c]"}`}
                        title="Ordina"
                      >
                        {c.label}
                        <span aria-hidden className="text-[11px] leading-none" style={active ? { color: COST_RED } : { opacity: 0.4 }}>
                          {active ? (sort!.dir === 1 ? "▲" : "▼") : "▲▼"}
                        </span>
                      </button>
                    ) : (
                      c.label
                    )}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-3 py-6 text-sm text-[#62605c]">
                  {rows.length === 0 ? "Nessuno strumento ancora. Aggiungi il primo abbonamento con il pulsante Aggiungi." : "Nessuno strumento trovato."}
                </td>
              </tr>
            ) : (
              filtered.map((r) => (
                <tr key={r.id} className={`max-sm:grid max-sm:py-2.5 max-sm:border-b max-sm:border-[#dcd9d4] ${r.active ? "" : "opacity-45"}`}>
                  <td data-l="Strumento" className="sm:min-w-[13em] max-sm:flow-root max-sm:empty:hidden max-sm:border-0 max-sm:py-0.5 max-sm:text-left max-sm:pl-[8em] max-sm:before:content-[attr(data-l)] max-sm:before:float-left max-sm:before:w-[7.5em] max-sm:before:-ml-[8em] max-sm:before:text-[#62605c] px-3 py-2.5 border-b border-[#dcd9d4] text-[15px]">
                    {r.url ? (
                      <a href={r.url} target="_blank" rel="noopener noreferrer" className="hover:underline underline-offset-4">
                        {r.name}
                      </a>
                    ) : (
                      r.name
                    )}
                    {r.notes && <span className="block text-sm text-[#62605c]">{r.notes}</span>}
                  </td>
                  <td data-l="Categoria" className="max-sm:flow-root max-sm:empty:hidden max-sm:border-0 max-sm:py-0.5 max-sm:text-left max-sm:pl-[8em] max-sm:before:content-[attr(data-l)] max-sm:before:float-left max-sm:before:w-[7.5em] max-sm:before:-ml-[8em] max-sm:before:text-[#62605c] px-3 py-2.5 border-b border-[#dcd9d4] text-[15px]">{r.category}</td>
                  <td data-l="Tipo" className="max-sm:flow-root max-sm:empty:hidden max-sm:border-0 max-sm:py-0.5 max-sm:text-left max-sm:pl-[8em] max-sm:before:content-[attr(data-l)] max-sm:before:float-left max-sm:before:w-[7.5em] max-sm:before:-ml-[8em] max-sm:before:text-[#62605c] px-3 py-2.5 border-b border-[#dcd9d4] text-[15px] whitespace-nowrap">
                    <span className="text-[13px] px-2 py-0.5 border border-[#dcd9d4]">{KIND_LABEL[r.kind] ?? r.kind}</span>
                    {r.ficMatched && (
                      <span className="ml-1.5 text-[13px] px-2 py-0.5 border border-[#0b0b0b]" title={`Importi dalle fatture di ${r.ficMatched}`}>
                        fatture
                      </span>
                    )}
                    {r.ficSupplier && !r.ficMatched && (
                      <span className="ml-1.5 text-[13px] text-[#62605c]" title="Nessuna spesa con questo fornitore negli ultimi 12 mesi">
                        fornitore non trovato
                      </span>
                    )}
                    {r.isLive && (
                      <span className="ml-1.5 text-[13px] px-2 py-0.5 border" style={{ borderColor: COST_RED, color: COST_RED }} title="Spesa letta in automatico">
                        live
                      </span>
                    )}
                  </td>
                  <td data-l="Costo" className="max-sm:flow-root max-sm:empty:hidden max-sm:border-0 max-sm:py-0.5 max-sm:text-left max-sm:pl-[8em] max-sm:before:content-[attr(data-l)] max-sm:before:float-left max-sm:before:w-[7.5em] max-sm:before:-ml-[8em] max-sm:before:text-[#62605c] px-3 py-2.5 border-b border-[#dcd9d4] text-[15px] text-right tabular-nums whitespace-nowrap">
                    {r.isLive && r.monthToDateEur !== null
                      ? `${eur(r.monthToDateEur)} questo mese`
                      : r.readOnly
                        ? "—"
                        : `${r.amount.toFixed(2)} ${r.currency}/${r.period}`}
                  </td>
                  <td data-l="Senza IVA" className="max-sm:flow-root max-sm:empty:hidden max-sm:border-0 max-sm:py-0.5 max-sm:text-left max-sm:pl-[8em] max-sm:before:content-[attr(data-l)] max-sm:before:float-left max-sm:before:w-[7.5em] max-sm:before:-ml-[8em] max-sm:before:text-[#62605c] px-3 py-2.5 border-b border-[#dcd9d4] text-[15px] text-right tabular-nums whitespace-nowrap">{eur(r.monthlyEur)}</td>
                  <td data-l="IVA" className="max-sm:flow-root max-sm:empty:hidden max-sm:border-0 max-sm:py-0.5 max-sm:text-left max-sm:pl-[8em] max-sm:before:content-[attr(data-l)] max-sm:before:float-left max-sm:before:w-[7.5em] max-sm:before:-ml-[8em] max-sm:before:text-[#62605c] px-3 py-2.5 border-b border-[#dcd9d4] text-[15px] text-right tabular-nums whitespace-nowrap text-[#62605c]">{r.vatRate === null ? (r.readOnly ? "" : "—") : `${r.vatRate.toLocaleString("it-IT")}%`}</td>
                  <td data-l="Con IVA" className="max-sm:flow-root max-sm:empty:hidden max-sm:border-0 max-sm:py-0.5 max-sm:text-left max-sm:pl-[8em] max-sm:before:content-[attr(data-l)] max-sm:before:float-left max-sm:before:w-[7.5em] max-sm:before:-ml-[8em] max-sm:before:text-[#62605c] px-3 py-2.5 border-b border-[#dcd9d4] text-[15px] text-right tabular-nums whitespace-nowrap">{eur(r.monthlyGrossEur)}</td>
                  <td data-l="Rinnovo" className="max-sm:flow-root max-sm:empty:hidden max-sm:border-0 max-sm:py-0.5 max-sm:text-left max-sm:pl-[8em] max-sm:before:content-[attr(data-l)] max-sm:before:float-left max-sm:before:w-[7.5em] max-sm:before:-ml-[8em] max-sm:before:text-[#62605c] px-3 py-2.5 border-b border-[#dcd9d4] text-[15px] whitespace-nowrap">{fmtDate(r.nextRenewal)}</td>
                  <td data-l="" className="max-sm:flow-root max-sm:empty:hidden max-sm:border-0 max-sm:py-0.5 max-sm:text-left max-sm:pl-[8em] max-sm:before:content-[attr(data-l)] max-sm:before:float-left max-sm:before:w-[7.5em] max-sm:before:-ml-[8em] max-sm:before:text-[#62605c] px-3 py-2.5 border-b border-[#dcd9d4] whitespace-nowrap text-right">
                    {!r.readOnly && (
                      <span className="inline-flex gap-1.5">
                        <button type="button" className={lnk} onClick={() => openEdit(r)}>
                          Modifica
                        </button>
                        <button type="button" className={lnk} onClick={() => toggle(r)}>
                          {r.active ? "Disattiva" : "Riattiva"}
                        </button>
                        <button type="button" className={lnk} onClick={() => remove(r)}>
                          Elimina
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-sm text-[#62605c]">
        Le API collegate con la chiave admin compaiono da sole, separate dagli abbonamenti dello stesso fornitore (es. ChatGPT Plus); per il mese in corso il valore al mese è la stima a fine mese. Per un abbonamento, la data di inizio serve a disegnare i mesi passati nel grafico.
      </p>

      {ficUnlinked.length > 0 && (
        <div className="mt-10">
          <h3 className="text-[18px] font-semibold mb-1">Da Fatture in Cloud, non ancora collegati</h3>
          <p className="text-sm text-[#62605c] mb-3">
            {ficUnlinked.length} fornitori con fatture negli ultimi 12 mesi. Aggiungi quelli che sono strumenti: gli importi reali arriveranno dalle fatture.
          </p>
          <input
            type="search"
            aria-label="Cerca fornitore"
            placeholder="Cerca fornitore"
            value={ficSearch}
            onChange={(e) => setFicSearch(e.target.value)}
            className="mb-3 w-full sm:w-80 min-h-11 px-3 border border-[#dcd9d4] bg-white text-base"
          />
          {fq && ficMatches.length === 0 && <p className="text-sm text-[#62605c] mb-3">Nessun fornitore trovato.</p>}
          <ul className="border-t border-[#dcd9d4]">
            {ficShown.map((f) => (
              <li key={f.name} className="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_auto_auto] gap-3 items-center py-2 border-b border-[#dcd9d4] text-[15px]">
                <span className="truncate">{f.name}</span>
                <span className="max-sm:hidden text-right tabular-nums whitespace-nowrap text-[#62605c]">{eur(f.total12)} / 12 mesi</span>
                <button
                  type="button"
                  className={lnk}
                  onClick={() =>
                    openEdit(undefined, {
                      name: f.name,
                      ficSupplier: f.name,
                      vatRate: f.vatRate === null ? "" : String(f.vatRate),
                      period: f.guessPeriod,
                      amount: (f.guessPeriod === "anno" ? f.total12 : f.lastAmount).toFixed(2),
                    })
                  }
                >
                  Aggiungi
                </button>
              </li>
            ))}
          </ul>
          {!fq && ficUnlinked.length > FIC_PREVIEW && (
            <button type="button" className={`${lnk} mt-3`} onClick={() => setFicAll((v) => !v)}>
              {ficAll ? "Mostra meno" : `Mostra tutti (${ficUnlinked.length})`}
            </button>
          )}
        </div>
      )}

      <dialog
        ref={dlg}
        onClose={() => setEditing(null)}
        className="m-auto border border-[#dcd9d4] bg-white text-[#0b0b0b] p-6 max-w-[460px] w-[calc(100%-32px)] backdrop:bg-black/60"
      >
        {d && (
          <form onSubmit={submit} className="grid gap-3">
            <h2 className="text-[22px] font-semibold">{editing?.id ? "Modifica strumento" : "Nuovo strumento"}</h2>
            <label className={lbl}>
              Nome
              <input required className={ctl} value={String(d.name ?? "")} onChange={(e) => set("name", e.target.value)} />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className={lbl}>
                Categoria
                <input required list="cost-categories" placeholder="AI, Hosting…" className={ctl} value={String(d.category ?? "")} onChange={(e) => set("category", e.target.value)} />
                <datalist id="cost-categories">
                  {categories.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </label>
              <label className={lbl}>
                Tipo
                <select className={ctl} value={d.kind} onChange={(e) => set("kind", e.target.value as ToolCostInput["kind"])}>
                  <option value="abbonamento">abbonamento</option>
                  <option value="api">api</option>
                  <option value="una_tantum">una tantum</option>
                </select>
              </label>
            </div>
            <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)] gap-3">
              <label className={lbl}>
                {d.kind === "api" ? "Stima mensile (senza IVA)" : "Importo senza IVA"}
                <input required type="number" step="0.01" min="0" inputMode="decimal" className={ctl} value={String(d.amount ?? "")} onChange={(e) => set("amount", e.target.value)} />
              </label>
              <label className={lbl}>
                IVA %
                <input type="number" step="0.01" min="0" max="100" inputMode="decimal" placeholder="es. 22" className={ctl} value={String(d.vatRate ?? "")} onChange={(e) => set("vatRate", e.target.value)} />
              </label>
              <label className={lbl}>
                Valuta
                <select className={ctl} value={d.currency} onChange={(e) => set("currency", e.target.value as ToolCostInput["currency"])}>
                  <option>EUR</option>
                  <option>USD</option>
                </select>
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className={lbl}>
                Periodo
                <select className={ctl} value={d.period} onChange={(e) => set("period", e.target.value as ToolCostInput["period"])}>
                  <option value="mese">al mese</option>
                  <option value="anno">all&apos;anno</option>
                </select>
              </label>
              <label className={lbl}>
                Rinnovo
                <input type="date" className={ctl} value={String(d.renewsOn ?? "")} onChange={(e) => set("renewsOn", e.target.value)} />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className={lbl}>
                Attivo da
                <input type="date" className={ctl} value={String(d.startedOn ?? "")} onChange={(e) => set("startedOn", e.target.value)} />
              </label>
              <label className={lbl}>
                Lettura automatica
                <select className={ctl} value={String(d.provider ?? "")} onChange={(e) => set("provider", e.target.value)}>
                  <option value="">nessuna</option>
                  <option value="anthropic">Anthropic API</option>
                  <option value="openai">OpenAI API</option>
                  <option value="fal">fal API</option>
                </select>
                {Boolean(d.provider) && d.kind !== "api" && (
                  <span className="text-xs">Vale solo per le voci di tipo api: un abbonamento resta al suo prezzo.</span>
                )}
              </label>
            </div>
            <label className={lbl}>
              Fornitore in Fatture in Cloud
              <input
                list="fic-suppliers"
                placeholder="es. Adobe Systems Software Ireland"
                className={ctl}
                value={String(d.ficSupplier ?? "")}
                onChange={(e) => set("ficSupplier", e.target.value)}
              />
              <datalist id="fic-suppliers">
                {ficUnlinked.map((f) => (
                  <option key={f.name} value={f.name} />
                ))}
              </datalist>
            </label>
            <label className={lbl}>
              Link alla fatturazione
              <input type="url" placeholder="https://" className={ctl} value={String(d.url ?? "")} onChange={(e) => set("url", e.target.value)} />
            </label>
            <label className={lbl}>
              Note
              <input className={ctl} value={String(d.notes ?? "")} onChange={(e) => set("notes", e.target.value)} />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={Boolean(d.active)} onChange={(e) => set("active", e.target.checked)} />
              Attivo (conta nel totale)
            </label>
            {error && (
              <p className="text-sm" role="alert" style={{ color: COST_RED }}>
                {error}
              </p>
            )}
            <div className="flex flex-wrap gap-2.5">
              <button type="submit" className={btnPri} style={{ background: COST_RED, borderColor: COST_RED }} disabled={isPending}>
                Salva
              </button>
              <button type="button" className={btn} onClick={close}>
                Chiudi
              </button>
            </div>
          </form>
        )}
      </dialog>
    </div>
  )
}
