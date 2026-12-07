"use client"

import { useEffect, useRef, useState } from "react"
import { catColor } from "@/lib/cost-colors"

export interface ChartMonth {
  key: string
  label: string
  values: Record<string, number>
}

const eur = (n: number) => n.toLocaleString("it-IT", { style: "currency", currency: "EUR" })

/** Colonne impilate per categoria, ultimi 12 mesi. Disegnato alla larghezza reale del contenitore. */
export function CostsChart({ months, categories }: { months: ChartMonth[]; categories: string[] }) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const { w: W, h: H } = size
  const totals = months.map((m) => categories.reduce((a, c) => a + (m.values[c] ?? 0), 0))
  const max = Math.max(1, ...totals)
  // Tacca "tonda" (1, 2, 2,5, 5 × 10^n) così le 4 linee hanno valori leggibili.
  const raw = max / 4
  const mag = 10 ** Math.floor(Math.log10(raw))
  const tick = ([1, 2, 2.5, 5, 10].find((m) => m * mag >= raw) ?? 10) * mag
  const top = tick * 4
  const padL = W < 520 ? 36 : 48
  const padB = 26
  const ih = Math.max(0, H - padB - 8)
  const bw = months.length ? (W - padL) / months.length : 0

  return (
    <>
      <div ref={box} className="relative min-h-[320px] flex-1">
        {W > 0 && H > 0 && (
          <svg className="absolute inset-0 w-full h-full" role="img" aria-label="Spesa mensile per categoria negli ultimi 12 mesi">
            {[0, 1, 2, 3, 4].map((t) => {
              const y = 8 + ih - (ih * t) / 4
              return (
                <g key={t}>
                  <line x1={padL} x2={W} y1={y} y2={y} stroke="#dcd9d4" />
                  <text x={padL - 6} y={y + 4} textAnchor="end" fontSize={12} fill="#62605c">
                    {Math.round((top * t) / 4)}
                  </text>
                </g>
              )
            })}
            {months.map((m, i) => {
              const x = padL + i * bw + bw * 0.18
              const bwid = bw * 0.64
              let y = 8 + ih
              return (
                <g key={m.key}>
                  <rect x={x} y={8} width={bwid} height={ih} fill="transparent">
                    <title>{`${m.label}: ${eur(totals[i])}`}</title>
                  </rect>
                  {categories.map((c, j) => {
                    const v = m.values[c] ?? 0
                    const hh = (ih * v) / top
                    y -= hh
                    if (hh <= 0) return null
                    return (
                      <rect key={c} x={x} y={y} width={bwid} height={hh} fill={catColor(j)}>
                        <title>{`${m.label} · ${c} ${eur(v)}`}</title>
                      </rect>
                    )
                  })}
                  {(W >= 520 || i % 2 === 1) && (
                    <text x={x + bwid / 2} y={H - 8} textAnchor="middle" fontSize={12} fill="#62605c">
                      {m.label}
                    </text>
                  )}
                </g>
              )
            })}
          </svg>
        )}
        {totals.every((t) => t === 0) && (
          <p className="absolute inset-0 flex items-center justify-center text-sm text-[#62605c]">
            Ancora nessuna spesa da mostrare.
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-[#62605c] mt-2">
        {categories.map((c, i) => (
          <span key={c} className="inline-flex items-center gap-1.5">
            <i className="inline-block w-2.5 h-2.5" style={{ background: catColor(i) }} />
            {c}
          </span>
        ))}
      </div>
    </>
  )
}
