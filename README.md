# Lattis

**Post-Quantum Hybrid Treasury Smart Account & `W...` Muxed Deposit Router for Stellar Protocol 30 ("Bell").**

Lattis is a native Soroban `CustomAccountInterface` treasury vault built from scratch on Stellar Protocol 30 (`soroban-sdk 30.0.0`, `stellar-cli 30.0.1`, `@stellar/stellar-sdk 17.5.0`). It combines two Protocol 30 primitives that solve real institutional custody and payment-routing pain points in a single contract:

1. **CAP-0087 Post-Quantum Hybrid Authorization (`ML-DSA-65` + `Ed25519`):** Routine operational payouts under strict per-transaction and rolling-window caps can move quickly with 64-byte `Ed25519` signatures. High-value payouts, policy edits, channel registration, key rotation, and emergency **Quantum Lockdown** require a native NIST FIPS-204 **ML-DSA-65** signature (`1,952`-byte public key, `3,309`-byte signature, domain context `"lattis:v1"`) verified on-chain by Stellar Protocol 30's host function `env.crypto().ml_dsa_65_verify(...)`.
2. **CAP-0084 Single-Vault `W...` Muxed Deposit Routing:** Exchanges, payment desks, and RWA issuers normally deploy thousands of forwarder contracts or lose deposits to forgotten text memos. Lattis gives every invoice, customer, or payroll bucket a deterministic 69-character `W...` muxed contract address (`32B contract_id + 8B big-endian u64 channel_id`) that settles directly into **one vault** via `deposit_muxed` with automatic per-channel accounting and Soroban events.

