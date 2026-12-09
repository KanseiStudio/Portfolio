import type { Metadata } from "next"
import { Saira } from "next/font/google"
import { prisma } from "@/lib/prisma"
import { AdminHeader } from "@/app/admin/_components/AdminHeader"
import { CostsManager, type CostRow, type FicSuggestion } from "@/app/admin/_components/CostsManager"
import { CostsChart, type ChartMonth } from "@/app/admin/_components/CostsChart"
import { CreditCards, type CreditCard } from "@/app/admin/_components/CreditCards"
import {
  getProviderSpend,
  getProviderBalances,
  PROVIDERS,
  PROVIDER_ENV,
  PROVIDER_LABEL,
  last12Months,
  monthKey,
  monthlyBudgetEur,
  monthlyEur,
  toEur,
  usdEurRate,
  type Provider,
} from "@/lib/costs"
import { catColor, COST_RED as RED } from "@/lib/cost-colors"
import { findSupplier, getFicExpenses } from "@/lib/fic"

export const metadata: Metadata = {
  title: "Costi strumenti · Admin",
  robots: { index: false, follow: false, nocache: true },
}

export const dynamic = "force-dynamic"

// Stessa lettera del prototipo approvato: Saira, nero, rosso Kansei come unico accento.
const saira = Saira({ subsets: ["latin"], weight: ["300", "400", "600", "700"], display: "swap" })


const eur = (n: number) =>
  n.toLocaleString("it-IT", { style: "currency", currency: "EUR", maximumFractionDigits: n >= 1000 ? 0 : 2 })

/** Prossima data di rinnovo ≥ oggi, facendo avanzare quella salvata di mese in mese o di anno in anno. */
function nextRenewal(d: Date | null, period: string, today: Date): Date | null {
  if (!d) return null
  const r = new Date(d)
  for (let i = 0; i < 600 && r < today; i++) {
    if (period === "anno") r.setUTCFullYear(r.getUTCFullYear() + 1)
    else r.setUTCMonth(r.getUTCMonth() + 1)
  }
  return r
}

/** Arrotonda l'aliquota proposta alle più comuni (0, 4, 5, 10, 22) se vicina. */
function guessVat(net: number, vat: number): number | null {
  if (net <= 0) return null
  const r = (vat / net) * 100
  const near = [0, 4, 5, 10, 22].find((x) => Math.abs(x - r) < 1)
  return near ?? Math.round(r * 100) / 100
}

