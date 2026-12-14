#![cfg(test)]
extern crate std;

use crate::{
    AuthSignature, LattisVault, LattisVaultClient, VaultError, VaultPolicy, ML_DSA_CONTEXT,
};
use ed25519_dalek::{Signer as EdSigner, SigningKey};
use fips204::ml_dsa_65;
use fips204::traits::{SerDes, Signer as PqSigner};
use soroban_sdk::{
    auth::{Context, ContractContext, ContractExecutable, CreateContractHostFnContext},
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Bytes, BytesN, Env, IntoVal, MuxedAddress, String, Symbol,
};
use stellar_strkey::{Contract as StrkeyContract, MuxedContract as StrkeyMuxedContract, Strkey};

const XLM: i128 = 10_000_000; // 1 XLM = 1e7 stroops

struct TestFixture {
    env: Env,
    vault_id: Address,
    token_id: Address,
    token_admin: Address,
    ed_sk: SigningKey,
    pq_sk: ml_dsa_65::PrivateKey,
}

fn setup() -> TestFixture {
    let env = Env::default();
    env.ledger().with_mut(|l| {
        l.timestamp = 1_797_200_000;
        l.sequence_number = 6_240_600;
    });

    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin.clone());
    let token_id = sac.address();

    let ed_sk = SigningKey::from_bytes(&[7u8; 32]);
    let ed_pk = BytesN::from_array(&env, &ed_sk.verifying_key().to_bytes());

    let (pq_pk_raw, pq_sk) = ml_dsa_65::try_keygen().expect("ml-dsa-65 keygen");
    let pq_pk = BytesN::from_array(&env, &pq_pk_raw.into_bytes());

    let policy = VaultPolicy {
        ed25519_tx_limit: 10 * XLM,
        ed25519_window_limit: 25 * XLM,
        window_secs: 3600,
        quantum_only: false,
        allowed_token: token_id.clone(),
    };

    let vault_id = env.register(LattisVault, (ed_pk, pq_pk, policy));
    TestFixture {
        env,
        vault_id,
        token_id,
        token_admin,
        ed_sk,
        pq_sk,
    }
}

fn sign_ed(fx: &TestFixture, payload: &BytesN<32>) -> AuthSignature {
    let sig = fx.ed_sk.sign(&payload.to_array()).to_bytes();
    AuthSignature::Ed25519(BytesN::from_array(&fx.env, &sig))
}

fn sign_mldsa(fx: &TestFixture, payload: &BytesN<32>, ctx: &[u8]) -> AuthSignature {
    let sig = fx
        .pq_sk
        .try_sign(&payload.to_array(), ctx)
        .expect("ml-dsa-65 sign");
    AuthSignature::MlDsa65(BytesN::from_array(&fx.env, &sig))
}

fn make_w_muxed_address(env: &Env, contract_addr: &Address, muxed_id: u64) -> MuxedAddress {
    let c_str = contract_addr.to_string();
    let len = c_str.len() as usize;
    let mut buf = [0u8; 128];
    c_str.copy_into_slice(&mut buf[..len]);
    let s = core::str::from_utf8(&buf[..len]).expect("utf8 contract strkey");
    let Strkey::Contract(StrkeyContract(raw_id)) = Strkey::from_string(s).expect("valid C strkey")
    else {
        panic!("expected C... contract strkey");
    };
    let w_str = Strkey::MuxedContract(StrkeyMuxedContract {
        contract_id: raw_id,
        id: muxed_id,
    })
    .to_string();
    assert!(w_str.starts_with('W'), "CAP-0084 muxed contract must start with W");
    MuxedAddress::from_str(env, &w_str)
}

