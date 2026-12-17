import { prisma } from "@/lib/prisma"

/**
 * Link esterno di un lavoro pubblicato: la pagina punta qui, il server risponde con un
 * redirect verso `works.link_url`. Così l'indirizzo completo (es. un link d'invito con la
 * chiave `?invito=…`) non compare nell'HTML della pagina né al passaggio del mouse.
 *
 * Non è un segreto forte: chi clicca segue il redirect e arriva comunque a destinazione.
 * Kandinsky Lab, ricevuta la chiave, lascia un cookie e ripulisce l'indirizzo.
 *
 * Fuori dal matcher di proxy.ts (come tutte le /api): niente redirect di lingua.
 */
export const dynamic = "force-dynamic"

export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const work = await prisma.work.findFirst({
    where: { slug, published: true },
    select: { linkUrl: true },
  })
  const target = work?.linkUrl
  // Difesa in profondità: l'admin accetta solo https://, ma il redirect non deve mai
  // diventare un open redirect verso altri schemi.
  if (!target || !/^https:\/\/\S+$/.test(target)) {
    return new Response("Not found", { status: 404, headers: { "X-Robots-Tag": "noindex" } })
  }
  return new Response(null, {
    status: 302,
    headers: {
      Location: target,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
    },
  })
}
