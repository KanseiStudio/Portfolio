"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { getAdminSession } from "@/lib/session"

async function requireAdmin() {
  const session = await getAdminSession()
  if (!session.isAdmin) redirect("/admin/login")
}

const emptyToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v)

const toolCostSchema = z.object({
  name: z.string().trim().min(1, "Nome obbligatorio").max(160),
  category: z.string().trim().min(1, "Categoria obbligatoria").max(80),
  kind: z.enum(["abbonamento", "api", "una_tantum"]),
  amount: z.coerce.number().min(0, "Importo non valido").max(99_999_999),
  vatRate: z.preprocess(emptyToNull, z.coerce.number().min(0, "IVA non valida").max(100, "IVA non valida").nullable()),
  currency: z.enum(["EUR", "USD"]),
  period: z.enum(["mese", "anno"]),
  renewsOn: z.preprocess(emptyToNull, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data non valida").nullable()),
  startedOn: z.preprocess(emptyToNull, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data non valida").nullable()),
  provider: z.preprocess(emptyToNull, z.enum(["anthropic", "openai", "fal"]).nullable()),
  ficSupplier: z.preprocess(emptyToNull, z.string().trim().max(200).nullable()),
  url: z.preprocess(emptyToNull, z.string().url("URL non valido — usa https://").max(500).nullable()),
  notes: z.preprocess(emptyToNull, z.string().max(2000).nullable()),
  active: z.boolean(),
})

export type ToolCostInput = z.input<typeof toolCostSchema>

type Result = { ok: true } | { ok: false; error: string }

function toData(d: z.output<typeof toolCostSchema>) {
  return {
    ...d,
    amount: d.amount.toFixed(2),
    vatRate: d.vatRate === null ? null : d.vatRate.toFixed(2),
    renewsOn: d.renewsOn ? new Date(`${d.renewsOn}T00:00:00Z`) : null,
    startedOn: d.startedOn ? new Date(`${d.startedOn}T00:00:00Z`) : null,
  }
}

function done(): Result {
  revalidatePath("/admin/costi")
  return { ok: true }
}

export async function saveToolCostAction(id: string | null, input: ToolCostInput): Promise<Result> {
  await requireAdmin()
  const parsed = toolCostSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Dati non validi" }
  }
  try {
    const data = toData(parsed.data)
    if (id) await prisma.toolCost.update({ where: { id }, data })
    else await prisma.toolCost.create({ data })
    return done()
  } catch (err) {
    console.error("[saveToolCost] error:", err)
    return { ok: false, error: "Errore durante il salvataggio" }
  }
}

export async function deleteToolCostAction(id: string): Promise<Result> {
  await requireAdmin()
  try {
    await prisma.toolCost.delete({ where: { id } })
    return done()
  } catch (err) {
    console.error("[deleteToolCost] error:", err)
    return { ok: false, error: "Errore durante l'eliminazione" }
  }
}

export async function setToolCostActiveAction(id: string, active: boolean): Promise<Result> {
  await requireAdmin()
  try {
    await prisma.toolCost.update({ where: { id }, data: { active } })
    return done()
  } catch (err) {
    console.error("[setToolCostActive] error:", err)
    return { ok: false, error: "Errore durante l'aggiornamento" }
  }
}

const creditSchema = z.object({
  provider: z.enum(["anthropic", "openai", "fal"]),
  amountUsd: z.coerce.number().min(0, "Importo non valido").max(9_999_999),
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data non valida"),
})

/** Credito residuo visto nella console del fornitore a una data (USD). Importo vuoto = cancella. */
export async function saveProviderCreditAction(input: { provider: string; amountUsd: string; asOf: string }): Promise<Result> {
  await requireAdmin()
  try {
    if (input.amountUsd.trim() === "") {
      const p = creditSchema.shape.provider.safeParse(input.provider)
      if (!p.success) return { ok: false, error: "Fornitore non valido" }
      await prisma.providerCredit.deleteMany({ where: { provider: p.data } })
      return done()
    }
    const parsed = creditSchema.safeParse({ ...input, amountUsd: input.amountUsd.replace(",", ".") })
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dati non validi" }
    const { provider, amountUsd, asOf } = parsed.data
    const data = { amountUsd: amountUsd.toFixed(2), asOf: new Date(`${asOf}T00:00:00Z`) }
    await prisma.providerCredit.upsert({ where: { provider }, create: { provider, ...data }, update: data })
    return done()
  } catch (err) {
    console.error("[saveProviderCredit] error:", err)
    return { ok: false, error: "Errore durante il salvataggio" }
  }
}
