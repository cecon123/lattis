#![no_std]

//! LattisVault: Post-Quantum Hybrid Smart Account & W-Address Deposit Router
//! built natively for Stellar Protocol 30 ("Bell").
//!
//! Combines:
//! - CAP-0087: Native FIPS-204 ML-DSA-65 post-quantum signature verification
//!   inside `CustomAccountInterface::__check_auth`.
//! - CAP-0084: Muxed contract addresses (`W...` strkey) via `MuxedAddress` for
//!   zero-memo-error virtual sub-account deposit routing into one vault.
//! - Dual-tier custody policy: fast Ed25519 operational tier bounded by per-tx
//!   and rolling-window caps, paired with ML-DSA-65 sovereign tier and atomic
//!   Quantum Lockdown.

mod types;

#[cfg(test)]
mod test;

pub use types::*;

use soroban_sdk::{
    auth::{Context, ContractContext, CustomAccountInterface},
    contract, contractimpl,
    crypto::Hash,
    token::TokenClient,
    Address, Bytes, BytesN, Env, MuxedAddress, String, Symbol, TryFromVal, Vec,
};

#[contract]
pub struct LattisVault;

#[contractimpl]
impl LattisVault {
    /// Atomically initializes the vault at deploy time (zero front-running window).
    pub fn __constructor(
        env: Env,
        ed25519_pubkey: BytesN<32>,
        mldsa_pubkey: BytesN<1952>,
        policy: VaultPolicy,
    ) -> Result<(), VaultError> {
        validate_policy(&policy)?;

        let store = env.storage().instance();
        store.set(&DataKey::Ed25519PubKey, &ed25519_pubkey);
        store.set(&DataKey::MlDsaPubKey, &mldsa_pubkey);
        store.set(&DataKey::Policy, &policy);
        store.set(
            &DataKey::Window,
            &RollingWindowState {
                window_start: env.ledger().timestamp(),
                window_spent: 0,
            },
        );
        store.set(&DataKey::Ed25519AuthCount, &0u64);
        store.set(&DataKey::MlDsaAuthCount, &0u64);
        store.set(&DataKey::TotalRoutedDeposits, &0i128);
        store.set(&DataKey::TotalPayouts, &0i128);
        store.set(&DataKey::ChannelIds, &Vec::<u64>::new(&env));
        bump_instance(&env);
        Ok(())
    }

    // --- Treasury Operations ---

    /// Routes a SEP-41 token deposit into this vault using a CAP-0084 `W...`
    /// muxed contract address (`MuxedAddress`), verifying the destination
    /// resolves to this vault and recording per-`muxed_id` accounting on-chain.
    ///
    /// Note: Senders can also transfer directly to any `W...` address of this
    /// contract via the token's native `transfer(from, W_addr, amount)` (which
    /// emits `to_muxed_id`); `deposit_muxed` additionally tracks routed totals
    /// in persistent contract storage for instant on-chain reconciliation.
    pub fn deposit_muxed(
        env: Env,
        from: Address,
        token: Address,
        to_muxed: MuxedAddress,
        amount: i128,
    ) -> Result<u64, VaultError> {
        from.require_auth();
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        if to_muxed.address() != env.current_contract_address() {
            return Err(VaultError::InvalidMuxedTarget);
        }
        let muxed_id = to_muxed.id().ok_or(VaultError::MissingMuxedId)?;

        // Pull tokens directly to the CAP-0084 muxed contract address so the
        // SAC token itself ALSO emits the standard `to_muxed_id` transfer event.
        let token_client = TokenClient::new(&env, &token);
        token_client.transfer(&from, &to_muxed, &amount);

        // Update total routed deposits
        let prev_total: i128 = env
            .storage()
            .instance()
            .get(&DataKey::TotalRoutedDeposits)
            .unwrap_or(0);
        let new_total = prev_total
            .checked_add(amount)
            .ok_or(VaultError::ArithmeticOverflow)?;
        env.storage()
            .instance()
            .set(&DataKey::TotalRoutedDeposits, &new_total);

        // Update or auto-create channel ledger entry (using u64 key, never MuxedAddress key)
        let ch_key = DataKey::Channel(muxed_id);
        let now = env.ledger().timestamp();
        let mut channel = env
            .storage()
            .persistent()
            .get::<DataKey, DepositChannel>(&ch_key)
            .unwrap_or_else(|| DepositChannel {
                muxed_id,
                label: String::from_str(&env, "Unlabeled Channel"),
                expected_amount: 0,
                routed_deposits: 0,
                deposit_count: 0,
                created_at: now,
            });
        channel.routed_deposits = channel
            .routed_deposits
            .checked_add(amount)
            .ok_or(VaultError::ArithmeticOverflow)?;
        channel.deposit_count = channel.deposit_count.saturating_add(1);
        env.storage().persistent().set(&ch_key, &channel);
        bump_persistent(&env, &ch_key);

        track_channel_id(&env, muxed_id)?;
        bump_instance(&env);

        MuxedDepositRouted {
            muxed_id,
            token,
            from,
            amount,
            timestamp: now,
        }
        .publish(&env);

        Ok(muxed_id)
    }

