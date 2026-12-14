export interface VerifiedTx {
  step: string
  label: string
  auth: 'ML-DSA-65' | 'Ed25519' | 'CAP-0084'
  detail: string
  hash: string
  ledger: number
}

export const TESTNET_CONFIG = {
  network: 'testnet',
  protocolVersion: 30,
  protocolCodename: 'Bell',
  rpcUrl: 'https://soroban-testnet.stellar.org',
  friendbotUrl: 'https://friendbot.stellar.org',
  networkPassphrase: 'Test SDF Network ; September 2015',
  xlmSacId: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
  vaultContractId: 'CA5GHFMYDIMVOE7TU66RHIDY7AA2QSSD4AKNXPY4BEVT3Y4YZ7MVBN3R',
  deployTxHash: 'df9f9be01c1bcef21b8a317b77913d9239966894fa2d0cc54b02109c23f3fdf0',
  wasmUploadTxHash: '8ae4f13afabda06951a9cc76807cf459ce8ac8077bc48fc768b0d5a14aecd126',
  wasmHash: 'c3feb21e4fbe078a009ce381d668f2292cfe539beff1768f101d92a6c6f57343',
  mldsaContext: 'lattis:v1',
  firstEventLedger: 6240764,
  explorerTxBase: 'https://stellar.expert/explorer/testnet/tx/',
  stellarLabContractBase: 'https://lab.stellar.org/r/testnet/contract/',
  verifiedTransactions: [
    {
      step: 'deploy',
      label: 'Deploy LattisVault (__constructor)',
      auth: 'ML-DSA-65',
      detail: 'Atomic init with Ed25519 + 1,952B FIPS-204 ML-DSA-65 guardian',
      hash: 'df9f9be01c1bcef21b8a317b77913d9239966894fa2d0cc54b02109c23f3fdf0',
      ledger: 6240735,
    },
    {
      step: 'register_channel_1001',
      label: 'Register W-Channel #1001',
      auth: 'ML-DSA-65',
      detail: 'Institutional RWA Settlement #1001 (expected 150 XLM)',
      hash: '7f8e4abd366d687431da2d7712617b22036c424cd14e51e760da1471744fa3a1',
      ledger: 6240765,
    },
    {
      step: 'register_channel_2002',
      label: 'Register W-Channel #2002',
      auth: 'ML-DSA-65',
      detail: 'APAC Stablecoin Payroll Reserve (expected 200 XLM)',
      hash: '548e39b375a355515799cc5ddc94a53628848f47fbd5fa8afa21f7f5f0867da9',
      ledger: 6240766,
    },
    {
      step: 'register_channel_3003',
      label: 'Register W-Channel #3003',
      auth: 'ML-DSA-65',
      detail: 'Partner Exchange Liquidity Desk (expected 100 XLM)',
      hash: '1be436055055209c78ff8ce203ca588a0125b998aa48ffddfc0c1db99d9e99c4',
      ledger: 6240767,
    },
    {
      step: 'deposit_muxed_1001',
      label: 'CAP-0084 W-Deposit #1001 (+150 XLM)',
      auth: 'CAP-0084',
      detail: 'Routed via W... muxed contract address through native XLM SAC',
      hash: 'd9a9acf9b73ffea7258ea49e0f9b35c767f178fe8d6b7f8885b0840b6c7854e5',
      ledger: 6240768,
    },
    {
      step: 'deposit_muxed_2002',
      label: 'CAP-0084 W-Deposit #2002 (+120 XLM)',
      auth: 'CAP-0084',
      detail: 'Routed via W... muxed contract address through native XLM SAC',
      hash: '268b7925de5889efb29e18ae7f6960ff5cfabfb834d8cb29e436d1c2528e60ca',
      ledger: 6240769,
    },
    {
      step: 'deposit_muxed_3003',
      label: 'CAP-0084 W-Deposit #3003 (+80 XLM)',
      auth: 'CAP-0084',
      detail: 'Routed via W... muxed contract address through native XLM SAC',
      hash: 'b9e1ef0dbcad5a7ef6be32d8a34a2b0a0234a5e1efcbaf4836ef0c6e3a36535a',
      ledger: 6240770,
    },
    {
      step: 'payout_8xlm_ed25519',
      label: 'Operational Payout (8 XLM)',
      auth: 'Ed25519',
      detail: 'Fast-path authorized within 10 XLM tx / 25 XLM window cap',
      hash: 'b32c5a7b5019cb0150a6deb3ec3e90448c8769df1f3248bc0de604516b336978',
      ledger: 6240771,
    },
    {
      step: 'payout_50xlm_mldsa65',
      label: 'High-Value Payout (50 XLM)',
      auth: 'ML-DSA-65',
      detail: 'Ed25519 rejected (#5); same 50 XLM payout approved via CAP-0087 ML-DSA-65',
      hash: '9a8efc3c804f965939e976c2bdec0a2cec32d411a6cfdb1a4a682edb1b4eee6b',
      ledger: 6240772,
    },
    {
      step: 'quantum_lockdown_on',
      label: 'Engage Quantum Lockdown (ON)',
      auth: 'ML-DSA-65',
      detail: 'Blocked even 1 XLM Ed25519 payouts on-chain (Error #3)',
      hash: '161c53aa1cae4f29b2eb5ec7af6d1c57c75960d08d23624ca9d7c2647dfcd12a',
      ledger: 6240773,
    },
    {
      step: 'quantum_lockdown_off',
      label: 'Restore Hybrid Mode (OFF)',
      auth: 'ML-DSA-65',
      detail: 'Restored dual-tier custody for live judge testing',
      hash: 'f439a74427caa9a8b7562caf7c84bf0adbb3980b450fc1840f780a04de664c25',
      ledger: 6240774,
    },
  ] as VerifiedTx[],
} as const