#[test]
fn test_ed25519_fast_path_limits_and_rolling_window_reset() {
    let fx = setup();
    let recipient = Address::generate(&fx.env);
    let payload = BytesN::from_array(&fx.env, &[11u8; 32]);
    let ed_sig = sign_ed(&fx, &payload);

    let ctx_10 = vec![
        &fx.env,
        Context::Contract(ContractContext {
            contract: fx.token_id.clone(),
            fn_name: Symbol::new(&fx.env, "transfer"),
            args: vec![
                &fx.env,
                fx.vault_id.clone().into_val(&fx.env),
                recipient.clone().into_val(&fx.env),
                (10 * XLM).into_val(&fx.env),
            ],
        }),
    ];

    // Two 10 XLM transfers succeed (total 20 / 25 XLM window)
    assert_eq!(
        fx.env.try_invoke_contract_check_auth::<VaultError>(
            &fx.vault_id,
            &payload,
            ed_sig.clone().into_val(&fx.env),
            &ctx_10,
        ),
        Ok(())
    );
    assert_eq!(
        fx.env.try_invoke_contract_check_auth::<VaultError>(
            &fx.vault_id,
            &payload,
            ed_sig.clone().into_val(&fx.env),
            &ctx_10,
        ),
        Ok(())
    );

    // Third 10 XLM transfer breaches 25 XLM rolling window
    let err = fx.env.try_invoke_contract_check_auth::<VaultError>(
        &fx.vault_id,
        &payload,
        ed_sig.clone().into_val(&fx.env),
        &ctx_10,
    );
    assert_eq!(err, Err(Ok(VaultError::ExceedsRollingWindowLimit)));

    // Single 11 XLM transfer breaches 10 XLM per-tx limit
    let ctx_11 = vec![
        &fx.env,
        Context::Contract(ContractContext {
            contract: fx.token_id.clone(),
            fn_name: Symbol::new(&fx.env, "transfer"),
            args: vec![
                &fx.env,
                fx.vault_id.clone().into_val(&fx.env),
                recipient.clone().into_val(&fx.env),
                (11 * XLM).into_val(&fx.env),
            ],
        }),
    ];
    let err_tx = fx.env.try_invoke_contract_check_auth::<VaultError>(
        &fx.vault_id,
        &payload,
        ed_sig.clone().into_val(&fx.env),
        &ctx_11,
    );
    assert_eq!(err_tx, Err(Ok(VaultError::ExceedsEd25519TxLimit)));

    // Advance ledger past 3600s window -> rolling budget resets
    fx.env.ledger().with_mut(|l| l.timestamp += 3601);
    assert_eq!(
        fx.env.try_invoke_contract_check_auth::<VaultError>(
            &fx.vault_id,
            &payload,
            ed_sig.into_val(&fx.env),
            &ctx_10,
        ),
        Ok(())
    );

    let client = LattisVaultClient::new(&fx.env, &fx.vault_id);
    let stats = client.get_stats();
    assert_eq!(stats.ed25519_auth_count, 3);
    assert_eq!(stats.window_spent, 10 * XLM);
}

#[test]
fn test_ed25519_split_drain_in_single_tx_blocked() {
    let fx = setup();
    let recipient = Address::generate(&fx.env);
    let payload = BytesN::from_array(&fx.env, &[22u8; 32]);
    let ed_sig = sign_ed(&fx, &payload);

    // Three 5 XLM transfers in ONE transaction = 15 XLM > 10 XLM tx cap
    let one_5 = Context::Contract(ContractContext {
        contract: fx.token_id.clone(),
        fn_name: Symbol::new(&fx.env, "transfer"),
        args: vec![
            &fx.env,
            fx.vault_id.clone().into_val(&fx.env),
            recipient.into_val(&fx.env),
            (5 * XLM).into_val(&fx.env),
        ],
    });
    let bundled = vec![&fx.env, one_5.clone(), one_5.clone(), one_5];

    let res = fx.env.try_invoke_contract_check_auth::<VaultError>(
        &fx.vault_id,
        &payload,
        ed_sig.into_val(&fx.env),
        &bundled,
    );
    assert_eq!(res, Err(Ok(VaultError::ExceedsEd25519TxLimit)));
}

#[test]
fn test_ed25519_cannot_authorize_admin_or_other_tokens() {
    let fx = setup();
    let payload = BytesN::from_array(&fx.env, &[33u8; 32]);
    let ed_sig = sign_ed(&fx, &payload);

    // Admin action must fail closed -> RequiresQuantumSignature
    let admin_ctx = vec![
        &fx.env,
        Context::Contract(ContractContext {
            contract: fx.vault_id.clone(),
            fn_name: Symbol::new(&fx.env, "set_quantum_lockdown"),
            args: vec![&fx.env, true.into_val(&fx.env)],
        }),
    ];
    assert_eq!(
        fx.env.try_invoke_contract_check_auth::<VaultError>(
            &fx.vault_id,
            &payload,
            ed_sig.clone().into_val(&fx.env),
            &admin_ctx,
        ),
        Err(Ok(VaultError::RequiresQuantumSignature))
    );

    // Unapproved token transfer must also require ML-DSA-65
    let other_token = Address::generate(&fx.env);
    let other_ctx = vec![
        &fx.env,
        Context::Contract(ContractContext {
            contract: other_token,
            fn_name: Symbol::new(&fx.env, "transfer"),
            args: vec![
                &fx.env,
                fx.vault_id.clone().into_val(&fx.env),
                Address::generate(&fx.env).into_val(&fx.env),
                XLM.into_val(&fx.env),
            ],
        }),
    ];
    assert_eq!(
        fx.env.try_invoke_contract_check_auth::<VaultError>(
            &fx.vault_id,
            &payload,
            ed_sig.into_val(&fx.env),
            &other_ctx,
        ),
        Err(Ok(VaultError::RequiresQuantumSignature))
    );
}