    /// Executes an authorized treasury payout from this vault to `to`.
    /// Calls `self.require_auth()`, which triggers `__check_auth`:
    /// - Allowed via Ed25519 ONLY if `token == allowed_token`, `!quantum_only`,
    ///   `amount <= ed25519_tx_limit`, and rolling window has capacity.
    /// - Otherwise strictly requires a valid FIPS-204 ML-DSA-65 signature.
    pub fn payout(
        env: Env,
        token: Address,
        to: Address,
        amount: i128,
        reference_id: u64,
    ) -> Result<(), VaultError> {
        env.current_contract_address().require_auth();
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }

        let token_client = TokenClient::new(&env, &token);
        token_client.transfer(&env.current_contract_address(), &to, &amount);

        let prev: i128 = env
            .storage()
            .instance()
            .get(&DataKey::TotalPayouts)
            .unwrap_or(0);
        let next = prev
            .checked_add(amount)
            .ok_or(VaultError::ArithmeticOverflow)?;
        env.storage().instance().set(&DataKey::TotalPayouts, &next);
        bump_instance(&env);

        TreasuryPayout {
            token,
            to,
            amount,
            reference_id,
            timestamp: env.ledger().timestamp(),
        }
        .publish(&env);

        Ok(())
    }

    // --- Quantum-Guarded Sovereign Administration (ML-DSA-65 ONLY) ---

    /// Registers or updates metadata for a 64-bit `W...` muxed deposit channel
    /// (e.g. customer invoice or treasury sub-account). Requires ML-DSA-65.
    pub fn register_channel(
        env: Env,
        muxed_id: u64,
        label: String,
        expected_amount: i128,
    ) -> Result<(), VaultError> {
        env.current_contract_address().require_auth();
        if label.is_empty() || label.len() > MAX_LABEL_LEN {
            return Err(VaultError::InvalidLabel);
        }
        if expected_amount < 0 {
            return Err(VaultError::InvalidAmount);
        }

        let ch_key = DataKey::Channel(muxed_id);
        let now = env.ledger().timestamp();
        let existing = env
            .storage()
            .persistent()
            .get::<DataKey, DepositChannel>(&ch_key);
        let channel = match existing {
            Some(mut ch) => {
                ch.label = label.clone();
                ch.expected_amount = expected_amount;
                ch
            }
            None => DepositChannel {
                muxed_id,
                label: label.clone(),
                expected_amount,
                routed_deposits: 0,
                deposit_count: 0,
                created_at: now,
            },
        };
        env.storage().persistent().set(&ch_key, &channel);
        bump_persistent(&env, &ch_key);
        track_channel_id(&env, muxed_id)?;
        bump_instance(&env);

        ChannelRegistered {
            muxed_id,
            label,
            expected_amount,
        }
        .publish(&env);

        Ok(())
    }

    /// Updates operational Ed25519 spend limits and policy. Requires ML-DSA-65.
    pub fn set_policy(env: Env, policy: VaultPolicy) -> Result<(), VaultError> {
        env.current_contract_address().require_auth();
        validate_policy(&policy)?;
        env.storage().instance().set(&DataKey::Policy, &policy);
        bump_instance(&env);

        PolicyUpdated {
            ed25519_tx_limit: policy.ed25519_tx_limit,
            ed25519_window_limit: policy.ed25519_window_limit,
            window_secs: policy.window_secs,
            quantum_only: policy.quantum_only,
        }
        .publish(&env);
        Ok(())
    }

    /// Emergency Quantum Lockdown toggle. When `enabled == true`, ALL Ed25519
    /// authorization is immediately blocked on-chain; only ML-DSA-65 remains active.
    /// Requires ML-DSA-65.
    pub fn set_quantum_lockdown(env: Env, enabled: bool) -> Result<(), VaultError> {
        env.current_contract_address().require_auth();
        let mut policy = load_policy(&env)?;
        policy.quantum_only = enabled;
        env.storage().instance().set(&DataKey::Policy, &policy);
        bump_instance(&env);

        QuantumLockdownToggled {
            quantum_only: enabled,
            timestamp: env.ledger().timestamp(),
        }
        .publish(&env);
        Ok(())
    }

    /// Rotates the operational Ed25519 hot key. Requires ML-DSA-65.
    pub fn rotate_ed25519(env: Env, new_pubkey: BytesN<32>) -> Result<(), VaultError> {
        env.current_contract_address().require_auth();
        env.storage()
            .instance()
            .set(&DataKey::Ed25519PubKey, &new_pubkey);
        bump_instance(&env);
        Ok(())
    }

    /// Rotates the sovereign FIPS-204 ML-DSA-65 guardian key. Requires current ML-DSA-65.
    pub fn rotate_mldsa(env: Env, new_pubkey: BytesN<1952>) -> Result<(), VaultError> {
        env.current_contract_address().require_auth();
        env.storage()
            .instance()
            .set(&DataKey::MlDsaPubKey, &new_pubkey);
        bump_instance(&env);
        Ok(())
    }

    // --- Read-Only Inspection & Live Verification Helpers ---

    /// Verifies an arbitrary message against this vault's stored ML-DSA-65 key
    /// using Protocol 30's native CAP-0087 host function (`lattis:v1` context).
    /// Panics on invalid signature; returns `true` when valid.
    pub fn verify_mldsa(
        env: Env,
        message: Bytes,
        signature: BytesN<3309>,
    ) -> Result<bool, VaultError> {
        let pk: BytesN<1952> = env
            .storage()
            .instance()
            .get(&DataKey::MlDsaPubKey)
            .ok_or(VaultError::NotInitialized)?;
        let ctx = Bytes::from_slice(&env, ML_DSA_CONTEXT);
        env.crypto().ml_dsa_65_verify(&pk, &message, &signature, &ctx);
        Ok(true)
    }

    pub fn get_policy(env: Env) -> Result<VaultPolicy, VaultError> {
        load_policy(&env)
    }

    pub fn get_ed25519_pubkey(env: Env) -> Result<BytesN<32>, VaultError> {
        env.storage()
            .instance()
            .get(&DataKey::Ed25519PubKey)
            .ok_or(VaultError::NotInitialized)
    }

    pub fn get_mldsa_pubkey(env: Env) -> Result<BytesN<1952>, VaultError> {
        env.storage()
            .instance()
            .get(&DataKey::MlDsaPubKey)
            .ok_or(VaultError::NotInitialized)
    }

    pub fn get_stats(env: Env) -> Result<VaultStats, VaultError> {
        let store = env.storage().instance();
        let window: RollingWindowState = store
            .get(&DataKey::Window)
            .ok_or(VaultError::NotInitialized)?;
        let ids: Vec<u64> = store
            .get(&DataKey::ChannelIds)
            .unwrap_or_else(|| Vec::new(&env));
        Ok(VaultStats {
            ed25519_auth_count: store.get(&DataKey::Ed25519AuthCount).unwrap_or(0),
            mldsa_auth_count: store.get(&DataKey::MlDsaAuthCount).unwrap_or(0),
            total_routed_deposits: store.get(&DataKey::TotalRoutedDeposits).unwrap_or(0),
            total_payouts: store.get(&DataKey::TotalPayouts).unwrap_or(0),
            channel_count: ids.len(),
            window_start: window.window_start,
            window_spent: window.window_spent,
        })
    }

    pub fn get_channel(env: Env, muxed_id: u64) -> Option<DepositChannel> {
        env.storage().persistent().get(&DataKey::Channel(muxed_id))
    }

    pub fn get_channels(env: Env) -> Vec<DepositChannel> {
        let ids: Vec<u64> = env
            .storage()
            .instance()
            .get(&DataKey::ChannelIds)
            .unwrap_or_else(|| Vec::new(&env));
        let mut out = Vec::new(&env);
        for id in ids.iter() {
            if let Some(ch) = env
                .storage()
                .persistent()
                .get::<DataKey, DepositChannel>(&DataKey::Channel(id))
            {
                out.push_back(ch);
            }
        }
        out
    }
}

