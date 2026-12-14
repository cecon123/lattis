use soroban_sdk::{contracterror, contractevent, contracttype, Address, BytesN, String};

/// FIPS 204 domain separation context for Lattis ML-DSA-65 signatures.
pub const ML_DSA_CONTEXT: &[u8] = b"lattis:v1";

/// Maximum tracked sub-account channel IDs to bound instance/persistent footprint.
pub const MAX_CHANNELS: u32 = 64;

/// Maximum label length for registered muxed deposit channels.
pub const MAX_LABEL_LEN: u32 = 64;

/// Ledger TTL management constants (Protocol 26+/30).
pub const INSTANCE_TTL_THRESHOLD: u32 = 17_280; // ~1 day
pub const INSTANCE_TTL_BUMP: u32 = 518_400; // ~30 days
pub const PERSISTENT_TTL_THRESHOLD: u32 = 17_280;
pub const PERSISTENT_TTL_BUMP: u32 = 518_400;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VaultError {
    NotInitialized = 1,
    UnsupportedContext = 2,
    QuantumLockdownActive = 3,
    RequiresQuantumSignature = 4,
    ExceedsEd25519TxLimit = 5,
    ExceedsRollingWindowLimit = 6,
    InvalidPolicy = 7,
    InvalidAmount = 8,
    InvalidMuxedTarget = 9,
    MissingMuxedId = 10,
    InvalidLabel = 11,
    ChannelLimitReached = 12,
    ArithmeticOverflow = 13,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum AuthSignature {
    /// Operational fast-path Ed25519 signature (64 bytes).
    /// Subject to tx limit, rolling window limit, and Quantum Lockdown.
    Ed25519(BytesN<64>),
    /// Post-quantum NIST FIPS-204 ML-DSA-65 signature (3,309 bytes).
    /// Verified natively on-chain via CAP-0087 (`env.crypto().ml_dsa_65_verify`).
    MlDsa65(BytesN<3309>),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultPolicy {
    /// Max single-transaction outflow authorized by Ed25519 (in stroops).
    pub ed25519_tx_limit: i128,
    /// Max cumulative outflow authorized by Ed25519 per rolling window (in stroops).
    pub ed25519_window_limit: i128,
    /// Rolling spend window duration in seconds.
    pub window_secs: u64,
    /// When true, Ed25519 authorization is completely disabled on-chain;
    /// only FIPS-204 ML-DSA-65 signatures can authorize any action.
    pub quantum_only: bool,
    /// Primary SEP-41 token contract allowed on the Ed25519 operational fast-path.
    pub allowed_token: Address,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RollingWindowState {
    pub window_start: u64,
    pub window_spent: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DepositChannel {
    pub muxed_id: u64,
    pub label: String,
    pub expected_amount: i128,
    pub routed_deposits: i128,
    pub deposit_count: u32,
    pub created_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultStats {
    pub ed25519_auth_count: u64,
    pub mldsa_auth_count: u64,
    pub total_routed_deposits: i128,
    pub total_payouts: i128,
    pub channel_count: u32,
    pub window_start: u64,
    pub window_spent: i128,
}

#[contracttype]
#[derive(Clone, Debug)]
pub enum DataKey {
    Ed25519PubKey,
    MlDsaPubKey,
    Policy,
    Window,
    Ed25519AuthCount,
    MlDsaAuthCount,
    TotalRoutedDeposits,
    TotalPayouts,
    ChannelIds,
    Channel(u64),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct QuantumLockdownToggled {
    pub quantum_only: bool,
    pub timestamp: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyUpdated {
    pub ed25519_tx_limit: i128,
    pub ed25519_window_limit: i128,
    pub window_secs: u64,
    pub quantum_only: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MuxedDepositRouted {
    #[topic]
    pub muxed_id: u64,
    #[topic]
    pub token: Address,
    pub from: Address,
    pub amount: i128,
    pub timestamp: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TreasuryPayout {
    #[topic]
    pub token: Address,
    #[topic]
    pub to: Address,
    pub amount: i128,
    pub reference_id: u64,
    pub timestamp: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ChannelRegistered {
    #[topic]
    pub muxed_id: u64,
    pub label: String,
    pub expected_amount: i128,
}
