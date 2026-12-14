import {
  Account,
  Address,
  Contract,
  Keypair,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk'
import { TESTNET_CONFIG } from '../config/testnet'

export const STROOPS_PER_XLM = 10_000_000

const DUMMY_SOURCE = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'

export interface VaultPolicyView {
  allowedToken: string
  ed25519TxLimit: number
  ed25519WindowLimit: number
  windowSecs: number
  quantumOnly: boolean
}

export interface VaultStatsView {
  ed25519AuthCount: number
  mldsaAuthCount: number
  totalRoutedDeposits: number
  totalPayouts: number
  channelCount: number
  windowStart: number
  windowSpent: number
}

export interface DepositChannelView {
  muxedId: string
  wAddress: string
  label: string
  expectedAmount: number
  routedDeposits: number
  depositCount: number
  createdAt: number
}

export interface LedgerMeta {
  sequence: number
  protocolVersion: number
  closeTimeSec: number
}

export interface VaultSnapshot {
  vaultId: string
  ledger: LedgerMeta
  xlmBalanceStroops: number
  policy: VaultPolicyView
  stats: VaultStatsView
  ed25519PubkeyHex: string
  mldsaPubkeyHex: string
  channels: DepositChannelView[]
}

export interface VaultEventView {
  id: string
  ledger: number
  closedAt: string
  topic: string
  summary: string
  txHash: string
}

export function getRpcServer(): rpc.Server {
  return new rpc.Server(TESTNET_CONFIG.rpcUrl)
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

export function formatXlm(stroops: number | bigint, decimals = 2): string {
  const val = typeof stroops === 'bigint' ? Number(stroops) / STROOPS_PER_XLM : stroops / STROOPS_PER_XLM
  return val.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })
}

export function shortStr(s: string, head = 8, tail = 6): string {
  if (!s || s.length <= head + tail + 3) return s
  return `${s.slice(0, head)}…${s.slice(-tail)}`
}

/**
 * Encodes a CAP-0084 muxed contract address (`W...` strkey) from a `C...` contract ID
 * and an unsigned 64-bit channel/invoice identifier.
 */
export function encodeMuxedContract(contractId: string, muxedId: bigint | number | string): string {
  if (!StrKey.isValidContract(contractId)) {
    throw new Error('Invalid C... Soroban contract address')
  }
  const idBig = BigInt(muxedId)
  if (idBig < 0n || idBig > 18446744073709551615n) {
    throw new Error('Muxed ID must fit in uint64 (0 .. 2^64 - 1)')
  }
  const rawC = StrKey.decodeContract(contractId)
  const buf = new Uint8Array(40)
  buf.set(rawC, 0)
  new DataView(buf.buffer).setBigUint64(32, idBig, false)
  return StrKey.encodeMuxedContract(buf)
}

/**
 * Decodes a CAP-0084 `W...` muxed contract strkey back to its underlying `C...` contract
 * address and 64-bit muxed ID.
 */
export function decodeMuxedContract(wAddress: string): { contractId: string; muxedId: bigint } {
  const trimmed = wAddress.trim()
  if (!StrKey.isValidMuxedContract(trimmed)) {
    throw new Error('Not a valid CAP-0084 W... muxed contract address')
  }
  const raw = StrKey.decodeMuxedContract(trimmed)
  const contractId = StrKey.encodeContract(raw.slice(0, 32))
  const muxedId = new DataView(raw.buffer, raw.byteOffset, raw.byteLength).getBigUint64(32, false)
  return { contractId, muxedId }
}