#[contractimpl]
impl CustomAccountInterface for LattisVault {
    type Signature = AuthSignature;
    type Error = VaultError;

    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signature: AuthSignature,
        auth_contexts: Vec<Context>,
    ) -> Result<(), VaultError> {
        // Never allow deploying arbitrary contracts from the treasury vault.
        for ctx in auth_contexts.iter() {
            match ctx {
                Context::Contract(_) => {}
                Context::CreateContractHostFn(_) | Context::CreateContractWithCtorHostFn(_) => {
                    return Err(VaultError::UnsupportedContext);
                }
            }
        }

        let payload_bytes: Bytes = signature_payload.into();

        match signature {
            AuthSignature::MlDsa65(sig) => {
                let pk: BytesN<1952> = env
                    .storage()
                    .instance()
                    .get(&DataKey::MlDsaPubKey)
                    .ok_or(VaultError::NotInitialized)?;
                let domain_ctx = Bytes::from_slice(&env, ML_DSA_CONTEXT);
                // Native Protocol 30 CAP-0087 host verification (panics if invalid)
                env.crypto()
                    .ml_dsa_65_verify(&pk, &payload_bytes, &sig, &domain_ctx);

                let count: u64 = env
                    .storage()
                    .instance()
                    .get(&DataKey::MlDsaAuthCount)
                    .unwrap_or(0);
                env.storage()
                    .instance()
                    .set(&DataKey::MlDsaAuthCount, &(count.saturating_add(1)));
                bump_instance(&env);
                Ok(())
            }
            AuthSignature::Ed25519(sig) => {
                let policy = load_policy(&env)?;
                if policy.quantum_only {
                    return Err(VaultError::QuantumLockdownActive);
                }

                let pk: BytesN<32> = env
                    .storage()
                    .instance()
                    .get(&DataKey::Ed25519PubKey)
                    .ok_or(VaultError::NotInitialized)?;
                env.crypto().ed25519_verify(&pk, &payload_bytes, &sig);

                // Fail-closed policy evaluation across EVERY authorized call in this tx.
                let self_addr = env.current_contract_address();
                let transfer_sym = Symbol::new(&env, "transfer");
                let payout_sym = Symbol::new(&env, "payout");

                let mut total_spend: i128 = 0;
                for ctx in auth_contexts.iter() {
                    let Context::Contract(c) = ctx else {
                        return Err(VaultError::UnsupportedContext);
                    };
                    let spend_amount = extract_ed25519_allowed_spend(
                        &env,
                        &c,
                        &self_addr,
                        &policy.allowed_token,
                        &transfer_sym,
                        &payout_sym,
                    )?;
                    total_spend = total_spend
                        .checked_add(spend_amount)
                        .ok_or(VaultError::ArithmeticOverflow)?;
                }

                if total_spend > policy.ed25519_tx_limit {
                    return Err(VaultError::ExceedsEd25519TxLimit);
                }

                // Rolling spend window enforcement
                let now = env.ledger().timestamp();
                let mut window: RollingWindowState = env
                    .storage()
                    .instance()
                    .get(&DataKey::Window)
                    .ok_or(VaultError::NotInitialized)?;
                if now.saturating_sub(window.window_start) >= policy.window_secs {
                    window.window_start = now;
                    window.window_spent = 0;
                }
                let next_spent = window
                    .window_spent
                    .checked_add(total_spend)
                    .ok_or(VaultError::ArithmeticOverflow)?;
                if next_spent > policy.ed25519_window_limit {
                    return Err(VaultError::ExceedsRollingWindowLimit);
                }
                window.window_spent = next_spent;
                env.storage().instance().set(&DataKey::Window, &window);

                let count: u64 = env
                    .storage()
                    .instance()
                    .get(&DataKey::Ed25519AuthCount)
                    .unwrap_or(0);
                env.storage()
                    .instance()
                    .set(&DataKey::Ed25519AuthCount, &(count.saturating_add(1)));
                bump_instance(&env);
                Ok(())
            }
        }
    }
}