- **Live Web Workbench:** https://cecon123.github.io/lattis/
- **Live Protocol 30 Testnet Contract:** [`CA5GHFMYDIMVOE7TU66RHIDY7AA2QSSD4AKNXPY4BEVT3Y4YZ7MVBN3R`](https://lab.stellar.org/r/testnet/contract/CA5GHFMYDIMVOE7TU66RHIDY7AA2QSSD4AKNXPY4BEVT3Y4YZ7MVBN3R)
- **Demo Video:** [`docs/lattis-demo.mp4`](docs/lattis-demo.mp4) (also served at https://cecon123.github.io/lattis/lattis-demo.mp4)

---

## Screenshots (Live Protocol 30 Testnet)

| Treasury Overview (`297.00 XLM` live balance, dual-tier caps) | CAP-0084 `W...` Deposit Router (`355.00 XLM` routed) |
|---|---|
| ![Lattis Treasury Overview](docs/screenshots/treasury-overview.png) | ![Lattis W-Router](docs/screenshots/w-router.png) |

| CAP-0087 ML-DSA-65 Workbench & `__check_auth` Simulator | Direct Soroban RPC `getEvents` Audit Trail |
|---|---|
| ![Lattis ML-DSA-65 Lab](docs/screenshots/mldsa-lab.png) | ![Lattis Audit Log](docs/screenshots/audit-log.png) |

---

## How to Run

### 1. Run the Interactive Web Workbench (1 Command)

No API keys or secrets are required. The frontend reads live state directly from Stellar Protocol 30 Testnet (`https://soroban-testnet.stellar.org`).

```bash
cd web && npm install && npm run dev
```

Open `http://localhost:5173`. Optional environment overrides:

```bash
# Default values baked into web/src/config/testnet.ts
VITE_RPC_URL=https://soroban-testnet.stellar.org
VITE_VAULT_ID=CA5GHFMYDIMVOE7TU66RHIDY7AA2QSSD4AKNXPY4BEVT3Y4YZ7MVBN3R
```

### 2. Run All Automated Tests (Rust Contract + Web Crypto/Policy)

```bash
# 8 Rust contract unit tests using real ed25519-dalek + real fips204 ML-DSA-65
cargo test

# 4 Web unit tests covering CAP-0084 W-codec, @noble/post-quantum ML-DSA-65, and __check_auth rules
cd web && npm test
```

### 3. Build Optimized Soroban WASM (`21.3 KB`)

```bash
rustup target add wasm32v1-none
stellar contract build --optimize
```

### 4. Reproduce the Full Live Protocol 30 Testnet Deployment & E2E Proof

Generates fresh ephemeral Testnet keys locally, funds them via Friendbot, uploads and deploys `LattisVault`, executes real ML-DSA-65 & Ed25519 custom-account transactions, routes CAP-0084 `W...` deposits, and verifies on-chain rejections:

```bash
NODE_OPTIONS=--dns-result-order=ipv4first node scripts/deploy-and-verify-testnet.mjs
```

---

## Verified Stellar Protocol 30 Testnet Proof

All transactions below ran against live **Stellar Protocol 30 Testnet** (`Test SDF Network ; September 2015`, RPC `https://soroban-testnet.stellar.org`). Full metadata is recorded in [`deployments/testnet.json`](deployments/testnet.json).

- **Vault Contract ID:** `CA5GHFMYDIMVOE7TU66RHIDY7AA2QSSD4AKNXPY4BEVT3Y4YZ7MVBN3R`
- **Optimized WASM Hash:** `c3feb21e4fbe078a009ce381d668f2292cfe539beff1768f101d92a6c6f57343` (`21,854 bytes`)
- **Native XLM SAC:** `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`
- **ML-DSA-65 Domain Context:** `"lattis:v1"`

| Step | Authorization | Result | Ledger | Transaction |
|---|---|---|---|---|
| Register channel `#1001` (RWA Settlement) | **CAP-0087 ML-DSA-65** (`3,309 B`) | Confirmed | `6,240,765` | [`7f8e4abd…`](https://stellar.expert/explorer/testnet/tx/7f8e4abd366d687431da2d7712617b22036c424cd14e51e760da1471744fa3a1) |
| Register channel `#2002` (APAC Payroll) | **CAP-0087 ML-DSA-65** (`3,309 B`) | Confirmed | `6,240,766` | [`548e39b3…`](https://stellar.expert/explorer/testnet/tx/548e39b375a355515799cc5ddc94a53628848f47fbd5fa8afa21f7f5f0867da9) |
| Register channel `#3003` (Exchange Desk) | **CAP-0087 ML-DSA-65** (`3,309 B`) | Confirmed | `6,240,767` | [`1be43605…`](https://stellar.expert/explorer/testnet/tx/1be436055055209c78ff8ce203ca588a0125b998aa48ffddfc0c1db99d9e99c4) |
| `deposit_muxed` `+150 XLM` -> `WA5GHF…D5EKLA` | **CAP-0084 `W...`** (`#1001`) | Confirmed | `6,240,768` | [`d9a9acf9…`](https://stellar.expert/explorer/testnet/tx/d9a9acf9b73ffea7258ea49e0f9b35c767f178fe8d6b7f8885b0840b6c7854e5) |
| `deposit_muxed` `+120 XLM` -> `WA5GHF…H2LUPW` | **CAP-0084 `W...`** (`#2002`) | Confirmed | `6,240,769` | [`268b7925…`](https://stellar.expert/explorer/testnet/tx/268b7925de5889efb29e18ae7f6960ff5cfabfb834d8cb29e436d1c2528e60ca) |
| `deposit_muxed` `+80 XLM` -> `WA5GHF…LXMFEG` | **CAP-0084 `W...`** (`#3003`) | Confirmed | `6,240,770` | [`b9e1ef0d…`](https://stellar.expert/explorer/testnet/tx/b9e1ef0dbcad5a7ef6be32d8a34a2b0a0234a5e1efcbaf4836ef0c6e3a36535a) |
| `payout` `8 XLM` (within `10 XLM` cap) | **Ed25519 Fast-Path** (`64 B`) | Confirmed | `6,240,771` | [`b32c5a7b…`](https://stellar.expert/explorer/testnet/tx/b32c5a7b5019cb0150a6deb3ec3e90448c8769df1f3248bc0de604516b336978) |
| `payout` `50 XLM` (exceeds `10 XLM` cap) | **Ed25519 Only** | **Rejected on-chain** (`Error(Auth, InvalidAction)`) | — | Simulated & enforced by `__check_auth` |
| `payout` `50 XLM` (same payout) | **CAP-0087 ML-DSA-65** (`3,309 B`) | Confirmed | `6,240,772` | [`9a8efc3c…`](https://stellar.expert/explorer/testnet/tx/9a8efc3c804f965939e976c2bdec0a2cec32d411a6cfdb1a4a682edb1b4eee6b) |
| `set_quantum_lockdown(true)` | **CAP-0087 ML-DSA-65** (`3,309 B`) | Confirmed | `6,240,773` | [`161c53aa…`](https://stellar.expert/explorer/testnet/tx/161c53aa1cae4f29b2eb5ec7af6d1c57c75960d08d23624ca9d7c2647dfcd12a) |
| `payout` `1 XLM` during Quantum Lockdown | **Ed25519 Only** | **Rejected on-chain** (`Error(Auth, InvalidAction)`) | — | Simulated & enforced by `__check_auth` |
| `set_quantum_lockdown(false)` | **CAP-0087 ML-DSA-65** (`3,309 B`) | Confirmed | `6,240,774` | [`f439a744…`](https://stellar.expert/explorer/testnet/tx/f439a74427caa9a8b7562caf7c84bf0adbb3980b450fc1840f780a04de664c25) |
| Browser live W-deposit `+5 XLM` -> `#4004` | **CAP-0084 `W...`** (Friendbot E2E) | Confirmed | `6,240,883` | [`e24e0dcb…`](https://stellar.expert/explorer/testnet/tx/e24e0dcba2430502579266d6b03f78b33cb20086ec2d5b9306562dc070b4ddc81a) |

---

## Architecture & Security Invariants

```
                         ┌─────────────────────────────────────────┐
  Customer / Desk        │        LattisVault (1 Contract)         │
  sends XLM to           │     CA5GHFMY...Z7MVBN3R (Soroban P30)   │
  WA5GHF...#1001  ──────▶│  deposit_muxed(from, token, W_addr, x)  │
  WA5GHF...#2002  ──────▶│   ├─ verifies dest.address() == self    │
  WA5GHF...#3003  ──────▶│   ├─ extracts u64 muxed_id from W...    │
                         │   └─ routes XLM SAC + updates channel   │
                         │                                         │
  Treasury Payout        │  CustomAccountInterface::__check_auth   │
  or Admin Action ──────▶│   ├─ ML-DSA-65 (3,309B, ctx="lattis:v1")│
                         │   │   └─ env.crypto().ml_dsa_65_verify  │
                         │   │      -> unlocks ALL ops & lockdown  │
                         │   └─ Ed25519 (64B)                      │
                         │       ├─ rejected if quantum_only=true  │
                         │       ├─ rejected on ANY admin call     │
                         │       ├─ rejected on CreateContract     │
                         │       ├─ rejected on non-allowed token  │
                         │       └─ sums ALL auth contexts against │
                         │          per-tx & rolling-window caps   │
                         └─────────────────────────────────────────┘
```

### Enforced Contract Invariants (`contracts/lattis-vault/src/lib.rs`)

- **Fail-Closed Auth Parsing:** Under `AuthSignature::Ed25519`, any `Context::CreateContractHostFn` / `CreateContractWithCtorHostFn`, any contract other than `self` or `allowed_token`, any function other than `payout` or `transfer`, or any malformed argument list fails closed.
- **Anti-Split-Drain Aggregation:** If a single transaction packs multiple `payout` or SAC `transfer` sub-invocations into one `auth_contexts` vector, `__check_auth` sums every amount with `checked_add` and enforces both `ed25519_tx_limit` and `ed25519_window_limit` on the total.
- **Rolling Window Accounting:** `window_start` and `window_spent` reset deterministically once `now >= window_start + window_secs`.
- **Quantum Lockdown Kill-Switch:** `set_quantum_lockdown(true)` (requiring ML-DSA-65) immediately disables all Ed25519 signing until lifted by the ML-DSA-65 guardian.
- **Domain Separation:** Every ML-DSA-65 signature binds to `"lattis:v1"` via FIPS-204 context bytes, preventing cross-protocol signature replay.

---

## Repository Structure

```
lattis/
├── contracts/lattis-vault/
│   ├── Cargo.toml
│   └── src/
│       ├── lib.rs          # LattisVault CustomAccountInterface + CAP-0087 + CAP-0084
│       ├── types.rs        # Storage keys, Policy, Stats, DepositChannel, Errors, Events
│       └── test.rs         # 8 security invariant tests (real ed25519-dalek + fips204)
├── scripts/
│   └── deploy-and-verify-testnet.mjs   # End-to-end Protocol 30 Testnet deploy & proof script
├── deployments/
│   └── testnet.json        # Verified Contract ID, WASM hash, channels, TX proofs
├── web/                    # React 19 + TypeScript + Tailwind v4 + @noble/post-quantum
│   └── src/
│       ├── App.tsx
│       ├── components/WRouterTab.tsx   # CAP-0084 W-address codec + live Friendbot W-deposit
│       ├── components/MlDsaLabTab.tsx  # __check_auth policy engine + browser ML-DSA-65 signer
│       └── lib/
│           ├── stellar.ts              # Direct Protocol 30 RPC reads, events, sim, W-codec
│           ├── stellar.test.ts         # Vitest unit tests
│           └── receiptCard.ts          # 1200x630 Audit Receipt PNG generator
├── docs/
│   ├── screenshots/        # Verified high-DPI screenshots from live Protocol 30 Testnet
│   └── lattis-demo.mp4     # HD narrated product walkthrough
├── AGENTS.md               # Agent & contributor runbook
└── LICENSE                 # MIT
```

---

## Scope & Honest Production Notes

- **Testnet Scope:** This deployment runs on Stellar Protocol 30 Testnet using the native XLM Stellar Asset Contract (`CDLZFC…GCYSC`).
- **Browser Demo Keys:** The `Send Live Testnet W-Deposit` tool generates an ephemeral Testnet keypair in browser memory and funds it via Friendbot so anyone can test real `W...` routing with one click. The ML-DSA-65 guardian private key is never embedded in the frontend or repository.
- **Path to Mainnet:** Before holding mainnet funds, pair the ML-DSA-65 guardian key with an HSM/air-gapped signer, add multi-guardian threshold voting (`m-of-n` ML-DSA-65) for key rotation, and complete an external Soroban smart-contract audit.

## License

MIT — see [`LICENSE`](LICENSE).
