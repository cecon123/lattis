import type { VaultSnapshot } from './stellar'
import { formatXlm, shortStr } from './stellar'

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

export function downloadAuditReceipt(snap: VaultSnapshot): void {
  const W = 1200
  const H = 630
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  ctx.fillStyle = '#F6F5F1'
  ctx.fillRect(0, 0, W, H)

  roundedRect(ctx, 36, 36, W - 72, H - 72, 12)
  ctx.fillStyle = '#FFFFFF'
  ctx.fill()
  ctx.strokeStyle = '#E2DFD7'
  ctx.lineWidth = 2
  ctx.stroke()

  // Header
  ctx.fillStyle = '#111315'
  ctx.font = '400 32px "Instrument Serif", Georgia, serif'
  ctx.fillText('Lattis', 76, 98)

  ctx.fillStyle = '#767B84'
  ctx.font = '500 14px "IBM Plex Mono", monospace'
  ctx.fillText(
    `STELLAR PROTOCOL ${snap.ledger.protocolVersion} ("BELL")  ·  LEDGER #${snap.ledger.sequence.toLocaleString('en-US')}`,
    168,
    94,
  )

  const badge = snap.policy.quantumOnly ? 'QUANTUM LOCKDOWN' : 'HYBRID PQ ACTIVE'
  ctx.font = '600 13px "IBM Plex Mono", monospace'
  const bw = ctx.measureText(badge).width + 28
  roundedRect(ctx, W - 76 - bw, 70, bw, 32, 6)
  ctx.fillStyle = snap.policy.quantumOnly ? '#FDF0EE' : '#E9F6F0'
  ctx.fill()
  ctx.strokeStyle = snap.policy.quantumOnly ? '#F0C2BC' : '#B2DFCD'
  ctx.lineWidth = 1.5
  ctx.stroke()
  ctx.fillStyle = snap.policy.quantumOnly ? '#C83E2B' : '#0D7A56'
  ctx.fillText(badge, W - 76 - bw + 14, 91)

  ctx.strokeStyle = '#E2DFD7'
  ctx.beginPath()
  ctx.moveTo(76, 122)
  ctx.lineTo(W - 76, 122)
  ctx.stroke()

  // Title
  ctx.fillStyle = '#111315'
  ctx.font = '400 44px "Instrument Serif", Georgia, serif'
  ctx.fillText('Post-Quantum Treasury & W-Address Audit Receipt', 76, 182)

  ctx.fillStyle = '#4D525B'
  ctx.font = '500 15px "IBM Plex Mono", monospace'
  ctx.fillText(`Vault Contract: ${snap.vaultId}`, 76, 216)

  // 4 KPI cells
  const cells = [
    { label: 'VAULT BALANCE', value: `${formatXlm(snap.xlmBalanceStroops)} XLM`, color: '#111315' },
    { label: 'W-ROUTED DEPOSITS', value: `${formatXlm(snap.stats.totalRoutedDeposits)} XLM`, color: '#0D7A56' },
    { label: 'ML-DSA-65 AUTHS', value: `${snap.stats.mldsaAuthCount} verified`, color: '#0D7A56' },
    { label: 'ED25519 AUTHS', value: `${snap.stats.ed25519AuthCount} fast-path`, color: '#A16207' },
  ]
  const cardW = 248
  cells.forEach((c, idx) => {
    const x = 76 + idx * (cardW + 18)
    roundedRect(ctx, x, 250, cardW, 114, 8)
    ctx.fillStyle = '#F6F5F1'
    ctx.fill()
    ctx.strokeStyle = '#E2DFD7'
    ctx.lineWidth = 1.5
    ctx.stroke()

    ctx.fillStyle = '#767B84'
    ctx.font = '600 11px "IBM Plex Mono", monospace'
    ctx.fillText(c.label, x + 18, 282)

    ctx.fillStyle = c.color
    ctx.font = '600 26px "IBM Plex Mono", monospace'
    ctx.fillText(c.value, x + 18, 328)
  })

  // Channels & Policy summary
  ctx.fillStyle = '#111315'
  ctx.font = '600 14px "IBM Plex Mono", monospace'
  ctx.fillText('REGISTERED CAP-0084 W-ADDRESS CHANNELS', 76, 408)

  snap.channels.slice(0, 3).forEach((ch, i) => {
    const y = 442 + i * 32
    ctx.fillStyle = '#4D525B'
    ctx.font = '500 14px "IBM Plex Mono", monospace'
    ctx.fillText(`#${ch.muxedId}  ${ch.label}`, 76, y)
    ctx.fillStyle = '#0D7A56'
    ctx.fillText(`${formatXlm(ch.routedDeposits)} / ${formatXlm(ch.expectedAmount)} XLM`, 540, y)
    ctx.fillStyle = '#767B84'
    ctx.fillText(shortStr(ch.wAddress, 16, 10), 820, y)
  })

  // Footer
  ctx.strokeStyle = '#E2DFD7'
  ctx.beginPath()
  ctx.moveTo(76, H - 94)
  ctx.lineTo(W - 76, H - 94)
  ctx.stroke()

  ctx.fillStyle = '#4D525B'
  ctx.font = '500 13px "IBM Plex Mono", monospace'
  ctx.fillText(
    `CAP-0087 ML-DSA-65 Guardian: ${snap.mldsaPubkeyHex.slice(0, 24)}… (1,952 bytes · ctx="lattis:v1")`,
    76,
    H - 60,
  )
  ctx.fillStyle = '#111315'
  ctx.font = '600 13px "IBM Plex Mono", monospace'
  const right = 'github.com/cecon123/lattis'
  ctx.fillText(right, W - 76 - ctx.measureText(right).width, H - 60)

  const a = document.createElement('a')
  a.download = `lattis-audit-ledger-${snap.ledger.sequence}.png`
  a.href = canvas.toDataURL('image/png')
  a.click()
}