export default async function AdminCostsPage({ searchParams }: { searchParams: Promise<{ iva?: string }> }) {
  const withVat = (await searchParams).iva === "con"
  const [tools, spend, fic, credits] = await Promise.all([
    prisma.toolCost.findMany({ orderBy: [{ active: "desc" }, { category: "asc" }, { name: "asc" }] }),
    getProviderSpend(),
    getFicExpenses(),
    // Sulle Preview la migration non gira: senza la tabella la pagina resta usabile, solo senza crediti manuali.
    prisma.providerCredit.findMany().catch((err) => {
      console.error("[costs] provider_credits non leggibile:", err instanceof Error ? err.message : err)
      return []
    }),
  ])
  const balances = await getProviderBalances(
    spend,
    credits.map((c) => ({ provider: c.provider, amountUsd: Number(c.amountUsd), asOf: c.asOf }))
  )
  const ficSuppliers = fic.suppliers ?? []

  const rate = usdEurRate()
  const budget = monthlyBudgetEur()
  const now = new Date()
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate()
  const dayOfMonth = now.getUTCDate()
  const months = last12Months(now)
  const thisKey = monthKey(now)

  const live = (p: string | null) => {
    if (!p) return null
    const s = spend[p as Provider]
    return s && s.monthsUsd && !s.error ? s : null
  }
  /** Serie dei 12 mesi in euro per un fornitore letto in automatico; il mese corrente è proiettato a fine mese. */
  const providerSeries = (p: Provider) => {
    const s = live(p)!
    return months.map((k) => {
      const usd = s.monthsUsd![k] ?? 0
      return toEur(k === thisKey ? (usd / dayOfMonth) * daysInMonth : usd, "USD", rate)
    })
  }

  // ---- righe della tabella + serie per il grafico ----
  // values = imponibile; gross = con IVA (aliquota della voce).
  const series: { category: string; values: number[]; gross: number[] }[] = []
  const rows: CostRow[] = tools.map((t) => {
    const amount = Number(t.amount)
    const vatRate = t.vatRate === null ? null : Number(t.vatRate)
    const vf = 1 + (vatRate ?? 0) / 100
    const manual = monthlyEur({ amount, currency: t.currency, period: t.period, kind: t.kind }, rate)
    // La lettura automatica sostituisce l'importo solo per le voci di tipo "api": un abbonamento
    // (es. ChatGPT Plus) resta al suo prezzo anche se è collegato allo stesso fornitore.
    const auto = t.kind === "api" ? live(t.provider) : null
    const supplier = !auto && t.ficSupplier ? findSupplier(ficSuppliers, t.ficSupplier) : undefined
    // Priorità: API lette in automatico → fatture registrate in Fatture in Cloud → stima manuale.
    // Con le fatture, i mesi passati sono gli importi reali; il mese in corso è la stima finché
    // la fattura del mese non arriva (o la supera).
    const values = auto
      ? providerSeries(t.provider as Provider)
      : supplier
        ? months.map((k) => (k === thisKey ? Math.max(manual, supplier.months[k] ?? 0) : supplier.months[k] ?? 0))
        : months.map((k) => (t.startedOn && k < monthKey(t.startedOn) ? 0 : manual))
    if (t.active) series.push({ category: t.category, values, gross: values.map((v) => v * vf) })
    const renew = nextRenewal(t.renewsOn, t.period, today)
    return {
      id: t.id,
      name: t.name,
      category: t.category,
      kind: t.kind,
      amount,
      currency: t.currency,
      period: t.period,
      renewsOn: t.renewsOn ? t.renewsOn.toISOString().slice(0, 10) : "",
      startedOn: t.startedOn ? t.startedOn.toISOString().slice(0, 10) : "",
      nextRenewal: renew ? renew.toISOString().slice(0, 10) : null,
      provider: t.provider ?? "",
      ficSupplier: t.ficSupplier ?? "",
      ficMatched: supplier?.name ?? null,
      url: t.url ?? "",
      notes: t.notes ?? "",
      active: t.active,
      vatRate,
      monthlyEur: t.active ? values[11] : 0,
      monthlyGrossEur: t.active ? values[11] * vf : 0,
      renewalEur: toEur(amount, t.currency, rate) * (withVat ? vf : 1),
      isLive: Boolean(auto),
      monthToDateEur: auto ? toEur(auto.monthToDateUsd ?? 0, "USD", rate) : null,
      readOnly: false,
    }
  })

  // Le API collegate con la chiave contano sempre, anche senza una voce in tabella.
  // Se la lettura non riesce, la riga resta in tabella con l'errore invece di sparire.
  for (const p of PROVIDERS) {
    const sp = spend[p]
    if (sp.configured && sp.error && !tools.some((t) => t.provider === p && t.active && t.kind === "api")) {
      rows.push({
        id: `auto-${p}`,
        name: PROVIDER_LABEL[p],
        category: "AI",
        kind: "api",
        amount: 0,
        currency: "USD",
        period: "mese",
        renewsOn: "",
        startedOn: "",
        nextRenewal: null,
        provider: p,
        ficSupplier: "",
        ficMatched: null,
        url: "",
        notes: `Lettura non riuscita (${sp.error}). Riprovo da sola al prossimo caricamento.`,
        active: true,
        vatRate: null,
        monthlyEur: 0,
        monthlyGrossEur: 0,
        renewalEur: 0,
        isLive: false,
        monthToDateEur: null,
        readOnly: true,
      })
      continue
    }
    const s = live(p)
    if (!s || tools.some((t) => t.provider === p && t.active && t.kind === "api")) continue
    const values = providerSeries(p)
    series.push({ category: "AI", values, gross: values })
    rows.push({
      id: `auto-${p}`,
      name: PROVIDER_LABEL[p],
      category: "AI",
      kind: "api",
      amount: s.monthToDateUsd ?? 0,
      currency: "USD",
      period: "mese",
      renewsOn: "",
      startedOn: "",
      nextRenewal: null,
      provider: p,
      ficSupplier: "",
      ficMatched: null,
      url: "",
      notes: "Consumo API letto in automatico. Il valore al mese è la stima a fine mese.",
      active: true,
      vatRate: null,
      monthlyEur: values[11],
      monthlyGrossEur: values[11],
      renewalEur: 0,
      isLive: true,
      monthToDateEur: toEur(s.monthToDateUsd ?? 0, "USD", rate),
      readOnly: true,
    })
  }

  const pick = (s: (typeof series)[number]) => (withVat ? s.gross : s.values)
  const categories = Object.entries(
    series.reduce<Record<string, number>>((acc, s) => ((acc[s.category] = (acc[s.category] ?? 0) + pick(s)[11]), acc), {})
  )
    .sort((a, b) => b[1] - a[1])
    .map(([c]) => c)

  const chart: ChartMonth[] = months.map((k, i) => {
    const [y, m] = k.split("-").map(Number)
    const values: Record<string, number> = {}
    for (const s of series) values[s.category] = (values[s.category] ?? 0) + pick(s)[i]
    return { key: k, label: new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("it-IT", { month: "short", timeZone: "UTC" }), values }
  })

  const monthTotal = (i: number) => Object.values(chart[i].values).reduce((a, b) => a + b, 0)
  const total = monthTotal(11)
  const totalNet = series.reduce((a, s) => a + s.values[11], 0)
  const totalGross = series.reduce((a, s) => a + s.gross[11], 0)
  const missingVat = rows.filter((r) => r.active && !r.readOnly && r.vatRate === null).length
  const delta = total - monthTotal(10)
  const activeCount = rows.filter((r) => r.active).length
  const byCat = categories.map((c) => [c, chart[11].values[c] ?? 0] as const).filter(([, v]) => v > 0)
  const pct = budget ? (total / budget) * 100 : null

  const upcoming = rows
    .filter((r) => r.active && r.nextRenewal && r.kind !== "api")
    .map((r) => ({ ...r, days: Math.round((new Date(`${r.nextRenewal}T00:00:00Z`).getTime() - today.getTime()) / 864e5) }))
    .filter((r) => r.days <= 45)
    .sort((a, b) => a.days - b.days)
    .slice(0, 6)

  // Fornitori con spese in Fatture in Cloud che nessuno strumento usa ancora: da collegare con un clic.
  const linked = new Set(rows.map((r) => r.ficMatched).filter(Boolean))
  const ficUnlinked: FicSuggestion[] = ficSuppliers
    .filter((s) => !linked.has(s.name) && s.total > 0)
    .map((s) => {
      const lastKey = [...months].reverse().find((k) => (s.months[k] ?? 0) > 0) ?? months[11]
      const billedMonths = months.filter((k) => (s.months[k] ?? 0) > 0).length
      return {
        name: s.name,
        vatRate: guessVat(s.total, s.vat),
        total12: s.total,
        avgMonthly: s.total / 12,
        // una sola fattura nell'anno → probabilmente annuale
        guessPeriod: billedMonths <= 2 ? "anno" : "mese",
        lastAmount: s.months[lastKey] ?? 0,
        lastMonth: lastKey,
      }
    })

  const creditCards: CreditCard[] = balances.map((b) => ({
    provider: b.provider,
    label: PROVIDER_LABEL[b.provider],
    source: b.source,
    balanceUsd: b.balanceUsd ?? null,
    balanceEur: b.balanceUsd === undefined ? null : toEur(b.balanceUsd, "USD", rate),
    daysLeft: b.balanceUsd !== undefined && b.dailyUsd ? Math.max(0, b.balanceUsd) / b.dailyUsd : null,
    manualUsd: b.manualUsd ?? null,
    asOf: b.asOf ?? "",
    spentSinceUsd: b.spentSinceUsd ?? null,
    error: b.error ?? null,
    editable: b.source !== "api",
    consoleUrl: CONSOLE_URL[b.provider],
  }))

  const providerNotes = PROVIDERS
    .map((p) => ({ p, s: spend[p] }))
    .filter(({ s }) => !s.configured || s.error)

  return (
    <main>
      <AdminHeader active="costs" />
      <div className={`${saira.className} text-[#0b0b0b]`}>
        <div className="bg-[#0b0b0b] text-[#f2f2f2]">
          <div className="px-[max(3vw,16px)] py-4 flex flex-wrap items-center justify-between gap-4">
            <p className="text-lg font-bold tracking-[0.02em]">
              KANSEI <b style={{ color: RED }}>STUDIO</b> · Costi strumenti
            </p>
            <p className="text-sm text-[#aaa]">Area riservata</p>
          </div>
        </div>

        <section className="px-[max(3vw,16px)] py-[clamp(24px,4vw,56px)]">
          <h1 className="text-[clamp(32px,5vw,50px)] leading-[1.05] font-semibold mb-1.5 [text-wrap:balance]">
            Questo mese spendi {eur(total)} in strumenti
          </h1>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
            <p className="text-[#62605c]">
              {withVat ? "IVA inclusa" : "IVA esclusa"}. Abbonamenti, API e servizi, convertiti in euro (1 USD = {rate.toLocaleString("it-IT")} €).
            </p>
            <nav aria-label="IVA" className="inline-flex border border-[#dcd9d4] bg-white text-sm font-semibold">
              <a href="?iva=senza" aria-current={!withVat ? "page" : undefined} className="min-h-10 px-3 inline-flex items-center" style={!withVat ? { background: "#0b0b0b", color: "#fff" } : undefined}>
                Senza IVA
              </a>
              <a href="?iva=con" aria-current={withVat ? "page" : undefined} className="min-h-10 px-3 inline-flex items-center" style={withVat ? { background: "#0b0b0b", color: "#fff" } : undefined}>
                Con IVA
              </a>
            </nav>
          </div>

          <div className="grid gap-7 grid-cols-1 min-[821px]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] items-stretch">
            <div className="grid gap-3.5 content-start">
              <Kpi label="Totale mese corrente" value={eur(total)}>
                <span className="block text-[#62605c]">
                  {withVat ? `Imponibile ${eur(totalNet)}` : `Con IVA ${eur(totalGross)}`} · IVA {eur(totalGross - totalNet)}
                </span>
                <span style={{ color: delta > 0 ? RED : "#62605c" }}>
                  {delta > 0 ? "+" : "−"}
                  {eur(Math.abs(delta))}
                </span>{" "}
                rispetto al mese scorso
              </Kpi>
              <Kpi label="Proiezione annua" value={eur(total * 12)}>
                {activeCount} strumenti attivi
              </Kpi>
              <div className="bg-white border border-[#dcd9d4] px-[18px] py-4">
                <p className="text-sm text-[#62605c]">Budget mensile</p>
                {budget ? (
                  <>
                    <p className="text-[clamp(28px,4vw,40px)] font-semibold leading-[1.1] tabular-nums whitespace-nowrap">{eur(budget)}</p>
                    <div className="h-2.5 bg-[#dcd9d4] mt-2.5">
                      <i className="block h-full" style={{ width: `${Math.min(100, pct!)}%`, background: pct! > 100 ? RED : "#0b0b0b" }} />
                    </div>
                    <p className="text-sm text-[#62605c] mt-1">
                      {pct! > 100 ? `Superato di ${eur(total - budget)}` : `Usato al ${Math.round(pct!)}%, restano ${eur(budget - total)}`}
                    </p>
                  </>
                ) : (
                  <p className="text-sm text-[#62605c] mt-1">
                    Imposta <code>COSTS_MONTHLY_BUDGET_EUR</code> su Vercel per vedere il confronto.
                  </p>
                )}
              </div>
            </div>

            <div className="bg-white border border-[#dcd9d4] px-[18px] py-4 flex flex-col">
              <h2 className="text-[22px] font-semibold mb-3.5">Ultimi 12 mesi per categoria</h2>
              <CostsChart months={chart} categories={categories} />
            </div>
          </div>

          {missingVat > 0 && (
            <p className="mt-4 text-sm text-[#62605c]">
              {missingVat === 1 ? "1 strumento non ha" : `${missingVat} strumenti non hanno`} l&apos;aliquota IVA: nel totale con IVA {missingVat === 1 ? "conta" : "contano"} senza IVA. Aggiungila da Modifica.
            </p>
          )}
          <p className="mt-4 text-sm text-[#62605c]">
            Fatture in Cloud:{" "}
            {!fic.configured
              ? "non collegato (manca FIC_ACCESS_TOKEN su Vercel)."
              : fic.error
                ? `lettura non riuscita (${fic.error}).`
                : `${ficSuppliers.length} fornitori con spese negli ultimi 12 mesi, ${linked.size} collegati agli strumenti.${
                    fic.stats
                      ? ` Letti ${fic.stats.inWindow} documenti${fic.stats.pending ? `, di cui ${fic.stats.pending} da registrare` : ""}${
                          fic.stats.noSupplier ? `, ${fic.stats.noSupplier} senza fornitore` : ""
                        }.${fic.stats.pendingError ? ` Documenti da registrare non letti (${fic.stats.pendingError}).` : ""}`
                      : ""
                  }`}
          </p>
          {providerNotes.length > 0 && (
            <ul className="mt-4 text-sm text-[#62605c] space-y-1">
              {providerNotes.map(({ p, s }) => (
                <li key={p}>
                  {PROVIDER_LABEL[p]}:{" "}
                  {!s.configured
                    ? `non collegata (manca ${PROVIDER_ENV[p]} su Vercel).`
                    : `lettura non riuscita (${s.error}). Riprovo da sola al prossimo caricamento.`}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="px-[max(3vw,16px)] pb-[clamp(24px,4vw,56px)] grid gap-7 grid-cols-1 min-[821px]:grid-cols-2">
          <div>
            <h2 className="text-[22px] font-semibold mb-3.5">Dove vanno i soldi</h2>
            {byCat.length === 0 ? (
              <p className="text-sm text-[#62605c]">Nessuna spesa questo mese.</p>
            ) : (
              <div className="grid gap-2.5">
                {byCat.map(([cat, v]) => (
                  <div key={cat} className="grid grid-cols-[6.5em_minmax(0,1fr)_5em] sm:grid-cols-[8em_minmax(0,1fr)_6em] gap-2.5 items-center text-[15px]">
                    <span className="truncate">{cat}</span>
                    <span className="h-3.5 bg-[#dcd9d4]">
                      <i className="block h-full" style={{ width: `${(v / byCat[0][1]) * 100}%`, background: catColor(categories.indexOf(cat)) }} />
                    </span>
                    <span className="text-right tabular-nums whitespace-nowrap">{eur(v)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div>
            <h2 className="text-[22px] font-semibold mb-3.5">Prossimi rinnovi</h2>
            {upcoming.length === 0 ? (
              <p className="text-sm text-[#62605c]">Nessun rinnovo nei prossimi 45 giorni.</p>
            ) : (
              <ul>
                {upcoming.map((r) => (
                  <li key={r.id} className="grid grid-cols-[5.5em_minmax(0,1fr)_auto] gap-3 py-2.5 border-b border-[#dcd9d4]">
                    <span className="font-semibold" style={r.days <= 7 ? { color: RED } : undefined}>
                      {r.days === 0 ? "oggi" : r.days === 1 ? "domani" : `tra ${r.days} gg`}
                    </span>
                    <span className="truncate">{r.name}</span>
                    <span className="tabular-nums whitespace-nowrap">{eur(r.renewalEur)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <section className="px-[max(3vw,16px)] pb-[clamp(24px,4vw,56px)]">
          <h2 className="text-[22px] font-semibold mb-1">Credito residuo</h2>
          <p className="text-sm text-[#62605c] mb-3.5">
            Servizi a consumo prepagati. fal lo legge in automatico; per Anthropic e OpenAI inserisci il credito che vedi nella console e
            la dashboard sottrae la spesa dei giorni successivi.
          </p>
          <CreditCards cards={creditCards} />
        </section>

        <section className="px-[max(3vw,16px)] pb-[clamp(24px,4vw,56px)]">
          <h2 className="text-[22px] font-semibold mb-3.5">Tutti gli strumenti</h2>
          <CostsManager rows={rows} ficUnlinked={ficUnlinked} />
        </section>
      </div>
    </main>
  )
}

const CONSOLE_URL: Record<Provider, string> = {
  anthropic: "https://platform.claude.com/settings/billing",
  openai: "https://platform.openai.com/settings/organization/billing/overview",
  fal: "https://fal.ai/dashboard/billing",
}

function Kpi({ label, value, children }: { label: string; value: string; children: React.ReactNode }) {
  return (
    <div className="bg-white border border-[#dcd9d4] px-[18px] py-4">
      <p className="text-sm text-[#62605c]">{label}</p>
      <p className="text-[clamp(28px,4vw,40px)] font-semibold leading-[1.1] tabular-nums whitespace-nowrap">{value}</p>
      <p className="text-sm whitespace-nowrap">{children}</p>
    </div>
  )
}
