import type { Metadata } from "next"
import { prisma } from "@/lib/prisma"
import { Container } from "@/components/atoms/Container"
import { AdminHeader } from "@/app/admin/_components/AdminHeader"
import { CostsManager, type CostRow, type ProviderRow } from "@/app/admin/_components/CostsManager"
import { getProviderSpend, monthlyBudgetEur, monthlyEur, toEur, usdEurRate } from "@/lib/costs"

export const metadata: Metadata = {
  title: "Costi strumenti · Admin",
  robots: { index: false, follow: false, nocache: true },
}

export const dynamic = "force-dynamic"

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

export default async function AdminCostsPage() {
  const [tools, spend] = await Promise.all([
    prisma.toolCost.findMany({ orderBy: [{ active: "desc" }, { category: "asc" }, { name: "asc" }] }),
    getProviderSpend(),
  ])

  const rate = usdEurRate()
  const budget = monthlyBudgetEur()
  const now = new Date()
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate()
  const dayOfMonth = now.getUTCDate()

  const rows: CostRow[] = tools.map((t) => {
    const amount = Number(t.amount)
    const manual = monthlyEur({ amount, currency: t.currency, period: t.period, kind: t.kind }, rate)
    const auto = t.provider ? spend[t.provider as keyof typeof spend] : undefined
    const live = auto?.monthToDateUsd !== undefined && !auto.error
    // Con la lettura automatica, la quota del mese è la proiezione a fine mese della spesa reale.
    const projected = live ? toEur((auto!.monthToDateUsd! / dayOfMonth) * daysInMonth, "USD", rate) : null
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
      nextRenewal: renew ? renew.toISOString().slice(0, 10) : null,
      daysToRenewal: renew ? Math.round((renew.getTime() - today.getTime()) / 864e5) : null,
      provider: t.provider ?? "",
      url: t.url ?? "",
      notes: t.notes ?? "",
      active: t.active,
      monthlyEur: t.active ? (projected ?? manual) : 0,
      isLive: live,
      monthToDateEur: live ? toEur(auto!.monthToDateUsd!, "USD", rate) : null,
    }
  })

  const active = rows.filter((r) => r.active)
  const total = active.reduce((s, r) => s + r.monthlyEur, 0)
  const byCat = Object.entries(
    active.reduce<Record<string, number>>((acc, r) => ((acc[r.category] = (acc[r.category] ?? 0) + r.monthlyEur), acc), {})
  ).sort((a, b) => b[1] - a[1])

  const providers: ProviderRow[] = (["anthropic", "openai"] as const).map((p) => ({
    provider: p,
    label: p === "anthropic" ? "Anthropic API" : "OpenAI API",
    configured: spend[p].configured,
    error: spend[p].error ?? null,
    monthToDateEur: spend[p].monthToDateUsd !== undefined ? toEur(spend[p].monthToDateUsd!, "USD", rate) : null,
    lastMonthEur: spend[p].lastMonthUsd !== undefined ? toEur(spend[p].lastMonthUsd!, "USD", rate) : null,
    linked: rows.some((r) => r.provider === p),
  }))

  const upcoming = active
    .filter((r) => r.daysToRenewal !== null && r.daysToRenewal <= 45 && r.kind !== "api")
    .sort((a, b) => a.daysToRenewal! - b.daysToRenewal!)
    .slice(0, 8)

  const pct = budget ? (total / budget) * 100 : null

  return (
    <main>
      <AdminHeader active="costs" />
      <Container className="py-16">
        <p className="text-eyebrow font-mono uppercase tracking-widest opacity-60">Costi strumenti</p>
        <h1 className="mt-4 font-display text-4xl lg:text-5xl leading-tight">
          Questo mese spendi {eur(total)} in strumenti
        </h1>
        <p className="mt-4 text-small opacity-70 max-w-xl">
          Abbonamenti, API e servizi in euro (cambio USD→EUR {rate.toLocaleString("it-IT")}). Le API collegate
          usano la spesa reale del mese, proiettata a fine mese.
        </p>

        {/* KPI */}
        <div className="mt-12 grid grid-cols-1 md:grid-cols-3 gap-4">
          <Kpi label="Totale mese" value={eur(total)} note={`${active.length} strumenti attivi`} />
          <Kpi label="Proiezione annua" value={eur(total * 12)} note="Al ritmo di questo mese" />
          <div className="border border-ks-hairline-active p-6">
            <p className="text-eyebrow font-mono uppercase tracking-widest opacity-60">Budget mensile</p>
            {budget ? (
              <>
                <p className="mt-3 font-display text-3xl tabular-nums">{eur(budget)}</p>
                <div className="mt-4 h-2 bg-ks-fg/10">
                  <div className="h-full bg-ks-fg" style={{ width: `${Math.min(100, pct!)}%` }} />
                </div>
                <p className="mt-3 text-small opacity-70">
                  {pct! > 100 ? `Superato di ${eur(total - budget)}` : `Usato al ${Math.round(pct!)}%, restano ${eur(budget - total)}`}
                </p>
              </>
            ) : (
              <p className="mt-3 text-small opacity-70">
                Imposta <code className="font-mono">COSTS_MONTHLY_BUDGET_EUR</code> su Vercel per vedere il confronto.
              </p>
            )}
          </div>
        </div>

        <div className="mt-16 grid grid-cols-1 lg:grid-cols-2 gap-12">
          {/* Categorie */}
          <section>
            <h2 className="font-display text-2xl mb-6">Dove vanno i soldi</h2>
            {byCat.length === 0 ? (
              <p className="text-small opacity-60">Nessuno strumento attivo.</p>
            ) : (
              <ul className="space-y-3">
                {byCat.map(([cat, v]) => (
                  <li key={cat} className="grid grid-cols-[8rem_1fr_6rem] gap-3 items-center text-small">
                    <span className="truncate">{cat}</span>
                    <span className="h-3 bg-ks-fg/10">
                      <span className="block h-full bg-ks-fg" style={{ width: `${(v / byCat[0][1]) * 100}%` }} />
                    </span>
                    <span className="text-right tabular-nums whitespace-nowrap">{eur(v)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Rinnovi */}
          <section>
            <h2 className="font-display text-2xl mb-6">Prossimi rinnovi</h2>
            {upcoming.length === 0 ? (
              <p className="text-small opacity-60">Nessun rinnovo nei prossimi 45 giorni.</p>
            ) : (
              <ul className="divide-y divide-ks-hairline-active border-y border-ks-hairline-active">
                {upcoming.map((r) => (
                  <li key={r.id} className="grid grid-cols-[6rem_1fr_auto] gap-3 py-3 text-small">
                    <span className={`font-medium ${r.daysToRenewal! <= 7 ? "" : "opacity-60"}`}>
                      {r.daysToRenewal === 0 ? "oggi" : r.daysToRenewal === 1 ? "domani" : `tra ${r.daysToRenewal} gg`}
                    </span>
                    <span className="truncate">{r.name}</span>
                    <span className="tabular-nums whitespace-nowrap">
                      {eur(toEur(r.amount, r.currency, rate))}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {/* Lettura automatica */}
        <section className="mt-16">
          <h2 className="font-display text-2xl mb-6">Spesa API letta in automatico</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {providers.map((p) => (
              <div key={p.provider} className="border border-ks-hairline-active p-6 text-small">
                <p className="font-medium">{p.label}</p>
                {!p.configured ? (
                  <p className="mt-2 opacity-70">
                    Non collegata: aggiungi <code className="font-mono">{p.provider === "anthropic" ? "ANTHROPIC_ADMIN_KEY" : "OPENAI_ADMIN_KEY"}</code> nelle variabili d&apos;ambiente di Vercel.
                  </p>
                ) : p.error ? (
                  <p className="mt-2 opacity-70">Lettura non riuscita ({p.error}). Controlla che la chiave sia una Admin key valida.</p>
                ) : (
                  <>
                    <p className="mt-2 font-display text-2xl tabular-nums">{eur(p.monthToDateEur ?? 0)}</p>
                    <p className="opacity-70">da inizio mese · mese scorso {eur(p.lastMonthEur ?? 0)}</p>
                    {!p.linked && (
                      <p className="mt-2 opacity-70">
                        Per contarla nel totale, aggiungi una voce di tipo API e scegli “{p.label}” come lettura automatica.
                      </p>
                    )}
                  </>
                )}
              </div>
            ))}
          </div>
        </section>

        <section className="mt-16">
          <h2 className="font-display text-2xl mb-6">Tutti gli strumenti</h2>
          <CostsManager rows={rows} />
        </section>
      </Container>
    </main>
  )
}

function Kpi({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="border border-ks-hairline-active p-6">
      <p className="text-eyebrow font-mono uppercase tracking-widest opacity-60">{label}</p>
      <p className="mt-3 font-display text-3xl tabular-nums">{value}</p>
      <p className="mt-3 text-small opacity-70">{note}</p>
    </div>
  )
}
