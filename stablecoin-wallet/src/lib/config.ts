export type ChainId = 'bitcoin' | 'ethereum' | 'bsc' | 'hyperevm' | 'solana';
export type NetworkMode = 'testnet' | 'mainnet';
export type TokenSymbol = 'USDT' | 'USDC' | 'PUMP' | 'LIT';
/** 'native' for the network's own coin, USDT/USDC, or f:<address> for a found coin. */
export type AssetId = 'native' | TokenSymbol | `f:${string}`;

/** A coin Pearl Wallet found in the wallet by itself (see found.ts), not one it ships with. */
export interface FoundMeta {
  /** CoinGecko coin id, for prices. */
  coingeckoId: string;
  name: string;
}

export interface TokenConfig {
  /** USDT/USDC for the coins Pearl Wallet ships with; any symbol for found coins. */
  symbol: TokenSymbol | (string & {});
  /** EVM: 0x… checksummed address. Solana: base58 mint address. (Bitcoin has no tokens.) */
  address: string;
  /** Expected decimals. Checked against the contract at runtime before use. */
  decimals: number;
  /** Set for found coins only. */
  found?: FoundMeta;
  /** Growth coins Pearl Wallet ships with: CoinGecko id for the price and chart. */
  priceId?: string;
  /** Growth coins: the project's name and, in a sentence, how it earns. */
  project?: string;
  about?: string;
  /** Solana: the token program, when it's the newer Token-2022. */
  program?: 'token-2022';
}

/** Asset id of a token: its symbol for the coins Pearl Wallet ships with, f:<address> for found coins. */
export function tokenAssetId(t: Pick<TokenConfig, 'symbol' | 'address' | 'found'>): AssetId {
  return t.found ? `f:${t.address}` : (t.symbol as TokenSymbol);
}

/** USDT and USDC count as dollars; everything else has its own price. */
export function isStableAssetId(id: string): boolean {
  return id === 'USDT' || id === 'USDC';
}

export interface ChainConfig {
  id: ChainId;
  name: string;
  standard: 'ERC-20' | 'BEP-20' | 'SPL' | 'Bitcoin' | 'HyperEVM';
  kind: 'evm' | 'solana' | 'bitcoin';
  nativeSymbol: string;
  nativeDecimals: number;
  rpcUrl: string;
  /** EVM chain id; undefined for Solana and Bitcoin. */
  chainId?: number;
  explorerName: string;
  explorerTxUrl: (hash: string) => string;
  explorerAddressUrl: (address: string) => string;
  /** Where to get free test coins, testnet only. */
  faucetUrl?: string;
  tokens: TokenConfig[];
}

export const CHAIN_IDS: ChainId[] = ['bitcoin', 'ethereum', 'bsc', 'hyperevm', 'solana'];

// Each URL can be overridden at build time, e.g. EXPO_PUBLIC_ETHEREUM_RPC_URL=https://…
// Expo only inlines EXPO_PUBLIC_* variables written out literally, hence no loop.
const env = {
  ethereumMainnet: process.env.EXPO_PUBLIC_ETHEREUM_RPC_URL,
  ethereumTestnet: process.env.EXPO_PUBLIC_SEPOLIA_RPC_URL,
  bscMainnet: process.env.EXPO_PUBLIC_BSC_RPC_URL,
  bscTestnet: process.env.EXPO_PUBLIC_BSC_TESTNET_RPC_URL,
  hyperevmMainnet: process.env.EXPO_PUBLIC_HYPEREVM_RPC_URL,
  hyperevmTestnet: process.env.EXPO_PUBLIC_HYPEREVM_TESTNET_RPC_URL,
  solanaMainnet: process.env.EXPO_PUBLIC_SOLANA_RPC_URL,
  solanaTestnet: process.env.EXPO_PUBLIC_SOLANA_DEVNET_RPC_URL,
  bitcoinMainnet: process.env.EXPO_PUBLIC_BITCOIN_API_URL,
  bitcoinTestnet: process.env.EXPO_PUBLIC_BITCOIN_TESTNET_API_URL,
};

