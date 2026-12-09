import { unstable_cache } from "next/cache"


/**
 * Costi strumenti — helper lato server per /admin/costi.
 * Conversioni in euro e lettura automatica della spesa API dalle Admin API dei fornitori.
 * Le chiavi restano solo in env (Vercel), mai nel codice né nel client.
 */

export const KINDS = ["abbonamento", "api", "una_tantum"] as const
export const CURRENCIES = ["EUR", "USD"] as const
export const PERIODS = ["mese", "anno"] as const
export const PROVIDERS = ["anthropic", "openai", "fal"] as const

export type Provider = (typeof PROVIDERS)[number]

export const PROVIDER_LABEL: Record<Provider, string> = { anthropic: "Anthropic API", openai: "OpenAI API", fal: "fal API" }

/** Variabile d'ambiente (Vercel) con la chiave di lettura della spesa per ogni fornitore. */
export const PROVIDER_ENV: Record<Provider, string> = {
  anthropic: "ANTHROPIC_ADMIN_KEY",
  openai: "OPENAI_ADMIN_KEY",
  fal: "FAL_ADMIN_KEY",
}

export function usdEurRate(): number {
  const r = Number(process.env.COSTS_USD_EUR_RATE)
  return Number.isFinite(r) && r > 0 ? r : 0.92
}

export function monthlyBudgetEur(): number | null {
  const b = Number(process.env.COSTS_MONTHLY_BUDGET_EUR)
  return Number.isFinite(b) && b > 0 ? b : null
}

export function toEur(amount: number, currency: string, rate = usdEurRate()): number {
  return currency === "USD" ? amount * rate : amount
}

/** Quota mensile in euro di una voce (le spese una tantum non pesano sul mese). */
export function monthlyEur(
  t: { amount: number; currency: string; period: string; kind: string },
  rate = usdEurRate()
): number {
  if (t.kind === "una_tantum") return 0
  const eur = toEur(t.amount, t.currency, rate)
  return t.period === "anno" ? eur / 12 : eur
}

export interface ProviderSpend {
  provider: Provider
  configured: boolean
  /** Spesa in USD per mese, chiave "AAAA-MM" (UTC), ultimi 12 mesi incluso il corrente. */
  monthsUsd?: Record<string, number>
  /** Spesa in USD dal 1° del mese corrente (UTC) a oggi. */
  monthToDateUsd?: number
  /** Spesa in USD del mese precedente intero. */
  lastMonthUsd?: number
  /** Spesa in USD per giorno, chiave "AAAA-MM-GG" (UTC). Solo per i fornitori letti a giorni. */
  daysUsd?: Record<string, number>
  error?: string
}

/** Spesa letta da un fornitore: per mese e, quando disponibile, per giorno. */
interface SpendData {
  months: Record<string, number>
  days?: Record<string, number>
}

