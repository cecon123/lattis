# AGENTS.md — Lattis Build & Verification Guide

This file documents exact commands, Protocol 30 constraints, and safety rules for humans and coding agents working in this repository.

## Project Summary

Lattis is a Stellar Protocol 30 ("Bell") Soroban smart-account treasury vault (`contracts/lattis-vault`) with:
- **CAP-0087** native post-quantum `ML-DSA-65` authorization (`env.crypto().ml_dsa_65_verify`) inside `CustomAccountInterface::__check_auth`.
- **CAP-0084** `W...` muxed contract address deposit routing (`deposit_muxed`) into a single vault.
- A React + Vite web workbench (`web/`) querying Stellar Protocol 30 Testnet directly with zero backend and zero secrets.

## Essential Commands

```bash
# 1. Run Rust smart contract unit tests (real ed25519-dalek + real fips204 ML-DSA-65)
cargo test

# 2. Build optimized Soroban WASM (requires rustup target wasm32v1-none & stellar-cli 30.x)
stellar contract build --optimize

# 3. Run web unit tests (Vitest)
cd web && npm test

# 4. Type-check & build web production bundle
cd web && npm run build

# 5. Start web dev server
cd web && npm run dev

# 6. Reproduce full live Protocol 30 Testnet deployment & E2E verification
NODE_OPTIONS=--dns-result-order=ipv4first node scripts/deploy-and-verify-testnet.mjs
```

## Stellar Protocol 30 Implementation Notes

- **CAP-0087 (`soroban-sdk 30.0.0`):** `env.crypto().ml_dsa_65_verify(&pk, &msg, &sig, &ctx)` requires 4 arguments (FIPS-204 domain context `<= 255 bytes`). Lattis pins `ctx = b"lattis:v1"`.
- **CAP-0084 (`W...` Muxed Contract Addresses):** Encoded as a 40-byte payload (`32B contract_id + 8B big-endian u64 muxed_id`) via `StrKey.encodeMuxedContract`. Do not store `MuxedAddress` directly as a Soroban storage key; extract `dest.id()` (`u64`) and use `DataKey::Channel(u64)`.
- **`@stellar/stellar-sdk 17.5.0` Auth Entries:** Protocol 30 returns `sorobanCredentialsAddressV2` in addition to `sorobanCredentialsAddress`. Always inspect `cred.address ?? cred.addressV2` when signing custom-account `SorobanAuthorizationEntry` items.
- **Node.js Networking:** If `soroban-testnet.stellar.org` stalls over IPv6 in Node CLI scripts, prefix with `NODE_OPTIONS=--dns-result-order=ipv4first`.

## Security Rules

- Never commit `.local-keys.json` or any secret keys (`S...`, Ed25519 seeds, or ML-DSA-65 secret keys). `.local-keys.json` is gitignored.
- Do not relax fail-closed checks in `contracts/lattis-vault/src/lib.rs` (`__check_auth`) without adding a corresponding negative test in `contracts/lattis-vault/src/test.rs`.
- Always run both `cargo test` and `cd web && npm test && npm run build` before committing changes.
