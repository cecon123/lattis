#!/usr/bin/env node
/**
 * Reproducible Stellar Protocol 30 ("Bell") Testnet Deployment & Live E2E Proof
 *
 * Deploys LattisVault, registers 3 CAP-0084 W-address deposit channels using
 * CAP-0087 ML-DSA-65 custom-account auth, routes live W-address XLM SAC deposits,
 * and proves on-chain:
 *   1. Small operational payout (8 XLM) authorized by Ed25519 -> SUCCEEDS
 *   2. High-value payout (50 XLM) authorized only by Ed25519  -> REJECTED (#5)
 *   3. Same 50 XLM payout authorized by FIPS-204 ML-DSA-65    -> SUCCEEDS (CAP-0087)
 *   4. Quantum Lockdown toggle via ML-DSA-65 blocks 1 XLM Ed25519 (#3), then restores
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const require = createRequire(path.join(ROOT, 'web', 'package.json'))

const sdk = await import(path.join(ROOT, 'web/node_modules/@stellar/stellar-sdk/lib/esm/index.js'))
const { ml_dsa65 } = await import(path.join(ROOT, 'web/node_modules/@noble/post-quantum/ml-dsa.js'))

const {
  Account,
  Address,
  Asset,
  Contract,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  authorizeEntry,
  nativeToScVal,
  rpc,
  xdr,
} = sdk

const RPC_URL = 'https://soroban-testnet.stellar.org'
const FRIENDBOT_URL = 'https://friendbot.stellar.org'
const NETWORK_PASSPHRASE = Networks.TESTNET
const XLM_SAC_ID = Asset.native().contractId(NETWORK_PASSPHRASE)
const ML_DSA_CONTEXT = new TextEncoder().encode('lattis:v1')
const XLM = 10_000_000n
const STELLAR_BIN = process.env.STELLAR_BIN || path.join(process.env.HOME, '.local/bin/stellar')

const server = new rpc.Server(RPC_URL)

function encodeMuxedContractAddress(contractIdStr, muxedId) {
  const contractBytes = StrKey.decodeContract(contractIdStr)
  const buf = new Uint8Array(40)
  buf.set(contractBytes, 0)
  const view = new DataView(buf.buffer)
  view.setBigUint64(32, BigInt(muxedId), false) // big-endian u64 per CAP-0084
  return StrKey.encodeMuxedContract(buf)
}

async function fundAccount(publicKey) {
  const res = await fetch(`${FRIENDBOT_URL}?addr=${encodeURIComponent(publicKey)}`)
  if (!res.ok) {
    const body = await res.text()
    if (!body.includes('createAccountAlreadyExist')) {
      throw new Error(`Friendbot failed for ${publicKey}: ${res.status} ${body}`)
    }
  }
}

function buildAuthSignatureScVal(kind, sigBytes) {
  // Soroban enum AuthSignature { Ed25519(BytesN<64>), MlDsa65(BytesN<3309>) }
  // Encoded as ScVal::Vec([ScVal::Symbol(variantName), ScVal::Bytes(sigBytes)])
  return xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol(kind),
    xdr.ScVal.scvBytes(new Uint8Array(sigBytes)),
  ])
}

async function sendSignedTx(tx) {
  const sendRes = await server.sendTransaction(tx)
  if (sendRes.status === 'ERROR') {
    throw new Error(`sendTransaction ERROR: ${JSON.stringify(sendRes.errorResult)}`)
  }
  for (let i = 0; i < 40; i++) {
    const getRes = await server.getTransaction(sendRes.hash)
    if (getRes.status === 'SUCCESS') {
      return { hash: sendRes.hash, ledger: getRes.ledger, result: getRes }
    }
    if (getRes.status === 'FAILED') {
      throw new Error(`Transaction ${sendRes.hash} FAILED`)
    }
    await new Promise((r) => setTimeout(r, 1500))
  }
  throw new Error(`Timed out waiting for tx ${sendRes.hash}`)
}

/**
 * Invokes a contract method where `vaultId` must authorize via `__check_auth`.
 * Signs the vault's SorobanAuthorizationEntry with either Ed25519 or ML-DSA-65.
 */