/// Validates that a single ContractContext is eligible for the Ed25519 fast-path
/// and returns its exact spend amount in stroops. Everything else fails closed
/// with `RequiresQuantumSignature`.
fn extract_ed25519_allowed_spend(
    env: &Env,
    c: &ContractContext,
    self_addr: &Address,
    allowed_token: &Address,
    transfer_sym: &Symbol,
    payout_sym: &Symbol,
) -> Result<i128, VaultError> {
    // 1. Direct SEP-41 transfer(from, to, amount) on allowed_token
    if c.contract == *allowed_token && c.fn_name == *transfer_sym {
        let amount_val = c.args.get(2).ok_or(VaultError::RequiresQuantumSignature)?;
        let amount =
            i128::try_from_val(env, &amount_val).map_err(|_| VaultError::RequiresQuantumSignature)?;
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        return Ok(amount);
    }

    // 2. Typed LattisVault::payout(token, to, amount, reference_id) on allowed_token
    if c.contract == *self_addr && c.fn_name == *payout_sym {
        let token_val = c.args.get(0).ok_or(VaultError::RequiresQuantumSignature)?;
        let token = Address::try_from_val(env, &token_val)
            .map_err(|_| VaultError::RequiresQuantumSignature)?;
        if token != *allowed_token {
            return Err(VaultError::RequiresQuantumSignature);
        }
        let amount_val = c.args.get(2).ok_or(VaultError::RequiresQuantumSignature)?;
        let amount =
            i128::try_from_val(env, &amount_val).map_err(|_| VaultError::RequiresQuantumSignature)?;
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        return Ok(amount);
    }

    // Admin actions (set_policy, set_quantum_lockdown, rotate_*, register_channel)
    // and any other token/contract MUST be authorized by ML-DSA-65.
    Err(VaultError::RequiresQuantumSignature)
}

