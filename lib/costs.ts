
/**
 * Costi strumenti — helper lato server per /admin/costi.
 * Conversioni in euro e lettura automatica della spesa API dalle Admin API dei fornitori.
 * Le chiavi restano solo in env (Vercel), mai nel codice né nel client.
 */

export const KINDS = ["abbonamento", "api", "una_tantum"] as const
export const CURRENCIES = ["EUR", "USD"] as const
export const PERIODS = ["mese", "anno"] as const
export const PROVIDERS = ["anthropic", "openai"] as const

export type Provider = (typeof PROVIDERS)[number]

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
  /** Spesa in USD dal 1° del mese corrente (UTC) a oggi. */
  monthToDateUsd?: number
  /** Spesa in USD del mese precedente intero. */
  lastMonthUsd?: number
  error?: string
}

function monthStarts(now = new Date()) {
  const thisMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
  return { thisMonth, lastMonth }
}

const REVALIDATE = 60 * 60 // 1 ora: i report dei fornitori si aggiornano comunque con ritardo

/** Anthropic Admin API — GET /v1/organizations/cost_report. `amount` è in centesimi (stringa decimale). */
async function anthropicSpend(key: string): Promise<ProviderSpend> {
  const { thisMonth, lastMonth } = monthStarts()
  let mtd = 0
  let prev = 0
  let page: string | null = null
  for (let i = 0; i < 4; i++) {
    const url = new URL("https://api.anthropic.com/v1/organizations/cost_report")
    url.searchParams.set("starting_at", lastMonth.toISOString())
    url.searchParams.set("bucket_width", "1d")
    url.searchParams.set("limit", "31")
    if (page) url.searchParams.set("page", page)
    const res = await fetch(url, {
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
      next: { revalidate: REVALIDATE },
    })
    if (!res.ok) return { provider: "anthropic", configured: true, error: `HTTP ${res.status}` }
    const body = (await res.json()) as {
      data: { starting_at: string; results: { amount: string }[] }[]
      has_more: boolean
      next_page: string | null
    }
    for (const bucket of body.data) {
      const cents = bucket.results.reduce((s, r) => s + (Number(r.amount) || 0), 0)
      if (new Date(bucket.starting_at) >= thisMonth) mtd += cents
      else prev += cents
    }
    if (!body.has_more || !body.next_page) break
    page = body.next_page
  }
  return { provider: "anthropic", configured: true, monthToDateUsd: mtd / 100, lastMonthUsd: prev / 100 }
}

/** OpenAI Admin API — GET /v1/organization/costs. `amount.value` è in dollari. */
async function openaiSpend(key: string): Promise<ProviderSpend> {
  const { thisMonth, lastMonth } = monthStarts()
  let mtd = 0
  let prev = 0
  let page: string | null = null
  for (let i = 0; i < 4; i++) {
    const url = new URL("https://api.openai.com/v1/organization/costs")
    url.searchParams.set("start_time", String(Math.floor(lastMonth.getTime() / 1000)))
    url.searchParams.set("bucket_width", "1d")
    url.searchParams.set("limit", "62")
    if (page) url.searchParams.set("page", page)
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${key}` },
      next: { revalidate: REVALIDATE },
    })
    if (!res.ok) return { provider: "openai", configured: true, error: `HTTP ${res.status}` }
    const body = (await res.json()) as {
      data: { start_time: number; results: { amount?: { value?: number } }[] }[]
      has_more: boolean
      next_page: string | null
    }
    for (const bucket of body.data) {
      const usd = bucket.results.reduce((s, r) => s + (Number(r.amount?.value) || 0), 0)
      if (bucket.start_time * 1000 >= thisMonth.getTime()) mtd += usd
      else prev += usd
    }
    if (!body.has_more || !body.next_page) break
    page = body.next_page
  }
  return { provider: "openai", configured: true, monthToDateUsd: mtd, lastMonthUsd: prev }
}

export async function getProviderSpend(): Promise<Record<Provider, ProviderSpend>> {
  const run = async (p: Provider, key: string | undefined, fn: (k: string) => Promise<ProviderSpend>) => {
    if (!key) return { provider: p, configured: false } satisfies ProviderSpend
    try {
      return await fn(key)
    } catch (err) {
      console.error(`[costs] ${p} spend error:`, err instanceof Error ? err.message : err)
      return { provider: p, configured: true, error: "Connessione non riuscita" } satisfies ProviderSpend
    }
  }
  const [anthropic, openai] = await Promise.all([
    run("anthropic", process.env.ANTHROPIC_ADMIN_KEY, anthropicSpend),
    run("openai", process.env.OPENAI_ADMIN_KEY, openaiSpend),
  ])
  return { anthropic, openai }
}