async function simulateRead<T>(
  server: rpc.Server,
  contractId: string,
  method: string,
  args: xdr.ScVal[] = [],
): Promise<T> {
  const dummy = new Account(DUMMY_SOURCE, '0')
  const contract = new Contract(contractId)
  const tx = new TransactionBuilder(dummy, {
    fee: '100000',
    networkPassphrase: TESTNET_CONFIG.networkPassphrase,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build()

  const sim = await server.simulateTransaction(tx)
  if (rpc.Api.isSimulationError(sim) || !sim.result) {
    throw new Error(rpc.Api.isSimulationError(sim) ? sim.error : `Empty simulation for ${method}`)
  }
  return scValToNative(sim.result.retval) as T
}

export async function fetchVaultSnapshot(vaultId = TESTNET_CONFIG.vaultContractId): Promise<VaultSnapshot> {
  const server = getRpcServer()
  const [latest, rawPolicy, rawStats, rawChannels, rawEdPk, rawPqPk, rawBal] = await Promise.all([
    server.getLatestLedger(),
    simulateRead<Record<string, unknown>>(server, vaultId, 'get_policy'),
    simulateRead<Record<string, unknown>>(server, vaultId, 'get_stats'),
    simulateRead<Array<Record<string, unknown>>>(server, vaultId, 'get_channels'),
    simulateRead<Uint8Array>(server, vaultId, 'get_ed25519_pubkey'),
    simulateRead<Uint8Array>(server, vaultId, 'get_mldsa_pubkey'),
    simulateRead<bigint>(server, TESTNET_CONFIG.xlmSacId, 'balance', [
      Address.fromString(vaultId).toScVal(),
    ]),
  ])

  const channels: DepositChannelView[] = (rawChannels ?? []).map((ch) => {
    const idStr = String(ch.muxed_id)
    return {
      muxedId: idStr,
      wAddress: encodeMuxedContract(vaultId, idStr),
      label: String(ch.label ?? 'Unlabeled Channel'),
      expectedAmount: Number(ch.expected_amount ?? 0),
      routedDeposits: Number(ch.routed_deposits ?? 0),
      depositCount: Number(ch.deposit_count ?? 0),
      createdAt: Number(ch.created_at ?? 0),
    }
  })

  return {
    vaultId,
    ledger: {
      sequence: Number(latest.sequence),
      protocolVersion: Number(latest.protocolVersion),
      closeTimeSec: Number((latest as unknown as { closeTime?: string | number }).closeTime ?? 0),
    },
    xlmBalanceStroops: Number(rawBal ?? 0n),
    policy: {
      allowedToken: String(rawPolicy.allowed_token),
      ed25519TxLimit: Number(rawPolicy.ed25519_tx_limit ?? 0),
      ed25519WindowLimit: Number(rawPolicy.ed25519_window_limit ?? 0),
      windowSecs: Number(rawPolicy.window_secs ?? 3600),
      quantumOnly: Boolean(rawPolicy.quantum_only),
    },
    stats: {
      ed25519AuthCount: Number(rawStats.ed25519_auth_count ?? 0),
      mldsaAuthCount: Number(rawStats.mldsa_auth_count ?? 0),
      totalRoutedDeposits: Number(rawStats.total_routed_deposits ?? 0),
      totalPayouts: Number(rawStats.total_payouts ?? 0),
      channelCount: Number(rawStats.channel_count ?? 0),
      windowStart: Number(rawStats.window_start ?? 0),
      windowSpent: Number(rawStats.window_spent ?? 0),
    },
    ed25519PubkeyHex: bytesToHex(new Uint8Array(rawEdPk)),
    mldsaPubkeyHex: bytesToHex(new Uint8Array(rawPqPk)),
    channels,
  }
}

export async function fetchVaultEvents(
  vaultId = TESTNET_CONFIG.vaultContractId,
  latestLedger?: number,
): Promise<VaultEventView[]> {
  const server = getRpcServer()
  const head = latestLedger ?? (await server.getLatestLedger()).sequence
  // Keep within Soroban RPC retention window while capturing our live E2E events
  const startLedger = Math.max(TESTNET_CONFIG.firstEventLedger, head - 10_000)
  const resp = await server.getEvents({
    startLedger,
    filters: [{ type: 'contract', contractIds: [vaultId] }],
    limit: 30,
  })
  return (resp.events ?? [])
    .slice()
    .reverse()
    .map((ev) => {
      const topicParts = (ev.topic ?? []).map((t) => {
        try {
          return String(scValToNative(t))
        } catch {
          return '?'
        }
      })
      let summary = ''
      try {
        const val = scValToNative(ev.value)
        summary =
          typeof val === 'object' && val !== null
            ? JSON.stringify(val, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))
            : String(val)
      } catch {
        summary = '(binary XDR payload)'
      }
      return {
        id: ev.id,
        ledger: ev.ledger,
        closedAt: ev.ledgerClosedAt,
        topic: topicParts.join(' · '),
        summary,
        txHash: ev.txHash,
      }
    })
}

/**
 * Calls `LattisVault::verify_mldsa(message, signature)` directly on Stellar Protocol 30
 * Testnet via `simulateTransaction`, exercising the live CAP-0087 host function.
 */
export async function simulateOnChainMlDsaVerify(
  vaultId: string,
  message: Uint8Array,
  signature: Uint8Array,
): Promise<{ verified: boolean; detail: string; cpuInsns?: string }> {
  const server = getRpcServer()
  const dummy = new Account(DUMMY_SOURCE, '0')
  const contract = new Contract(vaultId)
  const tx = new TransactionBuilder(dummy, {
    fee: '100000',
    networkPassphrase: TESTNET_CONFIG.networkPassphrase,
  })
    .addOperation(
      contract.call(
        'verify_mldsa',
        xdr.ScVal.scvBytes(new Uint8Array(message)),
        xdr.ScVal.scvBytes(new Uint8Array(signature)),
      ),
    )
    .setTimeout(30)
    .build()

  const sim = await server.simulateTransaction(tx)
  if (rpc.Api.isSimulationError(sim)) {
    return {
      verified: false,
      detail: sim.error,
    }
  }
  return {
    verified: Boolean(sim.result && scValToNative(sim.result.retval)),
    detail: 'CAP-0087 host function ml_dsa_65_verify succeeded on Stellar Protocol 30 Testnet',
  }
}

/**
 * Funds a fresh ephemeral Stellar Testnet sender via Friendbot and executes a REAL
 * on-chain `deposit_muxed` transaction using a CAP-0084 `W...` muxed contract address.
 */
export async function sendLiveTestnetMuxedDeposit(
  vaultId: string,
  muxedId: bigint | number | string,
  amountXlm: number,
  onProgress?: (status: string) => void,
): Promise<{ txHash: string; ledger: number; senderPublic: string; wAddress: string }> {
  if (!Number.isFinite(amountXlm) || amountXlm <= 0 || amountXlm > 500) {
    throw new Error('Enter a valid deposit between 0.1 and 500 XLM')
  }
  const wAddress = encodeMuxedContract(vaultId, muxedId)
  const sender = Keypair.random()

  onProgress?.(`Funding ephemeral sender ${shortStr(sender.publicKey())} via Testnet Friendbot…`)
  const fbRes = await fetch(`${TESTNET_CONFIG.friendbotUrl}?addr=${encodeURIComponent(sender.publicKey())}`)
  if (!fbRes.ok) {
    throw new Error(`Friendbot HTTP ${fbRes.status}`)
  }

  const server = getRpcServer()
  onProgress?.('Simulating CAP-0084 W-address deposit on Protocol 30 Testnet…')
  const account = await server.getAccount(sender.publicKey())
  const contract = new Contract(vaultId)
  const amountStroops = BigInt(Math.round(amountXlm * STROOPS_PER_XLM))

  const tx = new TransactionBuilder(account, {
    fee: '1000000',
    networkPassphrase: TESTNET_CONFIG.networkPassphrase,
  })
    .addOperation(
      contract.call(
        'deposit_muxed',
        Address.fromString(sender.publicKey()).toScVal(),
        Address.fromString(TESTNET_CONFIG.xlmSacId).toScVal(),
        Address.fromString(wAddress).toScVal(),
        nativeToScVal(amountStroops, { type: 'i128' }),
      ),
    )
    .setTimeout(60)
    .build()

  const sim = await server.simulateTransaction(tx)
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`Simulation failed: ${sim.error}`)
  }

  onProgress?.('Broadcasting signed transaction to Stellar Testnet…')
  const assembled = rpc.assembleTransaction(tx, sim).build()
  assembled.sign(sender)
  const sendRes = await server.sendTransaction(assembled)
  if (sendRes.status === 'ERROR') {
    throw new Error('Transaction rejected by Stellar Testnet RPC')
  }

  onProgress?.(`Waiting for ledger finality (${shortStr(sendRes.hash, 10, 6)})…`)
  for (let i = 0; i < 35; i++) {
    const getRes = await server.getTransaction(sendRes.hash)
    if (getRes.status === 'SUCCESS') {
      return {
        txHash: sendRes.hash,
        ledger: getRes.ledger,
        senderPublic: sender.publicKey(),
        wAddress,
      }
    }
    if (getRes.status === 'FAILED') {
      throw new Error(`Transaction ${sendRes.hash} failed on-chain`)
    }
    await new Promise((r) => setTimeout(r, 1500))
  }
  throw new Error('Timed out waiting for transaction confirmation')
}