export const monthKey = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`
export const dayKey = (d: Date) => d.toISOString().slice(0, 10)

/** Le chiavi "AAAA-MM" degli ultimi 12 mesi, dal più vecchio al corrente. */
export function last12Months(now = new Date()): string[] {
  return Array.from({ length: 12 }, (_, i) => monthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11 + i, 1))))
}

function windowStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1))
}

class ProviderError extends Error {}

/** Messaggio leggibile da una risposta di errore (codice HTTP + codice/messaggio del fornitore, mai la chiave). */
async function describeError(res: Response): Promise<string> {
  let detail = ""
  try {
    const body = (await res.json()) as { error?: { code?: string; type?: string; message?: string } }
    const e = body.error
    detail = e?.code || e?.type || ""
    if (e?.message) detail += (detail ? ": " : "") + e.message.slice(0, 160)
  } catch {
    /* corpo non JSON */
  }
  return `HTTP ${res.status}${detail ? ` · ${detail}` : ""}`
}

/** fetch con un solo nuovo tentativo sui 429 (rispetta Retry-After fino a 5 s). */
async function getJson<T>(url: URL, headers: Record<string, string>): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, { headers, cache: "no-store" })
    if (res.ok) return (await res.json()) as T
    if (res.status === 429 && attempt === 0) {
      const wait = Math.min(5, Number(res.headers.get("retry-after")) || 2)
      await new Promise((r) => setTimeout(r, wait * 1000))
      continue
    }
    throw new ProviderError(await describeError(res))
  }
  throw new ProviderError("HTTP 429")
}

/** Anthropic Admin API — GET /v1/organizations/cost_report. `amount` è in centesimi (stringa decimale). */
async function anthropicMonths(key: string): Promise<SpendData> {
  const months: Record<string, number> = {}
  const days: Record<string, number> = {}
  let page: string | null = null
  for (let i = 0; i < 14; i++) {
    const url = new URL("https://api.anthropic.com/v1/organizations/cost_report")
    url.searchParams.set("starting_at", windowStart().toISOString())
    url.searchParams.set("bucket_width", "1d")
    url.searchParams.set("limit", "31")
    if (page) url.searchParams.set("page", page)
    const body = await getJson<{
      data: { starting_at: string; results: { amount: string }[] }[]
      has_more: boolean
      next_page: string | null
    }>(url, { "x-api-key": key, "anthropic-version": "2023-06-01" })
    for (const b of body.data) {
      const d = new Date(b.starting_at)
      const usd = b.results.reduce((s, r) => s + (Number(r.amount) || 0), 0) / 100
      months[monthKey(d)] = (months[monthKey(d)] ?? 0) + usd
      days[dayKey(d)] = (days[dayKey(d)] ?? 0) + usd
    }
    if (!body.has_more || !body.next_page) break
    page = body.next_page
  }
  return { months, days }
}

/** OpenAI Admin API — GET /v1/organization/costs. `amount.value` è in dollari. */
async function openaiMonths(key: string): Promise<SpendData> {
  const months: Record<string, number> = {}
  const days: Record<string, number> = {}
  let page: string | null = null
  for (let i = 0; i < 4; i++) {
    const url = new URL("https://api.openai.com/v1/organization/costs")
    url.searchParams.set("start_time", String(Math.floor(windowStart().getTime() / 1000)))
    url.searchParams.set("bucket_width", "1d")
    url.searchParams.set("limit", "180")
    if (page) url.searchParams.set("page", page)
    const body = await getJson<{
      data: { start_time: number; results: { amount?: { value?: number } }[] }[]
      has_more: boolean
      next_page: string | null
    }>(url, { Authorization: `Bearer ${key}` })
    for (const b of body.data) {
      const d = new Date(b.start_time * 1000)
      const usd = b.results.reduce((s, r) => s + (Number(r.amount?.value) || 0), 0)
      months[monthKey(d)] = (months[monthKey(d)] ?? 0) + usd
      days[dayKey(d)] = (days[dayKey(d)] ?? 0) + usd
    }
    if (!body.has_more || !body.next_page) break
    page = body.next_page
  }
  return { months, days }
}

/**
 * fal Platform API — GET /v1/models/usage, bucket mensili. Serve una chiave con preset BILLING
 * (o FULL / permesso billing:usage:read). `cost_total` è già al netto degli sconti, in `currency` (USD).
 */
async function falMonths(key: string): Promise<SpendData> {
  const months: Record<string, number> = {}
  let cursor: string | null = null
  for (let i = 0; i < 20; i++) {
    const url = new URL("https://api.fal.ai/v1/models/usage")
    url.searchParams.set("start", windowStart().toISOString().slice(0, 10))
    url.searchParams.set("timeframe", "month")
    url.searchParams.set("timezone", "UTC")
    url.searchParams.set("expand", "time_series")
    url.searchParams.set("limit", "100")
    if (cursor) url.searchParams.set("cursor", cursor)
    const body = await getJson<{
      time_series?: {
        bucket: string
        results: { cost_total?: number; cost?: number; quantity?: number; unit_price?: number; currency?: string }[]
      }[]
      has_more?: boolean
      next_cursor?: string | null
    }>(url, { Authorization: `Key ${key}` })
    for (const b of body.time_series ?? []) {
      // "AAAA-MM-..." già in UTC: si prende il mese dalla stringa per non spostarlo col fuso.
      const k = /^\d{4}-\d{2}/.test(b.bucket) ? b.bucket.slice(0, 7) : monthKey(new Date(b.bucket))
      const usd = b.results.reduce((sum, r) => {
        const v = r.cost_total ?? r.cost ?? (r.quantity ?? 0) * (r.unit_price ?? 0)
        const n = Number(v) || 0
        return sum + (r.currency && r.currency !== "USD" ? n / usdEurRate() : n)
      }, 0)
      months[k] = (months[k] ?? 0) + usd
    }
    if (!body.has_more || !body.next_cursor) break
    cursor = body.next_cursor
  }
  return { months }
}

/** fal Platform API — GET /v1/account/billing?expand=credits: credito prepagato residuo (permesso Billing → Balance). */
async function falBalance(key: string): Promise<{ amount: number; currency: string }> {
  const url = new URL("https://api.fal.ai/v1/account/billing")
  url.searchParams.set("expand", "credits")
  const body = await getJson<{ credits?: { current_balance: number; currency: string } }>(url, { Authorization: `Key ${key}` })
  if (!body.credits) throw new ProviderError("saldo non restituito")
  return { amount: Number(body.credits.current_balance) || 0, currency: body.credits.currency || "USD" }
}

// Cache di 1 ora per fornitore: i report si aggiornano comunque con ritardo, ed evita i 429
// ricaricando la pagina. Un errore non viene messo in cache (unstable_cache non salva le eccezioni).
const REVALIDATE = 60 * 60
const cachedAnthropic = unstable_cache(
  async () => anthropicMonths(process.env.ANTHROPIC_ADMIN_KEY!),
  ["costs-anthropic-months-v3"],
  { revalidate: REVALIDATE }
)
const cachedOpenai = unstable_cache(
  async () => openaiMonths(process.env.OPENAI_ADMIN_KEY!),
  ["costs-openai-months-v3"],
  { revalidate: REVALIDATE }
)
const cachedFal = unstable_cache(async () => falMonths(process.env.FAL_ADMIN_KEY!), ["costs-fal-months-v2"], {
  revalidate: REVALIDATE,
})

export async function getProviderSpend(): Promise<Record<Provider, ProviderSpend>> {
  const now = new Date()
  const thisKey = monthKey(now)
  const lastKey = monthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)))
  const run = async (p: Provider, key: string | undefined, fn: () => Promise<SpendData>): Promise<ProviderSpend> => {
    if (!key) return { provider: p, configured: false }
    try {
      const { months: monthsUsd, days: daysUsd } = await fn()
      return {
        provider: p,
        configured: true,
        monthsUsd,
        daysUsd,
        monthToDateUsd: monthsUsd[thisKey] ?? 0,
        lastMonthUsd: monthsUsd[lastKey] ?? 0,
      }
    } catch (err) {
      const msg = err instanceof ProviderError ? err.message : "Connessione non riuscita"
      console.error(`[costs] ${p} spend error:`, err instanceof Error ? err.message : err)
      return { provider: p, configured: true, error: msg }
    }
  }
  const [anthropic, openai, fal] = await Promise.all([
    run("anthropic", process.env.ANTHROPIC_ADMIN_KEY, cachedAnthropic),
    run("openai", process.env.OPENAI_ADMIN_KEY, cachedOpenai),
    run("fal", process.env.FAL_ADMIN_KEY, cachedFal),
  ])
  return { anthropic, openai, fal }
}

// ---------- Credito residuo ----------
// Solo fal espone il saldo prepagato via API. Per Anthropic e OpenAI non esiste un endpoint:
// si inserisce a mano il credito visto in Console a una data, e la dashboard sottrae la spesa
// letta in automatico dai giorni successivi.

export interface ProviderBalance {
  provider: Provider
  /** "api" = letto dal fornitore; "stima" = credito inserito a mano meno la spesa successiva; "nessuno" = da inserire. */
  source: "api" | "stima" | "nessuno"
  balanceUsd?: number
  /** Solo per le stime: credito inserito e data. */
  manualUsd?: number
  asOf?: string
  /** Spesa sottratta dalla data inserita (USD). */
  spentSinceUsd?: number
  /** Spesa media giornaliera degli ultimi 30 giorni (USD), per stimare quanto dura il credito. */
  dailyUsd?: number
  error?: string
}

const cachedFalBalance = unstable_cache(async () => falBalance(process.env.FAL_ADMIN_KEY!), ["costs-fal-balance-v1"], {
  revalidate: 10 * 60,
})

/** Spesa media giornaliera degli ultimi 30 giorni completi (o del mese in corso se mancano i giorni). */
function dailyAverage(s: ProviderSpend, now = new Date()): number | undefined {
  if (s.daysUsd) {
    let sum = 0
    for (let i = 1; i <= 30; i++) sum += s.daysUsd[dayKey(new Date(now.getTime() - i * 864e5))] ?? 0
    return sum / 30
  }
  if (s.monthToDateUsd !== undefined) return s.monthToDateUsd / Math.max(1, now.getUTCDate())
  return undefined
}

export async function getProviderBalances(
  spend: Record<Provider, ProviderSpend>,
  manual: { provider: string; amountUsd: number; asOf: Date }[]
): Promise<ProviderBalance[]> {
  const now = new Date()
  return Promise.all(
    PROVIDERS.map(async (p): Promise<ProviderBalance> => {
      const s = spend[p]
      const dailyUsd = s.error ? undefined : dailyAverage(s, now)
      let apiError: string | undefined
      if (p === "fal" && process.env.FAL_ADMIN_KEY) {
        try {
          const b = await cachedFalBalance()
          return { provider: p, source: "api", balanceUsd: b.currency === "USD" ? b.amount : b.amount / usdEurRate(), dailyUsd }
        } catch (err) {
          apiError = err instanceof ProviderError ? err.message : "Connessione non riuscita"
          console.error("[costs] fal balance error:", err instanceof Error ? err.message : err)
        }
      }
      const m = manual.find((x) => x.provider === p)
      if (!m) return { provider: p, source: "nessuno", dailyUsd, error: apiError }
      const asOf = dayKey(m.asOf)
      // Spesa dal giorno dopo la data inserita: il credito letto in Console quel giorno include già i consumi fino a quel momento.
      let spentSinceUsd: number | undefined
      if (s.daysUsd) {
        spentSinceUsd = Object.entries(s.daysUsd).reduce((sum, [d, v]) => (d > asOf ? sum + v : sum), 0)
      } else if (s.monthsUsd) {
        // Solo dati mensili: si contano i mesi interi successivi e il mese della data in proporzione ai giorni restanti.
        const asOfMonth = asOf.slice(0, 7)
        const dim = new Date(Date.UTC(m.asOf.getUTCFullYear(), m.asOf.getUTCMonth() + 1, 0)).getUTCDate()
        spentSinceUsd = Object.entries(s.monthsUsd).reduce((sum, [k, v]) => {
          if (k > asOfMonth) return sum + v
          if (k === asOfMonth) {
            const elapsed = k === monthKey(now) ? now.getUTCDate() : dim
            const after = Math.max(0, elapsed - m.asOf.getUTCDate())
            return sum + (elapsed > 0 ? (v * after) / elapsed : 0)
          }
          return sum
        }, 0)
      }
      return {
        provider: p,
        source: "stima",
        manualUsd: m.amountUsd,
        asOf,
        spentSinceUsd,
        balanceUsd: spentSinceUsd === undefined ? undefined : m.amountUsd - spentSinceUsd,
        dailyUsd,
        error: apiError ?? (s.error ? `spesa non letta (${s.error})` : !s.configured ? `manca ${PROVIDER_ENV[p]}` : undefined),
      }
    })
  )
}