#[test]
fn test_mldsa65_authorizes_high_value_and_admin_via_cap0087() {
    let fx = setup();
    let recipient = Address::generate(&fx.env);
    let payload = BytesN::from_array(&fx.env, &[44u8; 32]);
    let pq_sig = sign_mldsa(&fx, &payload, ML_DSA_CONTEXT);

    // 500 XLM high-value transfer (50x over Ed25519 tx limit)
    let high_val_ctx = vec![
        &fx.env,
        Context::Contract(ContractContext {
            contract: fx.vault_id.clone(),
            fn_name: Symbol::new(&fx.env, "payout"),
            args: vec![
                &fx.env,
                fx.token_id.clone().into_val(&fx.env),
                recipient.into_val(&fx.env),
                (500 * XLM).into_val(&fx.env),
                9001u64.into_val(&fx.env),
            ],
        }),
    ];
    assert_eq!(
        fx.env.try_invoke_contract_check_auth::<VaultError>(
            &fx.vault_id,
            &payload,
            pq_sig.clone().into_val(&fx.env),
            &high_val_ctx,
        ),
        Ok(())
    );

    // Admin policy change also succeeds with ML-DSA-65
    let admin_ctx = vec![
        &fx.env,
        Context::Contract(ContractContext {
            contract: fx.vault_id.clone(),
            fn_name: Symbol::new(&fx.env, "set_quantum_lockdown"),
            args: vec![&fx.env, true.into_val(&fx.env)],
        }),
    ];
    assert_eq!(
        fx.env.try_invoke_contract_check_auth::<VaultError>(
            &fx.vault_id,
            &payload,
            pq_sig.into_val(&fx.env),
            &admin_ctx,
        ),
        Ok(())
    );

    let client = LattisVaultClient::new(&fx.env, &fx.vault_id);
    assert_eq!(client.get_stats().mldsa_auth_count, 2);
}

#[test]
fn test_mldsa65_tampered_sig_and_wrong_context_rejected() {
    let fx = setup();
    let payload = BytesN::from_array(&fx.env, &[55u8; 32]);
    let ctx = vec![
        &fx.env,
        Context::Contract(ContractContext {
            contract: fx.vault_id.clone(),
            fn_name: Symbol::new(&fx.env, "set_quantum_lockdown"),
            args: vec![&fx.env, true.into_val(&fx.env)],
        }),
    ];

    // 1. Valid signature with WRONG FIPS-204 domain separation context (empty instead of "lattis:v1")
    let wrong_ctx_sig = sign_mldsa(&fx, &payload, b"");
    let res_ctx = fx.env.try_invoke_contract_check_auth::<VaultError>(
        &fx.vault_id,
        &payload,
        wrong_ctx_sig.into_val(&fx.env),
        &ctx,
    );
    assert!(res_ctx.is_err(), "wrong FIPS-204 context must fail CAP-0087 verification");

    // 2. Flip 1 bit in valid ML-DSA-65 signature
    let mut raw_sig = fx
        .pq_sk
        .try_sign(&payload.to_array(), ML_DSA_CONTEXT)
        .expect("sign");
    raw_sig[100] ^= 0x01;
    let tampered = AuthSignature::MlDsa65(BytesN::from_array(&fx.env, &raw_sig));
    let res_tampered = fx.env.try_invoke_contract_check_auth::<VaultError>(
        &fx.vault_id,
        &payload,
        tampered.into_val(&fx.env),
        &ctx,
    );
    assert!(res_tampered.is_err(), "tampered ML-DSA-65 sig must fail verification");
}

#[test]
fn test_quantum_lockdown_disables_ed25519_while_mldsa65_works() {
    let fx = setup();
    fx.env.mock_all_auths();
    let client = LattisVaultClient::new(&fx.env, &fx.vault_id);
    client.set_quantum_lockdown(&true);
    assert!(client.get_policy().quantum_only);

    let payload = BytesN::from_array(&fx.env, &[66u8; 32]);
    let small_ctx = vec![
        &fx.env,
        Context::Contract(ContractContext {
            contract: fx.token_id.clone(),
            fn_name: Symbol::new(&fx.env, "transfer"),
            args: vec![
                &fx.env,
                fx.vault_id.clone().into_val(&fx.env),
                Address::generate(&fx.env).into_val(&fx.env),
                XLM.into_val(&fx.env),
            ],
        }),
    ];

    // Even a 1 XLM Ed25519 spend is now blocked on-chain
    let ed_sig = sign_ed(&fx, &payload);
    assert_eq!(
        fx.env.try_invoke_contract_check_auth::<VaultError>(
            &fx.vault_id,
            &payload,
            ed_sig.into_val(&fx.env),
            &small_ctx,
        ),
        Err(Ok(VaultError::QuantumLockdownActive))
    );

    // ML-DSA-65 still authorizes cleanly under lockdown
    let pq_sig = sign_mldsa(&fx, &payload, ML_DSA_CONTEXT);
    assert_eq!(
        fx.env.try_invoke_contract_check_auth::<VaultError>(
            &fx.vault_id,
            &payload,
            pq_sig.into_val(&fx.env),
            &small_ctx,
        ),
        Ok(())
    );
}

