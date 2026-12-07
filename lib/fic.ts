import { unstable_cache } from "next/cache"
import { last12Months, monthKey, toEur } from "@/lib/costs"

/**
 * Fatture in Cloud — spese registrate (documenti ricevuti di tipo "expense") degli ultimi 12 mesi,
 * raggruppate per fornitore e per mese, in euro (imponibile, IVA esclusa).
 * Token manuale di sola lettura (scope received_documents:r) in env FIC_ACCESS_TOKEN; mai nel client.
 * Docs: https://developers.fattureincloud.it/docs/api-reference/
 */

const API = "https://api-v2.fattureincloud.it"

export interface FicSupplier {
  name: string
  /** Euro per mese, chiave "AAAA-MM". */
  months: Record<string, number>
  total: number
}

export interface FicExpenses {
  configured: boolean
  suppliers?: FicSupplier[]
  error?: string
}

class FicError extends Error {
  constructor(
    message: string,
    readonly status = 0
  ) {
    super(message)
  }
}

async function ficGet<T>(path: string, token: string, step: string): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    cache: "no-store",
  })
  if (!res.ok) {
    let detail = ""
    try {
      const b = (await res.json()) as { error?: { message?: string } }
      detail = b.error?.message?.slice(0, 160) ?? ""
    } catch {
      /* corpo non JSON */
    }
    throw new FicError(`${step}: HTTP ${res.status}${detail ? ` · ${detail}` : ""}`, res.status)
  }
  return (await res.json()) as T
}

/**
 * Aziende da provare. /user/companies elenca TUTTE le aziende dell'utente, ma il token personale
 * vale solo per quelle scelte in "Applicazioni collegate": sulle altre l'API risponde 403.
 * Con FIC_COMPANY_ID si usa solo quella.
 */
async function companyIds(token: string): Promise<{ id: number; name: string }[]> {
  const fromEnv = Number(process.env.FIC_COMPANY_ID)
  if (Number.isFinite(fromEnv) && fromEnv > 0) return [{ id: fromEnv, name: "FIC_COMPANY_ID" }]
  const body = await ficGet<{ data: { companies: { id: number; name?: string }[] } }>("/user/companies", token, "elenco aziende")
  const list = body.data.companies.map((c) => ({ id: c.id, name: c.name ?? String(c.id) }))
  if (list.length === 0) throw new FicError("Nessuna azienda collegata al token")
  return list
}

interface ReceivedDoc {
  date: string
  amount_net: number | null
  entity?: { name?: string | null } | null
  currency?: { id?: string | null } | null
}

async function loadCompanyExpenses(token: string, cid: number): Promise<FicSupplier[]> {
  const keys = last12Months()
  const from = `${keys[0]}-01`
  const bySupplier = new Map<string, FicSupplier>()
  for (let page = 1; page <= 30; page++) {
    const qs = new URLSearchParams({
      type: "expense",
      fields: "date,amount_net,entity,currency",
      q: `date >= '${from}'`,
      sort: "date",
      per_page: "100",
      page: String(page),
    })
    const body = await ficGet<{ data: ReceivedDoc[]; current_page: number; last_page: number }>(
      `/c/${cid}/received_documents?${qs}`,
      token,
      "spese"
    )
    for (const d of body.data) {
      const name = d.entity?.name?.trim()
      if (!name || !d.date) continue
      const k = monthKey(new Date(`${d.date}T00:00:00Z`))
      if (!keys.includes(k)) continue
      const eur = toEur(Number(d.amount_net) || 0, d.currency?.id === "USD" ? "USD" : "EUR")
      const s = bySupplier.get(name) ?? { name, months: {}, total: 0 }
      s.months[k] = (s.months[k] ?? 0) + eur
      s.total += eur
      bySupplier.set(name, s)
    }
    if (body.current_page >= body.last_page) break
  }
  return [...bySupplier.values()].sort((a, b) => b.total - a.total)
}

async function loadExpenses(token: string): Promise<FicSupplier[]> {
  const companies = await companyIds(token)
  let last: unknown
  for (const c of companies) {
    try {
      return await loadCompanyExpenses(token, c.id)
    } catch (err) {
      // 403 su un'azienda non autorizzata per questo token: si prova la successiva.
      if (err instanceof FicError && err.status === 403 && companies.length > 1) {
        last = err
        continue
      }
      throw err
    }
  }
  throw last instanceof FicError
    ? new FicError(`${last.message} (provate ${companies.length} aziende)`, 403)
    : new FicError("Nessuna azienda accessibile")
}

// 1 ora di cache: le spese si registrano a mano o arrivano dallo SDI, non serve rileggerle a ogni visita.
const cachedExpenses = unstable_cache(async () => loadExpenses(process.env.FIC_ACCESS_TOKEN!), ["fic-expenses-v1"], {
  revalidate: 60 * 60,
})

export async function getFicExpenses(): Promise<FicExpenses> {
  if (!process.env.FIC_ACCESS_TOKEN) return { configured: false }
  try {
    return { configured: true, suppliers: await cachedExpenses() }
  } catch (err) {
    console.error("[fic] expenses error:", err instanceof Error ? err.message : err)
    return { configured: true, error: err instanceof FicError ? err.message : "Connessione non riuscita" }
  }
}

/** Trova il fornitore: confronto senza maiuscole, prima esatto poi "contiene". */
export function findSupplier(suppliers: FicSupplier[], name: string): FicSupplier | undefined {
  const n = name.trim().toLowerCase()
  if (!n) return undefined
  return suppliers.find((s) => s.name.toLowerCase() === n) ?? suppliers.find((s) => s.name.toLowerCase().includes(n))
}