fn validate_policy(p: &VaultPolicy) -> Result<(), VaultError> {
    if p.ed25519_tx_limit < 0
        || p.ed25519_window_limit < 0
        || p.ed25519_tx_limit > p.ed25519_window_limit
        || p.window_secs == 0
    {
        return Err(VaultError::InvalidPolicy);
    }
    Ok(())
}

fn load_policy(env: &Env) -> Result<VaultPolicy, VaultError> {
    env.storage()
        .instance()
        .get(&DataKey::Policy)
        .ok_or(VaultError::NotInitialized)
}

fn track_channel_id(env: &Env, muxed_id: u64) -> Result<(), VaultError> {
    let mut ids: Vec<u64> = env
        .storage()
        .instance()
        .get(&DataKey::ChannelIds)
        .unwrap_or_else(|| Vec::new(env));
    for existing in ids.iter() {
        if existing == muxed_id {
            return Ok(());
        }
    }
    if ids.len() >= MAX_CHANNELS {
        return Err(VaultError::ChannelLimitReached);
    }
    ids.push_back(muxed_id);
    env.storage().instance().set(&DataKey::ChannelIds, &ids);
    Ok(())
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_BUMP);
}

fn bump_persistent(env: &Env, key: &DataKey) {
    env.storage()
        .persistent()
        .extend_ttl(key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_BUMP);
}