export type PolicyAction = 'payout_xlm' | 'payout_other_token' | 'set_quantum_lockdown' | 'rotate_ed25519'
export type SignerKind = 'Ed25519' | 'MlDsa65'

export interface PolicyDecision {
  allowed: boolean
  code: string
  reason: string
}

/**
 * Exact client-side mirror of `LattisVault::__check_auth` policy engine for instant
 * interactive decision simulation.
 */
export function evaluatePolicyDecision(
  policy: Pick<VaultPolicyView, 'ed25519TxLimit' | 'ed25519WindowLimit' | 'quantumOnly'>,
  windowSpentStroops: number,
  action: PolicyAction,
  signer: SignerKind,
  amountXlm: number,
): PolicyDecision {
  if (signer === 'MlDsa65') {
    return {
      allowed: true,
      code: 'OK (CAP-0087)',
      reason:
        'Authorized by sovereign NIST FIPS-204 ML-DSA-65 signature verified natively by Protocol 30 host function.',
    }
  }

  if (policy.quantumOnly) {
    return {
      allowed: false,
      code: 'Error(Contract, #3) · QuantumLockdownActive',
      reason: 'Quantum Lockdown is engaged — all Ed25519 authorization is blocked on-chain.',
    }
  }

  if (action !== 'payout_xlm') {
    return {
      allowed: false,
      code: 'Error(Contract, #4) · RequiresQuantumSignature',
      reason:
        'Admin operations and non-allowlisted token calls fail closed and strictly require ML-DSA-65.',
    }
  }

  const stroops = Math.round(amountXlm * STROOPS_PER_XLM)
  if (stroops <= 0) {
    return {
      allowed: false,
      code: 'Error(Contract, #8) · InvalidAmount',
      reason: 'Payout amount must be strictly positive.',
    }
  }

  if (stroops > policy.ed25519TxLimit) {
    return {
      allowed: false,
      code: 'Error(Contract, #5) · ExceedsEd25519TxLimit',
      reason: `Amount (${amountXlm} XLM) exceeds per-tx Ed25519 cap (${formatXlm(policy.ed25519TxLimit)} XLM). Co-sign with ML-DSA-65.`,
    }
  }

  if (windowSpentStroops + stroops > policy.ed25519WindowLimit) {
    return {
      allowed: false,
      code: 'Error(Contract, #6) · ExceedsRollingWindowLimit',
      reason: `Rolling window spend (${formatXlm(windowSpentStroops + stroops)} XLM) exceeds ${formatXlm(policy.ed25519WindowLimit)} XLM cap. Use ML-DSA-65 or wait for window reset.`,
    }
  }

  return {
    allowed: true,
    code: 'OK (Ed25519 Fast-Path)',
    reason: `Within per-tx cap (${formatXlm(policy.ed25519TxLimit)} XLM) and rolling window budget (${formatXlm(policy.ed25519WindowLimit - windowSpentStroops - stroops)} XLM remaining after tx).`,
  }
}
