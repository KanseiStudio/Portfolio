"use server"

import { createHash, timingSafeEqual } from "node:crypto"
import { redirect } from "next/navigation"
import { getAdminPassword, getAdminUsername } from "@/lib/env"
import { getAdminSession } from "@/lib/session"

/** Confronto a tempo costante (gli hash hanno sempre la stessa lunghezza). */
function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest()
  const hb = createHash("sha256").update(b).digest()
  return timingSafeEqual(ha, hb)
}

export async function loginAction(
  _prev: { error?: string } | null,
  formData: FormData
): Promise<{ error: string } | null> {
  const password = formData.get("password")?.toString() ?? ""
  const username = formData.get("username")?.toString().trim() ?? ""
  const expectedUser = getAdminUsername()

  const userOk = expectedUser ? safeEqual(username, expectedUser) : true
  const passOk = safeEqual(password, getAdminPassword())
  if (!userOk || !passOk) {
    return { error: expectedUser ? "Username o password non corretti" : "Password non corretta" }
  }

  const session = await getAdminSession()
  session.isAdmin = true
  session.loginAt = Date.now()
  await session.save()

  redirect("/admin")
}

export async function logoutAction(): Promise<void> {
  const session = await getAdminSession()
  await session.destroy()
  redirect("/admin/login")
}
