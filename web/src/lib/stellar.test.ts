import { describe, expect, it } from 'vitest'
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { TESTNET_CONFIG } from '../config/testnet'
import {
  decodeMuxedContract,
  encodeMuxedContract,
  evaluatePolicyDecision,
  STROOPS_PER_XLM,
} from './stellar'

describe('CAP-0084 W-address muxed contract codec', () => {
  it('round-trips contract ID and 64-bit muxed ID faithfully', () => {
    const w = encodeMuxedContract(TESTNET_CONFIG.vaultContractId, 1001n)
    expect(w.startsWith('W')).toBe(true)
    expect(w.length).toBe(69)
    const decoded = decodeMuxedContract(w)
    expect(decoded.contractId).toBe(TESTNET_CONFIG.vaultContractId)
    expect(decoded.muxedId).toBe(1001n)

    const maxU64 = 18446744073709551615n
    const wMax = encodeMuxedContract(TESTNET_CONFIG.vaultContractId, maxU64)
    expect(decodeMuxedContract(wMax).muxedId).toBe(maxU64)
  })

  it('rejects non-W addresses on decode', () => {
    expect(() => decodeMuxedContract(TESTNET_CONFIG.vaultContractId)).toThrow()
  })
})

describe('CAP-0087 FIPS-204 ML-DSA-65 browser cryptography', () => {
  it('generates 1952B pubkey, signs 3309B sig with lattis:v1 context, and rejects 1-bit tamper', () => {
    const keys = ml_dsa65.keygen()
    expect(keys.publicKey.length).toBe(1952)
    const msg = new TextEncoder().encode('Lattis Protocol 30 Post-Quantum Test')
    const ctx = new TextEncoder().encode(TESTNET_CONFIG.mldsaContext)
    const sig = ml_dsa65.sign(msg, keys.secretKey, { context: ctx })
    expect(sig.length).toBe(3309)
    expect(ml_dsa65.verify(sig, msg, keys.publicKey, { context: ctx })).toBe(true)

    // Wrong domain separation context must fail
    expect(ml_dsa65.verify(sig, msg, keys.publicKey, { context: new Uint8Array(0) })).toBe(false)

    // 1-bit flip in signature must fail
    const tampered = new Uint8Array(sig)
    tampered[42] ^= 0x01
    expect(ml_dsa65.verify(tampered, msg, keys.publicKey, { context: ctx })).toBe(false)
  })
})

describe('__check_auth dual-tier policy mirror', () => {
  const policy = {
    ed25519TxLimit: 10 * STROOPS_PER_XLM,
    ed25519WindowLimit: 25 * STROOPS_PER_XLM,
    quantumOnly: false,
  }

  it('enforces Ed25519 tx cap, rolling window, admin restriction, and Quantum Lockdown', () => {
    expect(evaluatePolicyDecision(policy, 0, 'payout_xlm', 'Ed25519', 8).allowed).toBe(true)
    expect(evaluatePolicyDecision(policy, 0, 'payout_xlm', 'Ed25519', 50).code).toContain('#5')
    expect(evaluatePolicyDecision(policy, 20 * STROOPS_PER_XLM, 'payout_xlm', 'Ed25519', 8).code).toContain('#6')
    expect(evaluatePolicyDecision(policy, 0, 'set_quantum_lockdown', 'Ed25519', 0).code).toContain('#4')
    expect(evaluatePolicyDecision({ ...policy, quantumOnly: true }, 0, 'payout_xlm', 'Ed25519', 1).code).toContain('#3')

    // ML-DSA-65 bypasses Ed25519 operational caps and lockdown cleanly
    expect(evaluatePolicyDecision({ ...policy, quantumOnly: true }, 0, 'payout_xlm', 'MlDsa65', 500).allowed).toBe(true)
    expect(evaluatePolicyDecision(policy, 0, 'set_quantum_lockdown', 'MlDsa65', 0).allowed).toBe(true)
  })
})