export const CHAINS: Record<NetworkMode, Record<ChainId, ChainConfig>> = {
  mainnet: {
    bitcoin: {
      id: 'bitcoin',
      name: 'Bitcoin',
      standard: 'Bitcoin',
      kind: 'bitcoin',
      nativeSymbol: 'BTC',
      nativeDecimals: 8,
      rpcUrl: env.bitcoinMainnet || 'https://mempool.space/api',
      explorerName: 'mempool.space',
      explorerTxUrl: (h) => `https://mempool.space/tx/${h}`,
      explorerAddressUrl: (a) => `https://mempool.space/address/${a}`,
      tokens: [],
    },
    ethereum: {
      id: 'ethereum',
      name: 'Ethereum',
      standard: 'ERC-20',
      kind: 'evm',
      nativeSymbol: 'ETH',
      nativeDecimals: 18,
      rpcUrl: env.ethereumMainnet || 'https://ethereum-rpc.publicnode.com',
      chainId: 1,
      explorerName: 'Etherscan',
      explorerTxUrl: (h) => `https://etherscan.io/tx/${h}`,
      explorerAddressUrl: (a) => `https://etherscan.io/address/${a}`,
      tokens: [
        // Lighter's token (CoinGecko "lighter", Ethereum contract, 18 decimals).
        {
          symbol: 'LIT',
          address: '0x232CE3bd40fCd6f80f3d55A522d03f25Df784Ee2',
          decimals: 18,
          priceId: 'lighter',
          project: 'Lighter',
          about: 'Lighter is an exchange for trading crypto with leverage. LIT is its token; it earns from the fees traders pay.',
        },
      ],
    },
    bsc: {
      id: 'bsc',
      name: 'BNB Smart Chain',
      standard: 'BEP-20',
      kind: 'evm',
      nativeSymbol: 'BNB',
      nativeDecimals: 18,
      rpcUrl: env.bscMainnet || 'https://bsc-rpc.publicnode.com',
      chainId: 56,
      explorerName: 'BscScan',
      explorerTxUrl: (h) => `https://bscscan.com/tx/${h}`,
      explorerAddressUrl: (a) => `https://bscscan.com/address/${a}`,
      tokens: [
        // Binance-Peg tokens on BSC use 18 decimals, unlike Ethereum.
        { symbol: 'USDT', address: '0x55d398326f99059fF775485246999027B3197955', decimals: 18 },
      ],
    },
    hyperevm: {
      id: 'hyperevm',
      name: 'Hyperliquid',
      standard: 'HyperEVM',
      kind: 'evm',
      nativeSymbol: 'HYPE',
      nativeDecimals: 18,
      // HyperEVM, Hyperliquid's EVM side. HYPE in a Hyperliquid exchange account
      // (HyperCore) is separate and has to be moved here first.
      rpcUrl: env.hyperevmMainnet || 'https://rpc.hyperliquid.xyz/evm',
      chainId: 999,
      explorerName: 'HyperEVMScan',
      explorerTxUrl: (h) => `https://hyperevmscan.io/tx/${h}`,
      explorerAddressUrl: (a) => `https://hyperevmscan.io/address/${a}`,
      tokens: [],
    },
    solana: {
      id: 'solana',
      name: 'Solana',
      standard: 'SPL',
      kind: 'solana',
      nativeSymbol: 'SOL',
      nativeDecimals: 9,
      rpcUrl: env.solanaMainnet || 'https://api.mainnet-beta.solana.com',
      explorerName: 'Solscan',
      explorerTxUrl: (h) => `https://solscan.io/tx/${h}`,
      explorerAddressUrl: (a) => `https://solscan.io/account/${a}`,
      tokens: [
        { symbol: 'USDT', address: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', decimals: 6 },
        // pump.fun's token (CoinGecko "pump-fun"): a Token-2022 mint with no mint or freeze
        // authority, and a transfer hook that is switched off.
        {
          symbol: 'PUMP',
          address: 'pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn',
          decimals: 6,
          program: 'token-2022',
          priceId: 'pump-fun',
          project: 'pump.fun',
          about: 'pump.fun earns fees when people launch and trade coins on it, and uses part of that money to buy PUMP back.',
        },
      ],
    },
  },
  testnet: {
    bitcoin: {
      id: 'bitcoin',
      name: 'Bitcoin Testnet',
      standard: 'Bitcoin',
      kind: 'bitcoin',
      nativeSymbol: 'tBTC',
      nativeDecimals: 8,
      rpcUrl: env.bitcoinTestnet || 'https://mempool.space/testnet4/api',
      explorerName: 'mempool.space',
      explorerTxUrl: (h) => `https://mempool.space/testnet4/tx/${h}`,
      explorerAddressUrl: (a) => `https://mempool.space/testnet4/address/${a}`,
      faucetUrl: 'https://mempool.space/testnet4/faucet',
      tokens: [],
    },
    ethereum: {
      id: 'ethereum',
      name: 'Ethereum Sepolia',
      standard: 'ERC-20',
      kind: 'evm',
      nativeSymbol: 'ETH',
      nativeDecimals: 18,
      rpcUrl: env.ethereumTestnet || 'https://ethereum-sepolia-rpc.publicnode.com',
      chainId: 11155111,
      explorerName: 'Etherscan',
      explorerTxUrl: (h) => `https://sepolia.etherscan.io/tx/${h}`,
      explorerAddressUrl: (a) => `https://sepolia.etherscan.io/address/${a}`,
      faucetUrl: 'https://cloud.google.com/application/web3/faucet/ethereum/sepolia',
      // Real money has only USDT on Ethereum, and there is no official USDT on Sepolia.
      tokens: [],
    },
    bsc: {
      id: 'bsc',
      name: 'BSC Testnet',
      standard: 'BEP-20',
      kind: 'evm',
      nativeSymbol: 'tBNB',
      nativeDecimals: 18,
      rpcUrl: env.bscTestnet || 'https://bsc-testnet-rpc.publicnode.com',
      chainId: 97,
      explorerName: 'BscScan',
      explorerTxUrl: (h) => `https://testnet.bscscan.com/tx/${h}`,
      explorerAddressUrl: (a) => `https://testnet.bscscan.com/address/${a}`,
      faucetUrl: 'https://www.bnbchain.org/en/testnet-faucet',
      tokens: [
        { symbol: 'USDT', address: '0x337610d27c682E347C9cD60BD4b3b107C9d34dDd', decimals: 18 },
      ],
    },
    hyperevm: {
      id: 'hyperevm',
      name: 'Hyperliquid Testnet',
      standard: 'HyperEVM',
      kind: 'evm',
      nativeSymbol: 'HYPE',
      nativeDecimals: 18,
      rpcUrl: env.hyperevmTestnet || 'https://rpc.hyperliquid-testnet.xyz/evm',
      chainId: 998,
      explorerName: 'HyperEVMScan',
      explorerTxUrl: (h) => `https://testnet.hyperevmscan.io/tx/${h}`,
      explorerAddressUrl: (a) => `https://testnet.hyperevmscan.io/address/${a}`,
      faucetUrl: 'https://app.hyperliquid-testnet.xyz/drip',
      tokens: [],
    },
    solana: {
      id: 'solana',
      name: 'Solana Devnet',
      standard: 'SPL',
      kind: 'solana',
      nativeSymbol: 'SOL',
      nativeDecimals: 9,
      rpcUrl: env.solanaTestnet || 'https://api.devnet.solana.com',
      explorerName: 'Solscan',
      explorerTxUrl: (h) => `https://solscan.io/tx/${h}?cluster=devnet`,
      explorerAddressUrl: (a) => `https://solscan.io/account/${a}?cluster=devnet`,
      faucetUrl: 'https://faucet.solana.com',
      // Real money has only USDT on Solana, and there is no official USDT on devnet.
      tokens: [],
    },
  },
};

export function getChain(mode: NetworkMode, chain: ChainId): ChainConfig {
  return CHAINS[mode][chain];
}