#[test]
fn test_cap0084_muxed_w_address_deposit_routing_and_reconciliation() {
    let fx = setup();
    fx.env.mock_all_auths();

    let depositor = Address::generate(&fx.env);
    let sac_admin = StellarAssetClient::new(&fx.env, &fx.token_id);
    let token = TokenClient::new(&fx.env, &fx.token_id);
    sac_admin.mint(&depositor, &(500 * XLM));

    let client = LattisVaultClient::new(&fx.env, &fx.vault_id);
    client.register_channel(
        &1001u64,
        &String::from_str(&fx.env, "Acme RWA Treasury Invoice #1001"),
        &(100 * XLM),
    );
    client.register_channel(
        &2002u64,
        &String::from_str(&fx.env, "APAC Payroll Reserve"),
        &(250 * XLM),
    );

    // Construct real CAP-0084 W... muxed contract addresses
    let w_1001 = make_w_muxed_address(&fx.env, &fx.vault_id, 1001);
    let w_2002 = make_w_muxed_address(&fx.env, &fx.vault_id, 2002);

    assert_eq!(client.deposit_muxed(&depositor, &fx.token_id, &w_1001, &(100 * XLM)), 1001);
    assert_eq!(client.deposit_muxed(&depositor, &fx.token_id, &w_2002, &(150 * XLM)), 2002);

    // Verify vault SAC balance and per-channel accounting match 100%
    assert_eq!(token.balance(&fx.vault_id), 250 * XLM);
    let ch1 = client.get_channel(&1001).expect("ch 1001");
    let ch2 = client.get_channel(&2002).expect("ch 2002");
    assert_eq!(ch1.routed_deposits, 100 * XLM);
    assert_eq!(ch1.deposit_count, 1);
    assert_eq!(ch2.routed_deposits, 150 * XLM);
    assert_eq!(client.get_stats().total_routed_deposits, 250 * XLM);
    assert_eq!(client.get_channels().len(), 2);

    // Unmuxed plain C... address must be rejected with MissingMuxedId
    let plain_mux = MuxedAddress::from(fx.vault_id.clone());
    assert_eq!(
        client.try_deposit_muxed(&depositor, &fx.token_id, &plain_mux, &(10 * XLM)),
        Err(Ok(VaultError::MissingMuxedId))
    );

    // W... pointing to a different contract must be rejected with InvalidMuxedTarget
    let other_contract = fx.env.register(LattisVault, (
        BytesN::from_array(&fx.env, &[1u8; 32]),
        client.get_mldsa_pubkey(),
        client.get_policy(),
    ));
    let wrong_w = make_w_muxed_address(&fx.env, &other_contract, 1001);
    assert_eq!(
        client.try_deposit_muxed(&depositor, &fx.token_id, &wrong_w, &(10 * XLM)),
        Err(Ok(VaultError::InvalidMuxedTarget))
    );
}

#[test]
fn test_verify_mldsa_helper_and_create_contract_rejected() {
    let fx = setup();
    let client = LattisVaultClient::new(&fx.env, &fx.vault_id);

    let msg_bytes = b"Lattis Protocol 30 Quantum Check";
    let sig_raw = fx
        .pq_sk
        .try_sign(msg_bytes, ML_DSA_CONTEXT)
        .expect("sign");
    let ok = client.verify_mldsa(
        &Bytes::from_slice(&fx.env, msg_bytes),
        &BytesN::from_array(&fx.env, &sig_raw),
    );
    assert!(ok);

    // Even ML-DSA-65 cannot authorize arbitrary CreateContractHostFn from the vault
    let payload = BytesN::from_array(&fx.env, &[88u8; 32]);
    let pq_sig = sign_mldsa(&fx, &payload, ML_DSA_CONTEXT);
    let deploy_ctx = vec![
        &fx.env,
        Context::CreateContractHostFn(CreateContractHostFnContext {
            executable: ContractExecutable::Wasm(BytesN::from_array(&fx.env, &[0u8; 32])),
            salt: BytesN::from_array(&fx.env, &[1u8; 32]),
        }),
    ];
    assert_eq!(
        fx.env.try_invoke_contract_check_auth::<VaultError>(
            &fx.vault_id,
            &payload,
            pq_sig.into_val(&fx.env),
            &deploy_ctx,
        ),
        Err(Ok(VaultError::UnsupportedContext))
    );
}
