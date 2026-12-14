import { useMemo, useState } from 'react'
import { ArrowRight, Check, Copy, ExternalLink, Layers, Send } from 'lucide-react'
import { TESTNET_CONFIG } from '../config/testnet'
import {
  decodeMuxedContract,
  encodeMuxedContract,
  formatXlm,
  sendLiveTestnetMuxedDeposit,
  shortStr,
  type VaultSnapshot,
} from '../lib/stellar'

interface WRouterTabProps {
  snap: VaultSnapshot
  onRefresh: () => void
}

export function WRouterTab({ snap, onRefresh }: WRouterTabProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [customId, setCustomId] = useState('4004')
  const [decodeInput, setDecodeInput] = useState(
    snap.channels[0]?.wAddress ?? encodeMuxedContract(snap.vaultId, 1001),
  )

  const [depositChannelId, setDepositChannelId] = useState(snap.channels[0]?.muxedId ?? '1001')
  const [depositAmount, setDepositAmount] = useState('12.5')
  const [sending, setSending] = useState(false)
  const [sendStatus, setSendStatus] = useState<string | null>(null)
  const [sendResult, setSendResult] = useState<{
    txHash: string
    ledger: number
    senderPublic: string
    wAddress: string
  } | null>(null)
  const [sendError, setSendError] = useState<string | null>(null)

  const encodedPreview = useMemo(() => {
    try {
      const clean = customId.trim()
      if (!/^\d+$/.test(clean)) return { ok: false as const, error: 'Enter a non-negative uint64 integer' }
      return { ok: true as const, wAddress: encodeMuxedContract(snap.vaultId, clean) }
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : 'Invalid ID' }
    }
  }, [customId, snap.vaultId])

  const decodedPreview = useMemo(() => {
    try {
      return { ok: true as const, ...decodeMuxedContract(decodeInput) }
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : 'Invalid W-address' }
    }
  }, [decodeInput])

  function copyText(key: string, text: string) {
    navigator.clipboard?.writeText(text)
    setCopiedId(key)
    setTimeout(() => setCopiedId(null), 1600)
  }

  async function handleLiveDeposit(e: React.FormEvent) {
    e.preventDefault()
    setSending(true)
    setSendError(null)
    setSendResult(null)
    setSendStatus('Initializing ephemeral Testnet sender…')
    try {
      const res = await sendLiveTestnetMuxedDeposit(
        snap.vaultId,
        depositChannelId.trim(),
        Number(depositAmount),
        (msg) => setSendStatus(msg),
      )
      setSendResult(res)
      setSendStatus(null)
      onRefresh()
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Deposit failed')
      setSendStatus(null)
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="space-y-8">
      <section className="border-b border-hairline pb-5">
        <div className="text-xs font-semibold uppercase tracking-[0.1em] text-pq">
          CAP-0084 · Protocol 30 Muxed Contract Addresses
        </div>
        <h2 className="mt-1 font-serif text-3xl sm:text-4xl tracking-tight text-ink">
          Single-Vault W-Address Deposit Router
        </h2>
        <p className="mt-2 max-w-2xl text-sm text-ink-secondary leading-relaxed">
          Every customer, payroll bucket, or invoice receives a deterministic 69-character{' '}
          <span className="tabular font-medium text-ink">W…</span> address encoding this vault&apos;s{' '}
          <span className="tabular">C…</span> ID plus a 64-bit channel ID. Zero separate deposit contracts and zero forgotten text memos.
        </p>
      </section>

      {/* Registered Live Channels Table */}
      <section className="editorial-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-5 py-4">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-ink" />
            <h3 className="font-serif text-xl text-ink">On-Chain Reconciled Channels</h3>
          </div>
          <span className="tabular text-xs text-ink-muted">
            {snap.channels.length} channels · {formatXlm(snap.stats.totalRoutedDeposits)} XLM routed
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-hairline bg-paper text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                <th className="py-3 px-4">ID</th>
                <th className="py-3 px-4">Channel / Invoice</th>
                <th className="py-3 px-4">CAP-0084 W-Address</th>
                <th className="py-3 px-4 text-right">Routed / Expected</th>
                <th className="py-3 px-4 text-right">Fills</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {snap.channels.map((ch) => {
                const pct =
                  ch.expectedAmount > 0
                    ? Math.min(100, Math.round((ch.routedDeposits / ch.expectedAmount) * 100))
                    : 100
                return (
                  <tr key={ch.muxedId} className="hover:bg-paper/60">
                    <td className="py-3.5 px-4 tabular font-semibold text-ink">#{ch.muxedId}</td>
                    <td className="py-3.5 px-4">
                      <div className="font-medium text-ink">{ch.label}</div>
                      <div className="mt-1.5 h-1.5 w-36 overflow-hidden rounded-full bg-inset">
                        <div className="h-full bg-pq" style={{ width: `${pct}%` }} />
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="inline-flex items-center gap-1.5">
                        <code className="tabular rounded bg-inset px-2 py-1 text-[11px] text-ink">
                          {shortStr(ch.wAddress, 14, 10)}
                        </code>
                        <button
                          type="button"
                          onClick={() => copyText(ch.muxedId, ch.wAddress)}
                          className="inline-flex items-center gap-1 rounded border border-hairline bg-surface px-2 py-1 text-[11px] text-ink-secondary hover:border-hairline-strong hover:text-ink"
                        >
                          {copiedId === ch.muxedId ? (
                            <Check className="h-3 w-3 text-pq" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          {copiedId === ch.muxedId ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-right tabular">
                      <span className="font-semibold text-pq">{formatXlm(ch.routedDeposits)}</span>
                      {ch.expectedAmount > 0 ? (
                        <span className="text-ink-muted"> / {formatXlm(ch.expectedAmount)} XLM</span>
                      ) : (
                        <span className="text-ink-muted"> XLM</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right tabular text-ink-secondary">
                      {ch.depositCount}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Two-column interactive tools: Live Deposit Executor + W-Address Codec */}
      <div className="grid gap-6 lg:grid-cols-12 items-start">
        {/* Live Testnet Deposit Executor */}
        <form
          onSubmit={handleLiveDeposit}
          className="lg:col-span-6 min-w-0 editorial-card p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-serif text-xl text-ink">Send Live Testnet W-Deposit</h3>
              <p className="text-xs text-ink-secondary">
                Auto-funds an ephemeral Friendbot sender and executes a real CAP-0084{' '}
                <span className="tabular">deposit_muxed</span> tx on Protocol 30 Testnet.
              </p>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="dep-ch"
                className="block text-[11px] font-semibold uppercase tracking-wider text-ink-muted mb-1"
              >
                Target Channel ID (uint64)
              </label>
              <input
                id="dep-ch"
                type="text"
                value={depositChannelId}
                onChange={(e) => setDepositChannelId(e.target.value)}
                placeholder="1001"
                className="tabular w-full rounded border border-hairline bg-paper px-3 py-2 text-sm text-ink"
              />
            </div>
            <div>
              <label
                htmlFor="dep-amt"
                className="block text-[11px] font-semibold uppercase tracking-wider text-ink-muted mb-1"
              >
                Amount (XLM)
              </label>
              <input
                id="dep-amt"
                type="number"
                min="0.1"
                max="500"
                step="0.1"
                value={depositAmount}
                onChange={(e) => setDepositAmount(e.target.value)}
                className="tabular w-full rounded border border-hairline bg-paper px-3 py-2 text-sm text-ink"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {snap.channels.map((ch) => (
              <button
                key={ch.muxedId}
                type="button"
                onClick={() => setDepositChannelId(ch.muxedId)}
                className={`rounded border px-2.5 py-1 text-[11px] tabular ${
                  depositChannelId === ch.muxedId
                    ? 'border-ink bg-ink text-paper'
                    : 'border-hairline bg-paper text-ink-secondary hover:text-ink'
                }`}
              >
                #{ch.muxedId}
              </button>
            ))}
            {(() => {
              const existing = new Set(snap.channels.map((c) => c.muxedId))
              let nextId = 1001
              while (existing.has(String(nextId))) nextId += 1001
              const nextStr = String(nextId)
              return (
                <button
                  type="button"
                  onClick={() => setDepositChannelId(nextStr)}
                  className={`rounded border px-2.5 py-1 text-[11px] tabular ${
                    depositChannelId === nextStr
                      ? 'border-ink bg-ink text-paper'
                      : 'border-hairline bg-paper text-ink-secondary hover:text-ink'
                  }`}
                >
                  #{nextStr} (New)
                </button>
              )
            })()}
          </div>

          <button
            type="submit"
            disabled={sending}
            className="btn-press flex w-full items-center justify-center gap-2 rounded bg-ink px-4 py-2.5 text-sm font-semibold text-paper hover:bg-ink/90 disabled:opacity-60 min-h-[44px]"
          >
            <Send className="h-4 w-4" />
            <span>
              {sending
                ? 'Broadcasting on Stellar Testnet…'
                : `Route ${depositAmount || '0'} XLM to W-Channel #${depositChannelId || '?'}`}
            </span>
          </button>

          {sendStatus && (
            <div className="rounded border border-hairline bg-paper px-3 py-2.5 text-xs text-ink-secondary tabular">
              {sendStatus}
            </div>
          )}

          {sendError && (
            <div className="rounded border border-lock-border bg-lock-tint px-3 py-2.5 text-xs text-lock">
              {sendError}
            </div>
          )}

          {sendResult && (
            <div className="rounded border border-pq-border bg-pq-tint p-3.5 text-xs space-y-1.5">
              <div className="font-semibold text-pq">
                Confirmed live on Protocol 30 Testnet (Ledger #{sendResult.ledger.toLocaleString('en-US')})
              </div>
              <div className="tabular text-ink-secondary break-all">
                W-Address: {sendResult.wAddress}
              </div>
              <a
                href={`${TESTNET_CONFIG.explorerTxBase}${sendResult.txHash}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-ink underline underline-offset-4"
              >
                Inspect tx {shortStr(sendResult.txHash, 10, 8)} on Stellar Expert{' '}
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          )}
        </form>

        {/* Deterministic W-Address Encoder / Decoder */}
        <div className="lg:col-span-6 min-w-0 editorial-card p-5 space-y-4">
          <div>
            <h3 className="font-serif text-xl text-ink">CAP-0084 StrKey Codec</h3>
            <p className="text-xs text-ink-secondary">
              Derive or inspect any 69-character <span className="tabular">W…</span> muxed contract address locally using{' '}
              <span className="tabular">@stellar/stellar-sdk 17.5</span>.
            </p>
          </div>

          <div className="space-y-2">
            <label
              htmlFor="codec-id"
              className="block text-[11px] font-semibold uppercase tracking-wider text-ink-muted"
            >
              Encode Channel ID → W-Address
            </label>
            <input
              id="codec-id"
              type="text"
              value={customId}
              onChange={(e) => setCustomId(e.target.value)}
              className="tabular w-full rounded border border-hairline bg-paper px-3 py-2 text-sm text-ink"
            />
            {encodedPreview.ok ? (
              <div className="rounded border border-hairline bg-paper p-3 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-ink-muted">
                  <span>Derived CAP-0084 W-Address (69 chars)</span>
                  <button
                    type="button"
                    onClick={() => copyText('enc', encodedPreview.wAddress)}
                    className="font-semibold text-ink underline"
                  >
                    {copiedId === 'enc' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <div className="tabular text-xs break-all text-pq font-medium">
                  {encodedPreview.wAddress}
                </div>
              </div>
            ) : (
              <div className="text-xs text-lock">{encodedPreview.error}</div>
            )}
          </div>

          <div className="pt-3 border-t border-hairline space-y-2">
            <label
              htmlFor="codec-w"
              className="block text-[11px] font-semibold uppercase tracking-wider text-ink-muted"
            >
              Decode W-Address → Contract ID + uint64 ID
            </label>
            <input
              id="codec-w"
              type="text"
              value={decodeInput}
              onChange={(e) => setDecodeInput(e.target.value)}
              className="tabular w-full rounded border border-hairline bg-paper px-3 py-2 text-xs text-ink"
            />
            {decodedPreview.ok ? (
              <div className="rounded border border-hairline bg-paper p-3 text-xs space-y-1 tabular">
                <div className="flex items-center gap-1.5 text-ink">
                  <span className="text-ink-muted">Contract:</span>
                  <span className="break-all">{decodedPreview.contractId}</span>
                </div>
                <div className="flex items-center gap-1.5 text-pq font-semibold">
                  <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                  <span>Muxed ID: #{decodedPreview.muxedId.toString()}</span>
                </div>
              </div>
            ) : (
              <div className="text-xs text-lock">{decodedPreview.error}</div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
