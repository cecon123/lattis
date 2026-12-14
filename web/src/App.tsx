import { useCallback, useEffect, useState } from 'react'
import {
  Activity,
  CheckCircle2,
  Download,
  ExternalLink,
  Lock,
  RefreshCw,
  Shield,
  ShieldCheck,
  Terminal,
} from 'lucide-react'
import { TESTNET_CONFIG } from './config/testnet'
import {
  fetchVaultEvents,
  fetchVaultSnapshot,
  formatXlm,
  shortStr,
  type VaultEventView,
  type VaultSnapshot,
} from './lib/stellar'
import { downloadAuditReceipt } from './lib/receiptCard'
import { WRouterTab } from './components/WRouterTab'
import { MlDsaLabTab } from './components/MlDsaLabTab'

type TabId = 'overview' | 'router' | 'mldsa' | 'audit'

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'overview', label: 'Treasury' },
  { id: 'router', label: 'W-Router' },
  { id: 'mldsa', label: 'ML-DSA Lab' },
  { id: 'audit', label: 'Audit Log' },
]

export function App() {
  const [tab, setTab] = useState<TabId>('overview')
  const [snap, setSnap] = useState<VaultSnapshot | null>(null)
  const [events, setEvents] = useState<VaultEventView[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const s = await fetchVaultSnapshot(TESTNET_CONFIG.vaultContractId)
      setSnap(s)
      const evs = await fetchVaultEvents(TESTNET_CONFIG.vaultContractId, s.ledger.sequence)
      setEvents(evs)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach Stellar Protocol 30 Testnet RPC')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  const windowPct =
    snap && snap.policy.ed25519WindowLimit > 0
      ? Math.min(100, Math.round((snap.stats.windowSpent / snap.policy.ed25519WindowLimit) * 100))
      : 0

  return (
    <div className="min-h-screen flex flex-col bg-paper text-ink">
      {/* Crisp Single-Line Header (whitespace-nowrap shrink-0 across all widths) */}
      <header className="sticky top-0 z-30 border-b border-hairline bg-paper/95 backdrop-blur-xs">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-5 min-w-0">
            <button
              type="button"
              onClick={() => setTab('overview')}
              className="flex items-center gap-2.5 text-ink shrink-0 cursor-pointer"
            >
              <span className="inline-flex h-7 w-7 items-center justify-center rounded bg-ink text-paper shrink-0">
                <Shield className="h-4 w-4" />
              </span>
              <span className="font-serif text-2xl tracking-tight whitespace-nowrap">Lattis</span>
            </button>

            <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-1 shrink-0">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`whitespace-nowrap shrink-0 rounded px-3 py-1.5 text-sm font-medium transition-colors cursor-pointer ${
                    tab === t.id
                      ? 'bg-inset text-ink'
                      : 'text-ink-secondary hover:bg-inset/60 hover:text-ink'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <a
              href={`${TESTNET_CONFIG.stellarLabContractBase}${TESTNET_CONFIG.vaultContractId}`}
              target="_blank"
              rel="noreferrer"
              className="hidden sm:inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded border border-hairline bg-surface px-2.5 py-1.5 text-xs text-ink-secondary hover:border-hairline-strong hover:text-ink"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-pq shrink-0" />
              <span className="tabular font-semibold text-ink">
                Protocol {snap?.ledger.protocolVersion ?? 30}
              </span>
              {snap && (
                <span className="hidden lg:inline tabular text-ink-muted">
                  #{snap.ledger.sequence.toLocaleString('en-US')}
                </span>
              )}
              <ExternalLink className="h-3 w-3 text-ink-muted shrink-0" />
            </a>

            {snap && (
              <button
                type="button"
                onClick={() => downloadAuditReceipt(snap)}
                className="btn-press hidden sm:inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded border border-hairline bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:border-hairline-strong"
              >
                <Download className="h-3.5 w-3.5 shrink-0" />
                <span>Audit PNG</span>
              </button>
            )}

            <button
              type="button"
              onClick={refresh}
              disabled={loading}
              aria-label="Refresh Stellar Protocol 30 state"
              className="inline-flex h-9 w-9 items-center justify-center rounded border border-hairline bg-surface text-ink-secondary hover:border-hairline-strong hover:text-ink shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Compact mobile tab strip */}
        <div className="md:hidden border-t border-hairline bg-surface px-3 py-1.5 flex items-center gap-1 overflow-x-auto">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`whitespace-nowrap shrink-0 rounded px-3 py-1.5 text-xs font-medium ${
                tab === t.id ? 'bg-ink text-paper' : 'text-ink-secondary'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 sm:px-6 lg:px-8 py-8">
        {error && (
          <div className="mb-6 rounded border border-lock-border bg-lock-tint p-4 text-sm text-lock flex items-center justify-between gap-4">
            <span>Unable to query Stellar Protocol 30 Testnet: {error}</span>
            <button
              type="button"
              onClick={refresh}
              className="rounded border border-lock bg-surface px-3 py-1 text-xs font-semibold text-lock shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {!snap && loading ? (
          <div className="space-y-6">
            <div className="h-28 rounded-lg bg-inset animate-pulse" />
            <div className="grid gap-4 sm:grid-cols-4">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-28 rounded-lg bg-inset animate-pulse" />
              ))}
            </div>
          </div>
        ) : (
          snap && (
            <>
              {tab === 'overview' && (
                <div className="space-y-8">
                  {/* Editorial Masthead */}
                  <section className="border-b border-hairline pb-8 grid gap-6 lg:grid-cols-12 lg:items-end">
                    <div className="lg:col-span-8 space-y-3">
                      <div className="flex items-start gap-2 text-xs font-semibold uppercase tracking-[0.1em] text-pq">
                        <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-pq" />
                        <span>
                          Live on Stellar Protocol {snap.ledger.protocolVersion} (&quot;Bell&quot;) Testnet · CAP-0087 &amp; CAP-0084
                        </span>
                      </div>
                      <h1 className="font-serif text-4xl sm:text-[50px] leading-[1.06] tracking-tight text-ink">
                        Post-quantum hybrid treasury with W-address deposit routing.
                      </h1>
                      <p className="max-w-2xl text-[15px] leading-relaxed text-ink-secondary">
                        A native Soroban <span className="tabular text-ink">CustomAccountInterface</span> vault protecting institutional liquidity with{' '}
                        <strong className="font-semibold text-ink">NIST FIPS-204 ML-DSA-65</strong> post-quantum signatures for high-value &amp; admin control, fast{' '}
                        <strong className="font-semibold text-ink">Ed25519</strong> caps for daily ops, and{' '}
                        <strong className="font-semibold text-ink">CAP-0084 W… muxed addresses</strong> for memo-free customer reconciliation.
                      </p>
                      <div className="pt-1 flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => setTab('router')}
                          className="btn-press rounded bg-ink px-4 py-2.5 text-sm font-semibold text-paper hover:bg-ink/90"
                        >
                          Try Live W-Address Deposit
                        </button>
                        <button
                          type="button"
                          onClick={() => setTab('mldsa')}
                          className="btn-press rounded border border-hairline-strong bg-surface px-4 py-2.5 text-sm font-semibold text-ink hover:bg-inset"
                        >
                          Open ML-DSA-65 Lab
                        </button>
                        <a
                          href={`${TESTNET_CONFIG.stellarLabContractBase}${snap.vaultId}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2 py-2 text-xs font-medium text-ink-secondary hover:text-ink underline underline-offset-4"
                        >
                          Inspect Contract on Stellar Lab <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      </div>
                    </div>

                    <div className="lg:col-span-4 editorial-card p-4 space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold uppercase tracking-wider text-[10px] text-ink-muted">
                          Custody Mode
                        </span>
                        <span
                          className={`tabular rounded border px-2 py-0.5 text-[11px] font-semibold ${
                            snap.policy.quantumOnly
                              ? 'border-lock-border bg-lock-tint text-lock'
                              : 'border-pq-border bg-pq-tint text-pq'
                          }`}
                        >
                          {snap.policy.quantumOnly ? 'QUANTUM LOCKDOWN' : 'HYBRID PQ ACTIVE'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-ink-secondary">
                        <span className="text-ink-muted shrink-0">Contract</span>
                        <a
                          href={`${TESTNET_CONFIG.stellarLabContractBase}${snap.vaultId}`}
                          target="_blank"
                          rel="noreferrer"
                          className="tabular text-ink hover:underline underline-offset-2 truncate"
                          title={snap.vaultId}
                        >
                          {shortStr(snap.vaultId, 10, 8)}
                        </a>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-ink-secondary">
                        <span className="text-ink-muted shrink-0">ML-DSA-65 Key</span>
                        <span className="tabular text-ink truncate" title={snap.mldsaPubkeyHex}>
                          {snap.mldsaPubkeyHex.slice(0, 14)}… (1,952 B)
                        </span>
                      </div>
                    </div>
                  </section>

                  {/* 4 Live On-Chain Telemetry KPIs */}
                  <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="editorial-card p-4">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                        Live Vault Balance
                      </div>
                      <div className="tabular mt-1.5 text-2xl font-semibold text-ink">
                        {formatXlm(snap.xlmBalanceStroops)} XLM
                      </div>
                      <div className="tabular mt-0.5 text-xs text-ink-muted">
                        Native XLM SAC on Testnet
                      </div>
                    </div>

                    <div className="editorial-card p-4">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                        CAP-0084 W-Deposits
                      </div>
                      <div className="tabular mt-1.5 text-2xl font-semibold text-pq">
                        {formatXlm(snap.stats.totalRoutedDeposits)} XLM
                      </div>
                      <div className="tabular mt-0.5 text-xs text-ink-muted">
                        Across {snap.stats.channelCount} muxed channels
                      </div>
                    </div>

                    <div className="editorial-card p-4">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                        CAP-0087 ML-DSA-65 Auths
                      </div>
                      <div className="tabular mt-1.5 text-2xl font-semibold text-pq">
                        {snap.stats.mldsaAuthCount}
                      </div>
                      <div className="tabular mt-0.5 text-xs text-ink-muted">
                        FIPS-204 verified on-chain
                      </div>
                    </div>

                    <div className="editorial-card p-4">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                        Ed25519 Operational Auths
                      </div>
                      <div className="tabular mt-1.5 text-2xl font-semibold text-ops">
                        {snap.stats.ed25519AuthCount}
                      </div>
                      <div className="tabular mt-0.5 text-xs text-ink-muted">
                        {formatXlm(snap.stats.totalPayouts)} XLM total payouts
                      </div>
                    </div>
                  </section>

                  {/* Dual-Tier Policy Breakdown */}
                  <section className="grid gap-6 lg:grid-cols-2">
                    <div className="editorial-card p-5 space-y-4">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Lock className="h-4 w-4 text-ops" />
                          <h2 className="font-serif text-xl text-ink">
                            Tier 1 · Ed25519 Operational Fast-Path
                          </h2>
                        </div>
                        <span className="tabular text-xs font-semibold text-ops">64B sig</span>
                      </div>
                      <p className="text-xs text-ink-secondary leading-relaxed">
                        Permitted exclusively for allowlisted XLM payouts within strict single-tx and rolling-window caps. Multi-context split drains are summed and blocked inside{' '}
                        <span className="tabular">__check_auth</span>.
                      </p>
                      <div className="space-y-1.5">
                        <div className="flex justify-between text-xs tabular">
                          <span className="text-ink-secondary">Rolling Window Used ({snap.policy.windowSecs}s)</span>
                          <span className="font-semibold text-ink">
                            {formatXlm(snap.stats.windowSpent)} / {formatXlm(snap.policy.ed25519WindowLimit)} XLM
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-inset">
                          <div className="h-full bg-ops" style={{ width: `${windowPct}%` }} />
                        </div>
                        <div className="flex justify-between text-[11px] text-ink-muted tabular">
                          <span>Per-TX Limit: {formatXlm(snap.policy.ed25519TxLimit)} XLM</span>
                          <span>PubKey: {snap.ed25519PubkeyHex.slice(0, 16)}…</span>
                        </div>
                      </div>
                    </div>

                    <div className="editorial-card p-5 space-y-4">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <ShieldCheck className="h-4 w-4 text-pq" />
                          <h2 className="font-serif text-xl text-ink">
                            Tier 2 · ML-DSA-65 Sovereign Guardian
                          </h2>
                        </div>
                        <span className="tabular text-xs font-semibold text-pq">3,309B sig</span>
                      </div>
                      <p className="text-xs text-ink-secondary leading-relaxed">
                        Verified natively by Stellar Protocol 30 host function{' '}
                        <span className="tabular">env.crypto().ml_dsa_65_verify</span> with FIPS-204 domain context{' '}
                        <span className="tabular">&quot;{TESTNET_CONFIG.mldsaContext}&quot;</span>. Required for high-value payouts, policy edits, channel registration, key rotation, and Quantum Lockdown.
                      </p>
                      <div className="grid grid-cols-2 gap-2.5 text-xs tabular">
                        <div className="rounded border border-hairline bg-paper p-2.5">
                          <div className="text-[10px] uppercase text-ink-muted">Security Level</div>
                          <div className="font-semibold text-pq mt-0.5">NIST Category 3</div>
                        </div>
                        <div className="rounded border border-hairline bg-paper p-2.5">
                          <div className="text-[10px] uppercase text-ink-muted">Key Footprint</div>
                          <div className="font-semibold text-ink mt-0.5">1,952 B PubKey</div>
                        </div>
                      </div>
                    </div>
                  </section>

                  {/* Verified Live Protocol 30 Transaction Proofs */}
                  <section className="editorial-card overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-5 py-4">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 text-pq" />
                        <h2 className="font-serif text-xl text-ink">
                          Verified On-Chain Protocol 30 Proof Trail
                        </h2>
                      </div>
                      <span className="tabular text-xs text-ink-muted">
                        11 confirmed txs + 2 verified on-chain rejections
                      </span>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-hairline bg-paper text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                            <th className="py-2.5 px-4">Ledger</th>
                            <th className="py-2.5 px-4">Operation</th>
                            <th className="py-2.5 px-4">Auth / Rail</th>
                            <th className="py-2.5 px-4">Verification Detail</th>
                            <th className="py-2.5 px-4 text-right">Explorer</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-hairline">
                          {TESTNET_CONFIG.verifiedTransactions.map((tx) => (
                            <tr key={tx.hash} className="hover:bg-paper/60">
                              <td className="py-2.5 px-4 tabular text-ink-muted">
                                #{tx.ledger.toLocaleString('en-US')}
                              </td>
                              <td className="py-2.5 px-4 font-medium text-ink whitespace-nowrap">
                                {tx.label}
                              </td>
                              <td className="py-2.5 px-4 whitespace-nowrap">
                                <span
                                  className={`tabular rounded border px-2 py-0.5 text-[10px] font-semibold ${
                                    tx.auth === 'ML-DSA-65'
                                      ? 'border-pq-border bg-pq-tint text-pq'
                                      : tx.auth === 'Ed25519'
                                        ? 'border-ops-border bg-ops-tint text-ops'
                                        : 'border-hairline bg-inset text-ink'
                                  }`}
                                >
                                  {tx.auth}
                                </span>
                              </td>
                              <td className="py-2.5 px-4 text-ink-secondary">{tx.detail}</td>
                              <td className="py-2.5 px-4 text-right tabular whitespace-nowrap">
                                <a
                                  href={`${TESTNET_CONFIG.explorerTxBase}${tx.hash}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 font-medium text-ink hover:underline"
                                >
                                  {shortStr(tx.hash, 8, 6)} <ExternalLink className="h-3 w-3" />
                                </a>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </div>
              )}

              {tab === 'router' && <WRouterTab snap={snap} onRefresh={refresh} />}
              {tab === 'mldsa' && <MlDsaLabTab snap={snap} />}

              {tab === 'audit' && (
                <div className="space-y-6">
                  <section className="border-b border-hairline pb-5 flex flex-wrap items-end justify-between gap-4">
                    <div>
                      <div className="text-xs font-semibold uppercase tracking-[0.1em] text-pq">
                        Direct Soroban RPC getEvents Stream
                      </div>
                      <h2 className="mt-1 font-serif text-3xl sm:text-4xl tracking-tight text-ink">
                        Live Contract Events &amp; Reproducible CLI
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => downloadAuditReceipt(snap)}
                      className="btn-press inline-flex items-center gap-2 rounded bg-ink px-4 py-2 text-xs font-semibold text-paper"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Export 1200×630 Audit PNG
                    </button>
                  </section>

                  <section className="editorial-card overflow-hidden">
                    <div className="flex items-center justify-between border-b border-hairline px-5 py-3.5">
                      <div className="flex items-center gap-2">
                        <Activity className="h-4 w-4 text-pq" />
                        <h3 className="font-serif text-xl text-ink">
                          Live Soroban Events ({events.length})
                        </h3>
                      </div>
                      <span className="tabular text-xs text-ink-muted">
                        Contract {shortStr(snap.vaultId, 10, 8)}
                      </span>
                    </div>
                    <div className="divide-y divide-hairline">
                      {events.length === 0 ? (
                        <div className="p-6 text-xs text-ink-muted">
                          No recent contract events in the current RPC window. Send a live W-address deposit in W-Router to see real-time events appear.
                        </div>
                      ) : (
                        events.map((ev) => (
                          <div
                            key={ev.id}
                            className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="tabular font-semibold text-pq">{ev.topic}</span>
                                <span className="tabular text-ink-muted">
                                  Ledger #{ev.ledger.toLocaleString('en-US')}
                                </span>
                              </div>
                              <div className="tabular text-[11px] text-ink-secondary break-all">
                                {ev.summary}
                              </div>
                            </div>
                            <a
                              href={`${TESTNET_CONFIG.explorerTxBase}${ev.txHash}`}
                              target="_blank"
                              rel="noreferrer"
                              className="tabular shrink-0 inline-flex items-center gap-1 font-medium text-ink underline underline-offset-4"
                            >
                              {shortStr(ev.txHash, 8, 6)} <ExternalLink className="h-3 w-3" />
                            </a>
                          </div>
                        ))
                      )}
                    </div>
                  </section>

                  <section className="editorial-card p-5 space-y-3">
                    <div className="flex items-center gap-2">
                      <Terminal className="h-4 w-4 text-ink" />
                      <h3 className="font-serif text-xl text-ink">Verify Directly with Stellar CLI 30.0.1</h3>
                    </div>
                    <pre className="tabular overflow-x-auto rounded border border-hairline bg-inset p-4 text-xs leading-relaxed text-ink">
{`# Query live vault stats & policy on Stellar Protocol 30 Testnet
stellar contract invoke --id ${snap.vaultId} --network testnet -- get_stats
stellar contract invoke --id ${snap.vaultId} --network testnet -- get_channels

# Reproduce all 8 Rust unit tests + full live Testnet E2E deployment & ML-DSA-65 proof
cargo test
NODE_OPTIONS=--dns-result-order=ipv4first node scripts/deploy-and-verify-testnet.mjs`}
                    </pre>
                  </section>
                </div>
              )}
            </>
          )
        )}
      </main>

      <footer className="border-t border-hairline bg-surface mt-12">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-ink-secondary">
          <div>
            <div className="font-serif text-lg text-ink">Lattis</div>
            <div>
              Post-quantum hybrid Soroban smart account &amp; CAP-0084 W-address router · Stellar Hacks: Full Orbit 2026
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <a
              href={`${TESTNET_CONFIG.stellarLabContractBase}${TESTNET_CONFIG.vaultContractId}`}
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-4 hover:text-ink"
            >
              Stellar Lab Contract
            </a>
            <a
              href="https://github.com/cecon123/lattis"
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-4 hover:text-ink"
            >
              GitHub Repository
            </a>
            <span className="tabular text-ink-muted">WASM {TESTNET_CONFIG.wasmHash.slice(0, 12)}…</span>
          </div>
        </div>
      </footer>
    </div>
  )
}

export default App