async function invokeWithVaultAuth({
  sourceKeypair,
  contractId,
  method,
  args,
  vaultId,
  signerKind, // 'Ed25519' | 'MlDsa65'
  edKeypair,
  pqSecretKey,
  expectReject = false,
}) {
  const account = await server.getAccount(sourceKeypair.publicKey())
  const seqBefore = account.sequenceNumber()
  const contract = new Contract(contractId)
  const op = contract.call(method, ...args)

  // Step 1: Simulate to discover the exact SorobanAuthorizationEntry root invocation
  const draftTx = new TransactionBuilder(account, {
    fee: '1000000',
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(op)
    .setTimeout(60)
    .build()

  const sim1 = await server.simulateTransaction(draftTx)
  if (rpc.Api.isSimulationError(sim1)) {
    throw new Error(`Initial simulation error on ${method}: ${sim1.error}`)
  }

  const latestLedger = sim1.latestLedger
  const validUntilLedger = latestLedger + 100
  const simAuths = sim1.result?.auth ?? []
  if (simAuths.length === 0) {
    throw new Error(`Expected auth entry for ${method}, got none`)
  }

  // Step 2: Sign every vault auth entry with Ed25519 or FIPS-204 ML-DSA-65
  const signedAuths = []
  for (const entry of simAuths) {
    const cred = entry.credentials
    if (
      cred.type === 'sorobanCredentialsAddress' ||
      cred.type === 'sorobanCredentialsAddressV2'
    ) {
      const addrObj = cred.address ?? cred.addressV2
      const addrStr = Address.fromScAddress(addrObj.address).toString()
      if (addrStr === vaultId) {
        const signed = await authorizeEntry(
          entry,
          async (_preimage, payloadHash) => {
            if (signerKind === 'Ed25519') {
              const sig = edKeypair.sign(payloadHash)
              return { signatureScVal: buildAuthSignatureScVal('Ed25519', sig) }
            }
            const sig = ml_dsa65.sign(payloadHash, pqSecretKey, { context: ML_DSA_CONTEXT })
            return { signatureScVal: buildAuthSignatureScVal('MlDsa65', sig) }
          },
          validUntilLedger,
          NETWORK_PASSPHRASE,
        )
        signedAuths.push(signed)
        continue
      }
    }
    signedAuths.push(entry)
  }

  // Step 3: Rebuild transaction with signed auth entries and re-simulate (triggers real __check_auth!)
  const invokeOp = Operation.invokeHostFunction({
    func: op.body.invokeHostFunctionOp.hostFunction,
    auth: signedAuths,
  })
  const txWithAuth = new TransactionBuilder(new Account(sourceKeypair.publicKey(), seqBefore), {
    fee: '1000000',
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(invokeOp)
    .setTimeout(60)
    .build()

  const sim2 = await server.simulateTransaction(txWithAuth)
  if (rpc.Api.isSimulationError(sim2)) {
    if (expectReject) {
      return { rejected: true, error: sim2.error }
    }
    throw new Error(`Signed simulation error on ${method} (${signerKind}): ${sim2.error}`)
  }
  if (expectReject) {
    throw new Error(`Expected ${method} (${signerKind}) to be rejected, but simulation succeeded!`)
  }

  // Step 4: Assemble footprint/resources and broadcast to Stellar Protocol 30 Testnet!
  const assembled = rpc.assembleTransaction(txWithAuth, sim2).build()
  assembled.sign(sourceKeypair)
  const receipt = await sendSignedTx(assembled)
  return { rejected: false, ...receipt }
}

async function invokeDirect({ sourceKeypair, contractId, method, args }) {
  const account = await server.getAccount(sourceKeypair.publicKey())
  const seqBefore = account.sequenceNumber()
  const contract = new Contract(contractId)
  const tx = new TransactionBuilder(account, {
    fee: '1000000',
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(60)
    .build()

  const sim = await server.simulateTransaction(tx)
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`Direct sim error on ${method}: ${sim.error}`)
  }
  const assembled = rpc.assembleTransaction(tx, sim).build()
  assembled.sign(sourceKeypair)
  return sendSignedTx(assembled)
}

async function main() {
  console.log('=== Lattis Protocol 30 Testnet Deployment & Live E2E Proof ===')
  console.log('XLM SAC:', XLM_SAC_ID)

  // Reuse already-deployed vault if EXISTING_VAULT_ID is provided, otherwise deploy fresh
  let deployer, depositor, recipient, edSigner, pqKeys, vaultId, edHex, pqHex
  const localKeysPath = path.join(ROOT, '.local-keys.json')

  if (process.env.EXISTING_VAULT_ID && fs.existsSync(localKeysPath)) {
    const saved = JSON.parse(fs.readFileSync(localKeysPath, 'utf8'))
    deployer = Keypair.fromSecret(saved.deployerSecret)
    depositor = Keypair.fromSecret(saved.depositorSecret)
    recipient = Keypair.fromPublicKey(saved.recipientPublic)
    edSigner = Keypair.fromSecret(saved.ed25519Secret)
    pqKeys = {
      publicKey: new Uint8Array(Buffer.from(saved.mldsa65PublicHex, 'hex')),
      secretKey: new Uint8Array(Buffer.from(saved.mldsa65SecretHex, 'hex')),
    }
    edHex = Buffer.from(edSigner.rawPublicKey()).toString('hex')
    pqHex = saved.mldsa65PublicHex
    vaultId = process.env.EXISTING_VAULT_ID
    console.log('Reusing deployed LattisVault:', vaultId)
  } else {
    deployer = Keypair.random()
    depositor = Keypair.random()
    recipient = Keypair.random()
    edSigner = Keypair.random()
    pqKeys = ml_dsa65.keygen()

    console.log('Funding 3 Stellar Testnet accounts via Friendbot...')
    await Promise.all([
      fundAccount(deployer.publicKey()),
      fundAccount(depositor.publicKey()),
      fundAccount(recipient.publicKey()),
    ])
    console.log('  Deployer :', deployer.publicKey())
    console.log('  Depositor:', depositor.publicKey())
    console.log('  Recipient:', recipient.publicKey())
    console.log('  Ed25519  :', Buffer.from(edSigner.rawPublicKey()).toString('hex'))
    console.log('  ML-DSA-65: 1952-byte FIPS-204 pubkey generated')

    fs.writeFileSync(
      localKeysPath,
      JSON.stringify(
        {
          deployerSecret: deployer.secret(),
          depositorSecret: depositor.secret(),
          recipientPublic: recipient.publicKey(),
          ed25519Secret: edSigner.secret(),
          mldsa65PublicHex: Buffer.from(pqKeys.publicKey).toString('hex'),
          mldsa65SecretHex: Buffer.from(pqKeys.secretKey).toString('hex'),
        },
        null,
        2,
      ),
    )

    const wasmPath = path.join(ROOT, 'target/wasm32v1-none/release/lattis_vault.wasm')
    edHex = Buffer.from(edSigner.rawPublicKey()).toString('hex')
    pqHex = Buffer.from(pqKeys.publicKey).toString('hex')
    const policyJson = JSON.stringify({
      allowed_token: XLM_SAC_ID,
      ed25519_tx_limit: (10n * XLM).toString(),
      ed25519_window_limit: (25n * XLM).toString(),
      quantum_only: false,
      window_secs: 3600,
    })

    console.log('Deploying LattisVault to Stellar Protocol 30 Testnet...')
    vaultId = execFileSync(
      STELLAR_BIN,
      [
        'contract',
        'deploy',
        '--wasm',
        wasmPath,
        '--source-account',
        deployer.secret(),
        '--network',
        'testnet',
        '--',
        '--ed25519_pubkey',
        edHex,
        '--mldsa_pubkey',
        pqHex,
        '--policy',
        policyJson,
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
    ).trim()
    console.log('✓ Deployed LattisVault:', vaultId)
  }

  const channels = [
    { id: 1001, label: 'Institutional RWA Settlement #1001', expectedXlm: 150, depositXlm: 150 },
    { id: 2002, label: 'APAC Stablecoin Payroll Reserve', expectedXlm: 200, depositXlm: 120 },
    { id: 3003, label: 'Partner Exchange Liquidity Desk', expectedXlm: 100, depositXlm: 80 },
  ].map((ch) => ({ ...ch, wAddress: encodeMuxedContractAddress(vaultId, ch.id) }))

  const txs = []

  // Step 1: Register 3 W-address channels using real ML-DSA-65 custom-account auth
  for (const ch of channels) {
    console.log(`Registering CAP-0084 channel #${ch.id} (${ch.wAddress.slice(0, 14)}…) via ML-DSA-65...`)
    const res = await invokeWithVaultAuth({
      sourceKeypair: deployer,
      contractId: vaultId,
      method: 'register_channel',
      args: [
        nativeToScVal(BigInt(ch.id), { type: 'u64' }),
        nativeToScVal(ch.label, { type: 'string' }),
        nativeToScVal(BigInt(ch.expectedXlm) * XLM, { type: 'i128' }),
      ],
      vaultId,
      signerKind: 'MlDsa65',
      edKeypair: edSigner,
      pqSecretKey: pqKeys.secretKey,
    })
    console.log(`  ✓ register_channel #${ch.id}: ledger ${res.ledger} | tx ${res.hash}`)
    txs.push({ step: `register_channel_${ch.id}`, auth: 'ML-DSA-65', hash: res.hash, ledger: res.ledger })
  }

  // Step 2: Route 3 real CAP-0084 W-address deposits via native XLM SAC
  for (const ch of channels) {
    console.log(`Routing ${ch.depositXlm} XLM deposit to CAP-0084 W-address #${ch.id}...`)
    const res = await invokeDirect({
      sourceKeypair: depositor,
      contractId: vaultId,
      method: 'deposit_muxed',
      args: [
        Address.fromString(depositor.publicKey()).toScVal(),
        Address.fromString(XLM_SAC_ID).toScVal(),
        Address.fromString(ch.wAddress).toScVal(),
        nativeToScVal(BigInt(ch.depositXlm) * XLM, { type: 'i128' }),
      ],
    })
    console.log(`  ✓ deposit_muxed #${ch.id}: ledger ${res.ledger} | tx ${res.hash}`)
    txs.push({
      step: `deposit_muxed_${ch.id}`,
      auth: 'Depositor (CAP-0084 W-address)',
      amountXlm: ch.depositXlm,
      wAddress: ch.wAddress,
      hash: res.hash,
      ledger: res.ledger,
    })
  }

  // Step 3: Operational payout (8 XLM <= 10 XLM limit) via Ed25519 fast-path -> SUCCEEDS
  console.log('Executing 8 XLM operational payout via Ed25519 fast-path...')
  const smallRes = await invokeWithVaultAuth({
    sourceKeypair: deployer,
    contractId: vaultId,
    method: 'payout',
    args: [
      Address.fromString(XLM_SAC_ID).toScVal(),
      Address.fromString(recipient.publicKey()).toScVal(),
      nativeToScVal(8n * XLM, { type: 'i128' }),
      nativeToScVal(101n, { type: 'u64' }),
    ],
    vaultId,
    signerKind: 'Ed25519',
    edKeypair: edSigner,
    pqSecretKey: pqKeys.secretKey,
  })
  console.log(`  ✓ Ed25519 small payout (8 XLM): ledger ${smallRes.ledger} | tx ${smallRes.hash}`)
  txs.push({ step: 'payout_8xlm_ed25519', auth: 'Ed25519', amountXlm: 8, hash: smallRes.hash, ledger: smallRes.ledger })

  // Step 4: Attempt 50 XLM high-value payout via Ed25519 -> MUST BE REJECTED ON-CHAIN (#5)
  console.log('Proving 50 XLM payout via Ed25519-only is REJECTED on-chain by __check_auth...')
  const rejHigh = await invokeWithVaultAuth({
    sourceKeypair: deployer,
    contractId: vaultId,
    method: 'payout',
    args: [
      Address.fromString(XLM_SAC_ID).toScVal(),
      Address.fromString(recipient.publicKey()).toScVal(),
      nativeToScVal(50n * XLM, { type: 'i128' }),
      nativeToScVal(202n, { type: 'u64' }),
    ],
    vaultId,
    signerKind: 'Ed25519',
    edKeypair: edSigner,
    pqSecretKey: pqKeys.secretKey,
    expectReject: true,
  })
  console.log(`  ✓ Rejected as expected: ${rejHigh.error.slice(0, 120)}`)

  // Step 5: Same 50 XLM high-value payout via CAP-0087 ML-DSA-65 -> SUCCEEDS ON-CHAIN!
  console.log('Executing 50 XLM high-value payout via CAP-0087 ML-DSA-65 post-quantum auth...')
  const pqPayRes = await invokeWithVaultAuth({
    sourceKeypair: deployer,
    contractId: vaultId,
    method: 'payout',
    args: [
      Address.fromString(XLM_SAC_ID).toScVal(),
      Address.fromString(recipient.publicKey()).toScVal(),
      nativeToScVal(50n * XLM, { type: 'i128' }),
      nativeToScVal(202n, { type: 'u64' }),
    ],
    vaultId,
    signerKind: 'MlDsa65',
    edKeypair: edSigner,
    pqSecretKey: pqKeys.secretKey,
  })
  console.log(`  ✓ ML-DSA-65 high-value payout (50 XLM): ledger ${pqPayRes.ledger} | tx ${pqPayRes.hash}`)
  txs.push({ step: 'payout_50xlm_mldsa65', auth: 'ML-DSA-65 (CAP-0087)', amountXlm: 50, hash: pqPayRes.hash, ledger: pqPayRes.ledger })

  // Step 6: Quantum Lockdown ON -> prove 1 XLM Ed25519 rejected (#3) -> Lockdown OFF
  console.log('Engaging Quantum Lockdown via ML-DSA-65...')
  const lockOn = await invokeWithVaultAuth({
    sourceKeypair: deployer,
    contractId: vaultId,
    method: 'set_quantum_lockdown',
    args: [nativeToScVal(true, { type: 'bool' })],
    vaultId,
    signerKind: 'MlDsa65',
    edKeypair: edSigner,
    pqSecretKey: pqKeys.secretKey,
  })
  console.log(`  ✓ Quantum Lockdown ON: ledger ${lockOn.ledger} | tx ${lockOn.hash}`)
  txs.push({ step: 'quantum_lockdown_on', auth: 'ML-DSA-65 (CAP-0087)', hash: lockOn.hash, ledger: lockOn.ledger })

  const rejLock = await invokeWithVaultAuth({
    sourceKeypair: deployer,
    contractId: vaultId,
    method: 'payout',
    args: [
      Address.fromString(XLM_SAC_ID).toScVal(),
      Address.fromString(recipient.publicKey()).toScVal(),
      nativeToScVal(1n * XLM, { type: 'i128' }),
      nativeToScVal(303n, { type: 'u64' }),
    ],
    vaultId,
    signerKind: 'Ed25519',
    edKeypair: edSigner,
    pqSecretKey: pqKeys.secretKey,
    expectReject: true,
  })
  console.log(`  ✓ 1 XLM Ed25519 blocked under Lockdown: ${rejLock.error.slice(0, 120)}`)

  console.log('Restoring hybrid mode (Quantum Lockdown OFF) via ML-DSA-65...')
  const lockOff = await invokeWithVaultAuth({
    sourceKeypair: deployer,
    contractId: vaultId,
    method: 'set_quantum_lockdown',
    args: [nativeToScVal(false, { type: 'bool' })],
    vaultId,
    signerKind: 'MlDsa65',
    edKeypair: edSigner,
    pqSecretKey: pqKeys.secretKey,
  })
  console.log(`  ✓ Quantum Lockdown OFF: ledger ${lockOff.ledger} | tx ${lockOff.hash}`)
  txs.push({ step: 'quantum_lockdown_off', auth: 'ML-DSA-65 (CAP-0087)', hash: lockOff.hash, ledger: lockOff.ledger })

  const manifest = {
    network: 'testnet',
    protocolVersion: 30,
    rpcUrl: RPC_URL,
    networkPassphrase: NETWORK_PASSPHRASE,
    xlmSacId: XLM_SAC_ID,
    vaultContractId: vaultId,
    deployerPublic: deployer.publicKey(),
    depositorPublic: depositor.publicKey(),
    recipientPublic: recipient.publicKey(),
    ed25519PubkeyHex: edHex,
    mldsa65PubkeyHex: pqHex,
    mldsaContext: 'lattis:v1',
    policy: {
      ed25519TxLimitStroops: (10n * XLM).toString(),
      ed25519WindowLimitStroops: (25n * XLM).toString(),
      windowSecs: 3600,
      quantumOnly: false,
    },
    channels,
    verifiedRejections: {
      ed25519OverLimit50Xlm: rejHigh.error,
      ed25519UnderLockdown1Xlm: rejLock.error,
    },
    transactions: txs,
    deployedAt: new Date().toISOString(),
  }

  fs.writeFileSync(path.join(ROOT, 'deployments/testnet.json'), JSON.stringify(manifest, null, 2))
  console.log('\n✅ ALL LIVE PROTOCOL 30 TESTNET PROOFS PASSED! Saved deployments/testnet.json')
}

main().catch((err) => {
  console.error('❌ E2E failed:', err)
  process.exit(1)
})
