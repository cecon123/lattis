import { useMemo, useState } from 'react'
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { AlertTriangle, CheckCircle2, KeyRound, ShieldAlert, ShieldCheck, Sparkles } from 'lucide-react'
import { TESTNET_CONFIG } from '../config/testnet'
import {
  bytesToHex,
  evaluatePolicyDecision,
  formatXlm,
  simulateOnChainMlDsaVerify,
  type PolicyAction,
  type SignerKind,
  type VaultSnapshot,
} from '../lib/stellar'

interface MlDsaLabTabProps {
  snap: VaultSnapshot
}

export function MlDsaLabTab({ snap }: MlDsaLabTabProps) {
  // Interactive __check_auth policy simulator
  const [simAction, setSimAction] = useState<PolicyAction>('payout_xlm')
  const [simSigner, setSimSigner] = useState<SignerKind>('Ed25519')
  const [simAmount, setSimAmount] = useState('50')
  const [simLockdown, setSimLockdown] = useState(snap.policy.quantumOnly)

  // Real browser-native FIPS-204 ML-DSA-65 workbench
  const [pqKeys, setPqKeys] = useState<{ publicKey: Uint8Array; secretKey: Uint8Array }>(() =>
    ml_dsa65.keygen(),
  )
  const [messageText, setMessageText] = useState(
    'Authorize LattisVault 50 XLM treasury settlement on Stellar Protocol 30',
  )
  const [tamperBit, setTamperBit] = useState(false)
  const [wrongContext, setWrongContext] = useState(false)
  const [onChainCheck, setOnChainCheck] = useState<{
    busy: boolean
    verified: boolean | null
    detail: string | null
  }>({ busy: false, verified: null, detail: null })

  const decision = useMemo(
    () =>
      evaluatePolicyDecision(
        {
          ed25519TxLimit: snap.policy.ed25519TxLimit,
          ed25519WindowLimit: snap.policy.ed25519WindowLimit,
          quantumOnly: simLockdown,
        },
        snap.stats.windowSpent,
        simAction,
        simSigner,
        Number(simAmount) || 0,
      ),
    [snap.policy, snap.stats.windowSpent, simAction, simSigner, simAmount, simLockdown],
  )

  const signedArtifact = useMemo(() => {
    const msgBytes = new TextEncoder().encode(messageText)
    const signCtx = wrongContext
      ? new Uint8Array(0)
      : new TextEncoder().encode(TESTNET_CONFIG.mldsaContext)
    const verifyCtx = new TextEncoder().encode(TESTNET_CONFIG.mldsaContext)
    const t0 = performance.now()
    const rawSig = ml_dsa65.sign(msgBytes, pqKeys.secretKey, { context: signCtx })
    const signMs = performance.now() - t0

    const finalSig = new Uint8Array(rawSig)
    if (tamperBit) {
      finalSig[128] ^= 0x01
    }

    const t1 = performance.now()
    const localValid = ml_dsa65.verify(finalSig, msgBytes, pqKeys.publicKey, {
      context: verifyCtx,
    })
    const verifyMs = performance.now() - t1

    return {
      msgBytes,
      finalSig,
      localValid,
      signMs,
      verifyMs,
      pubHex: bytesToHex(pqKeys.publicKey),
      sigHex: bytesToHex(finalSig),
    }
  }, [messageText, pqKeys, tamperBit, wrongContext])

  async function handleTestVaultHostRejection() {
    // Submits our freshly generated browser key's signature against the deployed vault's
    // stored ML-DSA-65 pubkey to prove live CAP-0087 host verification rejects foreign keys!
    setOnChainCheck({ busy: true, verified: null, detail: null })
    try {
      const res = await simulateOnChainMlDsaVerify(
        snap.vaultId,
        signedArtifact.msgBytes,
        signedArtifact.finalSig,
      )
      setOnChainCheck({ busy: false, verified: res.verified, detail: res.detail })
    } catch (e) {
      setOnChainCheck({
        busy: false,
        verified: false,
        detail: e instanceof Error ? e.message : 'Simulation failed',
      })
    }
  }

  return (
    <div className="space-y-8">
      <section className="border-b border-hairline pb-5">
        <div className="text-xs font-semibold uppercase tracking-[0.1em] text-pq">
          CAP-0087 · NIST FIPS-204 ML-DSA-65 Post-Quantum Cryptography
        </div>
        <h2 className="mt-1 font-serif text-3xl sm:text-4xl tracking-tight text-ink">
          Dual-Tier __check_auth Simulator &amp; ML-DSA-65 Workbench
        </h2>
        <p className="mt-2 max-w-2xl text-sm text-ink-secondary leading-relaxed">
          Test LattisVault&apos;s fail-closed authorization policy against live on-chain limits, and generate real{' '}
          <span className="tabular font-medium text-ink">1,952-byte</span> FIPS-204 public keys &amp;{' '}
          <span className="tabular font-medium text-ink">3,309-byte</span> signatures in your browser with domain separation{' '}
          <span className="tabular">ctx=&quot;{TESTNET_CONFIG.mldsaContext}&quot;</span>.
        </p>
      </section>

      <div className="grid gap-6 lg:grid-cols-12 items-start">
        {/* Left: __check_auth Policy Simulator */}
        <div className="lg:col-span-5 min-w-0 editorial-card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-serif text-xl text-ink">__check_auth Policy Engine</h3>
            <span className="tabular text-[11px] text-ink-muted">Live Testnet Limits</span>
          </div>

          <div className="space-y-3">
            <div>
              <label
                htmlFor="sim-action"
                className="block text-[11px] font-semibold uppercase tracking-wider text-ink-muted mb-1"
              >
                Requested Vault Action
              </label>
              <select
                id="sim-action"
                value={simAction}
                onChange={(e) => setSimAction(e.target.value as PolicyAction)}
                className="w-full rounded border border-hairline bg-paper px-3 py-2 text-sm text-ink"
              >
                <option value="payout_xlm">payout (Allowlisted XLM SAC)</option>
                <option value="payout_other_token">transfer (Non-allowlisted Token)</option>
                <option value="set_quantum_lockdown">set_quantum_lockdown (Admin)</option>
                <option value="rotate_ed25519">rotate_ed25519 (Key Rotation)</option>
              </select>
            </div>

            {simAction === 'payout_xlm' && (
              <div>
                <label
                  htmlFor="sim-amt"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-ink-muted mb-1"
                >
                  Transfer Amount (XLM) · Tx Cap: {formatXlm(snap.policy.ed25519TxLimit)} XLM
                </label>
                <input
                  id="sim-amt"
                  type="number"
                  min="1"
                  step="1"
                  value={simAmount}
                  onChange={(e) => setSimAmount(e.target.value)}
                  className="tabular w-full rounded border border-hairline bg-paper px-3 py-2 text-sm text-ink"
                />
                <div className="mt-1.5 flex gap-1.5">
                  {['5', '10', '20', '50', '250'].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setSimAmount(v)}
                      className={`rounded border px-2 py-0.5 text-[11px] tabular ${
                        simAmount === v
                          ? 'border-ink bg-ink text-paper'
                          : 'border-hairline bg-paper text-ink-secondary'
                      }`}
                    >
                      {v} XLM
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted mb-1">
                Authorization Signature Tier
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setSimSigner('Ed25519')}
                  className={`rounded border px-3 py-2 text-xs font-semibold ${
                    simSigner === 'Ed25519'
                      ? 'border-ops-border bg-ops-tint text-ops'
                      : 'border-hairline bg-paper text-ink-secondary'
                  }`}
                >
                  Ed25519 (64B)
                </button>
                <button
                  type="button"
                  onClick={() => setSimSigner('MlDsa65')}
                  className={`rounded border px-3 py-2 text-xs font-semibold ${
                    simSigner === 'MlDsa65'
                      ? 'border-pq-border bg-pq-tint text-pq'
                      : 'border-hairline bg-paper text-ink-secondary'
                  }`}
                >
                  ML-DSA-65 (3,309B)
                </button>
              </div>
            </div>

            <label className="flex items-center justify-between rounded border border-hairline bg-paper px-3 py-2.5 text-xs cursor-pointer">
              <span className="font-medium text-ink">Simulate Quantum Lockdown (quantum_only)</span>
              <input
                type="checkbox"
                checked={simLockdown}
                onChange={(e) => setSimLockdown(e.target.checked)}
                className="h-4 w-4 accent-lock"
              />
            </label>
          </div>

          <div
            className={`rounded border p-4 space-y-1.5 ${
              decision.allowed
                ? 'border-pq-border bg-pq-tint'
                : 'border-lock-border bg-lock-tint'
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-semibold">
              {decision.allowed ? (
                <ShieldCheck className="h-4 w-4 text-pq shrink-0" />
              ) : (
                <ShieldAlert className="h-4 w-4 text-lock shrink-0" />
              )}
              <span className={`tabular ${decision.allowed ? 'text-pq' : 'text-lock'}`}>
                {decision.code}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-ink-secondary">{decision.reason}</p>
          </div>
        </div>

        {/* Right: Real FIPS-204 ML-DSA-65 Keygen & Signer */}
        <div className="lg:col-span-7 min-w-0 editorial-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-pq" />
              <h3 className="font-serif text-xl text-ink">Live Browser FIPS-204 ML-DSA-65 Signer</h3>
            </div>
            <button
              type="button"
              onClick={() => {
                setPqKeys(ml_dsa65.keygen())
                setOnChainCheck({ busy: false, verified: null, detail: null })
              }}
              className="btn-press inline-flex items-center gap-1.5 rounded border border-hairline bg-paper px-3 py-1.5 text-xs font-semibold text-ink hover:border-hairline-strong"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Generate New ML-DSA-65 Keypair
            </button>
          </div>

          {/* Cryptographic footprint comparison */}
          <div className="grid grid-cols-3 gap-2.5 text-xs">
            <div className="rounded border border-hairline bg-paper p-3">
              <div className="text-[10px] uppercase tracking-wider text-ink-muted">Public Key</div>
              <div className="tabular mt-1 text-base font-semibold text-ink">1,952 B</div>
              <div className="tabular text-[11px] text-ink-muted">vs 32 B Ed25519</div>
            </div>
            <div className="rounded border border-hairline bg-paper p-3">
              <div className="text-[10px] uppercase tracking-wider text-ink-muted">Signature</div>
              <div className="tabular mt-1 text-base font-semibold text-pq">3,309 B</div>
              <div className="tabular text-[11px] text-ink-muted">
                Signed in {signedArtifact.signMs.toFixed(1)}ms
              </div>
            </div>
            <div className="rounded border border-hairline bg-paper p-3">
              <div className="text-[10px] uppercase tracking-wider text-ink-muted">Local Verify</div>
              <div
                className={`tabular mt-1 text-base font-semibold ${
                  signedArtifact.localValid ? 'text-pq' : 'text-lock'
                }`}
              >
                {signedArtifact.localValid ? 'VALID' : 'REJECTED'}
              </div>
              <div className="tabular text-[11px] text-ink-muted">
                {signedArtifact.verifyMs.toFixed(1)}ms · NIST L3
              </div>
            </div>
          </div>

          <div>
            <label
              htmlFor="pq-msg"
              className="block text-[11px] font-semibold uppercase tracking-wider text-ink-muted mb-1"
            >
              Payload Message to Sign (ctx=&quot;{TESTNET_CONFIG.mldsaContext}&quot;)
            </label>
            <input
              id="pq-msg"
              type="text"
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              className="w-full rounded border border-hairline bg-paper px-3 py-2 text-sm text-ink"
            />
          </div>

          <div className="flex flex-wrap gap-3 text-xs">
            <label className="inline-flex items-center gap-2 rounded border border-hairline bg-paper px-3 py-2 cursor-pointer">
              <input
                type="checkbox"
                checked={tamperBit}
                onChange={(e) => setTamperBit(e.target.checked)}
                className="accent-lock"
              />
              <span>Flip 1 bit in signature (byte #128)</span>
            </label>
            <label className="inline-flex items-center gap-2 rounded border border-hairline bg-paper px-3 py-2 cursor-pointer">
              <input
                type="checkbox"
                checked={wrongContext}
                onChange={(e) => setWrongContext(e.target.checked)}
                className="accent-lock"
              />
              <span>Strip domain context (empty ctx)</span>
            </label>
          </div>

          <div className="rounded border border-hairline bg-paper p-3 space-y-2 text-[11px] tabular">
            <div>
              <span className="text-ink-muted">PubKey (hex head): </span>
              <span className="text-ink break-all">{signedArtifact.pubHex.slice(0, 72)}…</span>
            </div>
            <div>
              <span className="text-ink-muted">Sig (hex head): </span>
              <span className="text-pq break-all">{signedArtifact.sigHex.slice(0, 72)}…</span>
            </div>
          </div>

          <div className="pt-2 border-t border-hairline space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-ink-secondary">
                Prove live CAP-0087 host check rejects this foreign browser key against the deployed vault&apos;s guardian key:
              </span>
              <button
                type="button"
                disabled={onChainCheck.busy}
                onClick={handleTestVaultHostRejection}
                className="btn-press rounded bg-ink px-3.5 py-2 text-xs font-semibold text-paper hover:bg-ink/90 disabled:opacity-60 shrink-0"
              >
                {onChainCheck.busy ? 'Simulating on Protocol 30…' : 'Simulate verify_mldsa On-Chain'}
              </button>
            </div>
            {onChainCheck.detail && (
              <div
                className={`rounded border p-3 text-xs flex items-start gap-2 ${
                  onChainCheck.verified
                    ? 'border-pq-border bg-pq-tint text-pq'
                    : 'border-ops-border bg-ops-tint text-ops'
                }`}
              >
                {onChainCheck.verified ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <div className="font-semibold">
                    {onChainCheck.verified
                      ? 'CAP-0087 Verified On-Chain'
                      : 'CAP-0087 Host Rejected Foreign Key (Expected)'}
                  </div>
                  <div className="tabular text-[11px] break-all mt-0.5 text-ink-secondary">
                    {onChainCheck.detail}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
