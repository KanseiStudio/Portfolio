import { unstable_cache } from "next/cache"
import { last12Months, toEur } from "@/lib/costs"

/**
 * Fatture in Cloud — spese registrate e documenti da registrare (fatture SDI) degli ultimi 12 mesi,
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
  /** IVA totale delle fatture (euro), per proporre l'aliquota. */
  vat: number
}

/** Conteggi per capire cosa ha letto la sincronizzazione (mostrati nella pagina). */
export interface FicStats {
  company: string
  /** Spese restituite dall'API (tutte le date lette). */
  read: number
  /** Spese negli ultimi 12 mesi. */
  inWindow: number
  /** Spese degli ultimi 12 mesi senza fornitore. */
  noSupplier: number
  /** Di cui ancora in "Documenti da registrare" (fatture elettroniche SDI non registrate). */
  pending: number
  /** Errore nella lettura dei documenti da registrare (le spese registrate restano valide). */
  pendingError?: string
}

export interface FicExpenses {
  configured: boolean
  suppliers?: FicSupplier[]
  stats?: FicStats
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
  date?: string | null
  amount_net?: number | null
  amount_gross?: number | null
  amount_vat?: number | null
  entity?: { name?: string | null } | null
  /** Solo nei documenti da registrare: il fornitore non sta in entity. */
  supplier_name?: string | null
  subject?: string | null
  currency?: { id?: string | null } | null
}

interface CompanyResult {
  suppliers: FicSupplier[]
  stats: FicStats
}

/**
 * Nessun filtro "q" né "fields": il filtro sulle date non è documentato per i campi data e
 * "fields" può togliere i dati del fornitore. Si leggono le spese dalla più recente
 * e ci si ferma quando si esce dalla finestra dei 12 mesi.
 */
/**
 * Nome fornitore: entity.name (spese registrate), supplier_name (documenti da registrare),
 * altrimenti dall'oggetto "Fattura 123 da FORNITORE".
 */
function supplierName(d: ReceivedDoc): string | undefined {
  const direct = d.entity?.name?.trim() || d.supplier_name?.trim()
  if (direct) return direct
  return d.subject?.match(/\sda\s+(.+)$/i)?.[1]?.trim() || undefined
}

/** Imponibile: amount_net, altrimenti lordo meno IVA, altrimenti lordo. */
function netAmount(d: ReceivedDoc): number {
  if (d.amount_net != null) return Number(d.amount_net) || 0
  const gross = Number(d.amount_gross) || 0
  return d.amount_vat != null ? gross - (Number(d.amount_vat) || 0) : gross
}

/**
 * Legge una lista di documenti ricevuti dalla più recente e si ferma all'uscita dalla finestra dei 12 mesi.
 * Nessun filtro "q" né "fields": il filtro sulle date non è documentato e "fields" può togliere il fornitore.
 */
async function readDocs(
  token: string,
  path: string,
  step: string,
  onDoc: (d: ReceivedDoc) => void
): Promise<void> {
  const from = `${last12Months()[0]}-01`
  for (let page = 1; page <= 30; page++) {
    const qs = new URLSearchParams({ type: "expense", fieldset: "detailed", sort: "-date", per_page: "100", page: String(page) })
    const body = await ficGet<{ data: ReceivedDoc[] | null; current_page?: number; last_page?: number }>(
      `${path}?${qs}`,
      token,
      step
    )
    const docs = body.data ?? []
    let older = false
    for (const d of docs) {
      if (d.date && d.date < from) older = true
      onDoc(d)
    }
    if (older || docs.length === 0 || (body.current_page ?? 1) >= (body.last_page ?? 1)) break
  }
}

/**
 * Spese registrate (Acquisti) + documenti da registrare (fatture elettroniche arrivate dallo SDI
 * e non ancora registrate). Un documento registrato esce dai "da registrare": niente doppi conteggi.
 */
async function loadCompanyExpenses(token: string, company: { id: number; name: string }): Promise<CompanyResult> {
  const keys = last12Months()
  const bySupplier = new Map<string, FicSupplier>()
  const stats: FicStats = { company: company.name, read: 0, inWindow: 0, noSupplier: 0, pending: 0 }
  const add = (pending: boolean) => (d: ReceivedDoc) => {
    stats.read++
    const k = d.date?.slice(0, 7)
    if (!k || !keys.includes(k)) return
    stats.inWindow++
    if (pending) stats.pending++
    const name = supplierName(d)
    if (!name) {
      stats.noSupplier++
      return
    }
    const eur = toEur(netAmount(d), d.currency?.id === "USD" ? "USD" : "EUR")
    const cur = d.currency?.id === "USD" ? "USD" : "EUR"
    const vat =
      d.amount_vat != null
        ? toEur(Number(d.amount_vat) || 0, cur)
        : d.amount_gross != null && d.amount_net != null
          ? toEur((Number(d.amount_gross) || 0) - (Number(d.amount_net) || 0), cur)
          : 0
    const s = bySupplier.get(name) ?? { name, months: {}, total: 0, vat: 0 }
    s.months[k] = (s.months[k] ?? 0) + eur
    s.total += eur
    s.vat += vat
    bySupplier.set(name, s)
  }
  await readDocs(token, `/c/${company.id}/received_documents`, "spese", add(false))
  try {
    await readDocs(token, `/c/${company.id}/received_documents/pending`, "da registrare", add(true))
  } catch (err) {
    if (!(err instanceof FicError)) throw err
    stats.pendingError = err.message
  }
  return { suppliers: [...bySupplier.values()].sort((a, b) => b.total - a.total), stats }
}

/**
 * Prova le aziende in ordine: salta quelle non autorizzate (403) e, con più aziende,
 * preferisce la prima che ha spese negli ultimi 12 mesi.
 */
async function loadExpenses(token: string): Promise<CompanyResult> {
  const companies = await companyIds(token)
  let firstOk: CompanyResult | undefined
  let last: unknown
  for (const c of companies) {
    try {
      const r = await loadCompanyExpenses(token, c)
      if (r.stats.inWindow > 0) return r
      firstOk ??= r
    } catch (err) {
      if (err instanceof FicError && err.status === 403 && companies.length > 1) {
        last = err
        continue
      }
      throw err
    }
  }
  if (firstOk) return firstOk
  throw last instanceof FicError
    ? new FicError(`${last.message} (provate ${companies.length} aziende)`, 403)
    : new FicError("Nessuna azienda accessibile")
}

// 1 ora di cache: le spese si registrano a mano o arrivano dallo SDI, non serve rileggerle a ogni visita.
const cachedExpenses = unstable_cache(async () => loadExpenses(process.env.FIC_ACCESS_TOKEN!), ["fic-expenses-v4"], {
  revalidate: 60 * 60,
})

export async function getFicExpenses(): Promise<FicExpenses> {
  if (!process.env.FIC_ACCESS_TOKEN) return { configured: false }
  try {
    const r = await cachedExpenses()
    return { configured: true, suppliers: r.suppliers, stats: r.stats }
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
