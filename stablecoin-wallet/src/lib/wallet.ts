import { isAddress } from 'ethers';
import {
  CHAIN_IDS,
  getChain,
  type ChainConfig,
  tokenAssetId,
  type AssetId,
  type ChainId,
  type FoundMeta,
  type NetworkMode,
  type TokenConfig,
} from './config';
import {
  bitcoinAddress,
  BitcoinClient,
  checkBitcoinAddress,
  planSweep,
  planTransfer,
  signPlan,
  TYPICAL_VBYTES,
  type BitcoinPlan,
  type BitcoinSpeed,
} from './bitcoin';
import * as evm from './evm';
import { foundTokens } from './found';
import type { WalletKeys } from './keys';
import {
  associatedTokenAddress,
  checkSolanaAddress,
  compileMessage,
  createTokenAccountInstruction,
  priorityFeeInstructions,
  PRIORITY_FEE,
  RENT_EXEMPT_MINIMUM,
  SIGNATURE_FEE,
  signTransaction as signSolanaTransaction,
  SolanaClient,
  transferSolInstruction,
  transferTokenInstruction,
} from './solana';
import {
  encodeSuiTransfer,
  isSuiAddress,
  pickGasCoins,
  signSuiTransaction,
  SUI_MAX_GAS_PRICE,
  SuiClient,
  suiDigest,
  suiGasBudget,
  type SuiSource,
} from './sui';
import { isValidTronAddress } from './tron-address';

// Chain-agnostic API used by the screens. Everything below dispatches to the
// EVM implementation (Ethereum, BSC), the Solana one or the Bitcoin one.

export type { AssetId } from './config';

export interface Asset {
  chain: ChainId;
  id: AssetId;
  symbol: string;
  decimals: number;
  /** Token contract; undefined for the native coin. */
  contract?: string;
  /** Set for coins found in the wallet by themselves. */
  found?: FoundMeta;
}

/** USDT and USDC: shown and typed in dollars. */
export function isStable(asset: Pick<Asset, 'contract' | 'found'>): boolean {
  return !!asset.contract && !asset.found;
}

export interface ChainBalances {
  chain: ChainConfig;
  address: string;
  assets: { asset: Asset; balance: bigint }[];
  error?: string;
}

function accountFor(keys: WalletKeys, chain: ChainId) {
  return chain === 'solana' ? keys.solana : chain === 'sui' ? keys.sui : keys.evm;
}

/** This wallet's address on a network. Bitcoin's differs between real and test money. */
export function addressFor(keys: WalletKeys, chain: ChainId, mode: NetworkMode): string {
  return chain === 'bitcoin' ? bitcoinAddress(keys.bitcoin, mode) : accountFor(keys, chain).address;
}

function privateKeyFor(keys: WalletKeys, chain: ChainId): string {
  return accountFor(keys, chain).privateKey;
}

const bitcoinClients = new Map<string, BitcoinClient>();
export function bitcoinClient(chain: ChainConfig): BitcoinClient {
  let client = bitcoinClients.get(chain.rpcUrl);
  if (!client) bitcoinClients.set(chain.rpcUrl, (client = new BitcoinClient(chain.rpcUrl)));
  return client;
}

export interface BitcoinFeeOption {
  speed: BitcoinSpeed;
  /** sat/vB */
  rate: number;
  /** Fee of a typical transfer at this rate, in satoshi. */
  typicalFee: bigint;
}

/** Slow / normal / fast fee choices for the Send screen. */
export async function bitcoinFeeOptions(mode: NetworkMode): Promise<BitcoinFeeOption[]> {
  const rates = await bitcoinClient(getChain(mode, 'bitcoin')).getFeeRates();
  return (['slow', 'normal', 'fast'] as const).map((speed) => ({
    speed,
    rate: rates[speed],
    typicalFee: BigInt(rates[speed] * TYPICAL_VBYTES),
  }));
}

/** A network's tokens: the ones Pearl Wallet ships with, then any found coins. */
export function tokensFor(mode: NetworkMode, chainId: ChainId): TokenConfig[] {
  return [...getChain(mode, chainId).tokens, ...foundTokens(mode, chainId)];
}

export function listAssets(mode: NetworkMode, chainId: ChainId): Asset[] {
  const chain = getChain(mode, chainId);
  return [
    ...tokensFor(mode, chainId).map((t) => ({
      chain: chainId,
      id: tokenAssetId(t),
      symbol: t.symbol,
      decimals: t.decimals,
      contract: t.address,
      found: t.found,
    })),
    { chain: chainId, id: 'native' as const, symbol: chain.nativeSymbol, decimals: chain.nativeDecimals },
  ];
}

export function findAsset(mode: NetworkMode, chainId: ChainId, id: AssetId): Asset | undefined {
  return listAssets(mode, chainId).find((a) => a.id === id);
}

const suiClients = new Map<string, SuiClient>();
export function suiClient(chain: ChainConfig): SuiClient {
  let client = suiClients.get(chain.rpcUrl);
  if (!client) suiClients.set(chain.rpcUrl, (client = new SuiClient(chain.rpcUrl)));
  return client;
}

const solanaClients = new Map<string, SolanaClient>();
export function solanaClient(chain: ChainConfig): SolanaClient {
  let client = solanaClients.get(chain.rpcUrl);
  if (!client) solanaClients.set(chain.rpcUrl, (client = new SolanaClient(chain.rpcUrl)));
  return client;
}

// Guards against a wrong decimals value in config, which would make amounts off by
// orders of magnitude. Checked once per contract per app session.
const verifiedDecimals = new Set<string>();
async function verifyDecimals(chain: ChainConfig, asset: Asset): Promise<void> {
  if (!asset.contract) return;
  const key = `${chain.id}:${chain.rpcUrl}:${asset.contract}`;
  if (verifiedDecimals.has(key)) return;
  const onChain =
    chain.kind === 'solana'
      ? await solanaClient(chain).getTokenDecimals(asset.contract)
      : await evm.getTokenDecimals(chain, asset.contract);
  // Solana nodes may not serve the mint account. That's safe to skip: transfers use
  // TransferChecked, which the network rejects if the decimals don't match.
  if (onChain == null) return;
  if (onChain !== asset.decimals) {
    throw new Error(`${asset.symbol} contract reports ${onChain} decimals, expected ${asset.decimals}`);
  }
  verifiedDecimals.add(key);
}

async function getBalance(chain: ChainConfig, asset: Asset, owner: string): Promise<bigint> {
  await verifyDecimals(chain, asset);
  if (chain.kind === 'solana') {
    const client = solanaClient(chain);
    return asset.contract ? client.getTokenBalance(owner, asset.contract) : client.getSolBalance(owner);
  }
  if (chain.kind === 'bitcoin') return bitcoinClient(chain).getBalance(owner);
  if (chain.kind === 'sui') return suiClient(chain).getBalance(owner);
  return asset.contract
    ? evm.getTokenBalance(chain, asset.contract, owner)
    : evm.getNativeBalance(chain, owner);
}

export async function fetchChainBalances(
  mode: NetworkMode,
  keys: WalletKeys,
  chainId: ChainId,
): Promise<ChainBalances> {
  const chain = getChain(mode, chainId);
  const address = addressFor(keys, chainId, mode);
  const assets = listAssets(mode, chainId);
  // One coin failing (say, a token lookup) shouldn't hide the rest of the network.
  const results = await Promise.allSettled(assets.map((a) => getBalance(chain, a, address)));
  const ok = assets.flatMap((asset, i) => {
    const r = results[i];
    return r.status === 'fulfilled' ? [{ asset, balance: r.value }] : [];
  });
  if (!ok.length) {
    const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    return { chain, address, assets: [], error: errorMessage(failed.reason) };
  }
  return { chain, address, assets: ok };
}

export function fetchAllBalances(mode: NetworkMode, keys: WalletKeys): Promise<ChainBalances[]> {
  return Promise.all(CHAIN_IDS.map((c) => fetchChainBalances(mode, keys, c)));
}

/** Returns an error message, or null if `to` is a valid recipient on this chain. */
/**
 * The address as it should be used: trimmed, and for Bitcoin's bc1/tb1 addresses (which
 * QR codes often write in capitals) in lowercase, the form the wallet compares and signs.
 */
export function normalizeRecipient(chainId: ChainId, to: string): string {
  const value = to.trim();
  if (chainId === 'bitcoin' && /^(bc1|tb1)/i.test(value)) return value.toLowerCase();
  if (chainId === 'sui' && isSuiAddress(value)) return value.toLowerCase();
  return value;
}

export function validateRecipient(
  chainId: ChainId,
  to: string,
  ownAddress?: string,
  mode: NetworkMode = 'mainnet',
): string | null {
  const value = normalizeRecipient(chainId, to);
  if (!value) return 'Enter a recipient address';
  if (isValidTronAddress(value)) return 'This is a Tron address. Pearl Wallet doesn’t support Tron.';
  if (chainId === 'bitcoin') {
    const check = checkBitcoinAddress(value, mode);
    if (check === 'wrong-network') {
      return mode === 'mainnet'
        ? 'This is a test-money Bitcoin address. Real bitcoin can’t go there.'
        : 'This is a real-money Bitcoin address. Switch off Test money to send there.';
    }
    if (check === 'invalid') {
      if (value.startsWith('0x')) return 'This is an Ethereum/BSC address. Choose that network instead.';
      if (checkSolanaAddress(value) === 'ok') return 'This is a Solana address. Choose the Solana network instead.';
      return 'Not a valid Bitcoin address (check for typos)';
    }
    return ownAddress && value === ownAddress ? 'This is your own address' : null;
  }
  if (checkBitcoinAddress(value, 'mainnet') !== 'invalid' || checkBitcoinAddress(value, 'testnet') !== 'invalid') {
    return 'This is a Bitcoin address. Choose the Bitcoin network instead.';
  }
  // Sui and Ethereum-style addresses both start with 0x; Sui's are 64 hex digits, not 40.
  if (chainId === 'sui') {
    if (/^0x[0-9a-fA-F]{40}$/.test(value)) return 'This is an Ethereum/BNB/Cronos address. Choose that network instead.';
    if (!value.startsWith('0x') && checkSolanaAddress(value) === 'ok') {
      return 'This is a Solana address. Choose the Solana network instead.';
    }
    if (!isSuiAddress(value)) return 'Not a valid Sui address (0x and 64 letters/numbers)';
    return ownAddress && value === ownAddress.toLowerCase() ? 'This is your own address' : null;
  }
  if (isSuiAddress(value)) return 'This is a Sui address. Choose the Sui network instead.';
  if (chainId === 'solana') {
    if (value.startsWith('0x')) return 'This is an Ethereum/BSC address. Choose that network instead.';
    const check = checkSolanaAddress(value);
    if (check === 'invalid') return 'Not a valid Solana address';
    if (check === 'program') return 'This is a token or program account, not a wallet address';
  } else {
    if (!value.startsWith('0x') && checkSolanaAddress(value) === 'ok') {
      return 'This is a Solana address. Choose the Solana network instead.';
    }
    // isAddress accepts all-lowercase, and verifies the checksum on mixed-case input.
    if (!isAddress(value)) return 'Not a valid address (check for typos)';
  }
  if (ownAddress && (chainId === 'solana' ? value === ownAddress : value.toLowerCase() === ownAddress.toLowerCase())) {
    return 'This is your own address';
  }
  return null;
}

export interface TransferRequest {
  asset: Asset;
  to: string;
  amount: bigint;
  /** Bitcoin only: how fast it should confirm (and how much fee to pay). */
  speed?: BitcoinSpeed;
  /**
   * Send as much as possible: the whole token balance, or for a network's own coin
   * everything except the network fee. The quote says the exact amount.
   */
  max?: boolean;
}

export interface FeeQuote {
  /** Estimated fee in the chain's native coin, base units. */
  fee: bigint;
  /** True if the fee is an upper bound rather than an estimate. */
  isMaximum: boolean;
  nativeBalance: bigint;
  /** Native coin needed in total: fee, plus the amount when sending the native coin. */
  nativeRequired: bigint;
  notes: string[];
  /** Solana: one-time cost of creating the recipient's token account, included in fee. */
  setupFee?: bigint;
  /** Opaque data passed back to sendTransfer. */
  evmQuote?: evm.EvmFeeQuote;
  /** Bitcoin: the coins to spend and outputs, checked again before signing. */
  bitcoinPlan?: BitcoinPlan;
  /** Sui: where the SUI comes from and the exact fee price and cap that get signed. */
  suiPlan?: { source: SuiSource; gasPrice: bigint; gasBudget: bigint };
  /** For "Max": the exact amount that will be sent, worked out with this fee. */
  amount?: bigint;
}

const MAX_NOTE = 'Sends everything you have, minus the network fee.'

export async function quoteTransfer(
  mode: NetworkMode,
  keys: WalletKeys,
  req: TransferRequest,
): Promise<FeeQuote> {
  const chain = getChain(mode, req.asset.chain);
  const from = addressFor(keys, req.asset.chain, mode);
  const to = normalizeRecipient(req.asset.chain, req.to);
  await verifyDecimals(chain, req.asset);

  if (req.max) return quoteMax(mode, keys, chain, from, to, req);

  if (chain.kind === 'bitcoin') {
    const client = bitcoinClient(chain);
    const [utxos, rates] = await Promise.all([client.getUtxos(from), client.getFeeRates()]);
    const nativeBalance = utxos.reduce((sum, u) => sum + BigInt(u.value), 0n);
    const plan = planTransfer(keys.bitcoin, mode, utxos, to, req.amount, rates[req.speed ?? 'normal']);
    const fee = BigInt(plan.fee);
    const notes: string[] = [];
    if (fee * 10n > req.amount) {
      notes.push('The network fee is more than a tenth of what you’re sending. Sending more at once, or choosing Slow, costs less.');
    }
    if (utxos.some((u) => !u.status.confirmed)) {
      notes.push('Some of your bitcoin is still arriving and is being used for this payment.');
    }
    return { fee, isMaximum: false, nativeBalance, nativeRequired: fee + req.amount, notes, bitcoinPlan: plan };
  }

  if (chain.kind === 'sui') return quoteSui(chain, from, req);

  if (chain.kind === 'evm') {
    const [evmQuote, nativeBalance] = await Promise.all([
      evm.estimateTransfer(chain, { from, to, amount: req.amount, token: req.asset.contract }),
      evm.getNativeBalance(chain, from),
    ]);
    const nativeRequired = evmQuote.maxFee + (req.asset.contract ? 0n : req.amount);
    return { fee: evmQuote.maxFee, isMaximum: true, nativeBalance, nativeRequired, notes: [], evmQuote };
  }

  return quoteSolana(chain, from, to, req);
}

/** The most that can be sent, and the quote for exactly that. */
async function quoteMax(
  mode: NetworkMode,
  keys: WalletKeys,
  chain: ChainConfig,
  from: string,
  to: string,
  req: TransferRequest,
): Promise<FeeQuote> {
  const nativeName = chain.nativeSymbol;
  const noneLeft = () => new Error(`Not enough ${nativeName} to cover the network fee`);

  // Tokens: the whole token balance; the fee is paid in the network's own coin.
  if (req.asset.contract) {
    const amount = await getBalance(chain, req.asset, from);
    if (amount <= 0n) throw new Error(`You have no ${req.asset.symbol} to send`);
    return { ...(await quoteTransfer(mode, keys, { ...req, amount, max: false })), amount };
  }

  if (chain.kind === 'bitcoin') {
    const client = bitcoinClient(chain);
    const [utxos, rates] = await Promise.all([client.getUtxos(from), client.getFeeRates()]);
    const plan = planSweep(keys.bitcoin, mode, utxos, to, rates[req.speed ?? 'normal']);
    const amount = BigInt(plan.outputs[0].amount);
    const fee = BigInt(plan.fee);
    const notes = [MAX_NOTE];
    if (fee * 10n > amount) {
      notes.push('The network fee is more than a tenth of what you’re sending. Choosing Slow costs less.');
    }
    return { fee, isMaximum: false, nativeBalance: amount + fee, nativeRequired: amount + fee, notes, bitcoinPlan: plan, amount };
  }

  if (chain.kind === 'sui') return quoteSui(chain, from, req, true);

  if (chain.kind === 'evm') {
    // Work out the fee for a plain transfer, then send the rest. The fee is the most
    // that can be charged; whatever isn't used stays in the wallet.
    const [evmQuote, balance] = await Promise.all([
      evm.estimateTransfer(chain, { from, to, amount: 1n }),
      evm.getNativeBalance(chain, from),
    ]);
    const amount = balance - evmQuote.maxFee;
    if (amount <= 0n) throw noneLeft();
    return {
      fee: evmQuote.maxFee,
      isMaximum: true,
      nativeBalance: balance,
      nativeRequired: balance,
      notes: [`${MAX_NOTE} Any of the fee that isn’t used stays in your wallet.`],
      evmQuote,
      amount,
    };
  }

  // Solana: the fee is fixed, so everything else can go.
  const balance = await solanaClient(chain).getSolBalance(from);
  const amount = balance - SIGNATURE_FEE - PRIORITY_FEE;
  if (amount <= 0n) throw noneLeft();
  const quote = await quoteSolana(chain, from, to, { ...req, amount });
  return { ...quote, notes: [MAX_NOTE, ...quote.notes], amount };
}

function randomU32(): number {
  const a = new Uint32Array(1);
  globalThis.crypto.getRandomValues(a);
  return a[0];
}

async function quoteSui(chain: ChainConfig, from: string, req: TransferRequest, max = false): Promise<FeeQuote> {
  const client = suiClient(chain);
  const [balances, network] = await Promise.all([client.getBalances(from), client.getNetwork()]);
  if (network.gasPrice <= 0n || network.gasPrice > SUI_MAX_GAS_PRICE) {
    throw new Error('Sui network fees look unusual right now. Try again later.');
  }
  const gasBudget = suiGasBudget(network.gasPrice);
  // Max: the larger of the two places SUI is held, minus the fee cap.
  const amount = max
    ? (balances.coins >= balances.addressBalance ? balances.coins : balances.addressBalance) - gasBudget
    : req.amount;
  if (amount <= 0n) throw new Error('Not enough SUI to cover the network fee');
  const needed = amount + gasBudget;
  let source: SuiSource;
  // Pay from coin objects when they cover it, otherwise from the address balance.
  if (balances.coins >= needed) {
    source = { kind: 'coins', gasCoins: pickGasCoins(await client.getCoins(from), amount, gasBudget) };
  } else if (balances.addressBalance >= needed) {
    source = { kind: 'address-balance', epoch: network.epoch, chain: network.chain, nonce: randomU32() };
  } else if (balances.total >= needed) {
    throw new Error('Your SUI is held in two parts on Sui and neither covers this. Send a little less.');
  } else {
    throw new Error('Not enough SUI to send this amount and pay the fee');
  }
  const notes = max
    ? [
        balances.coins > 0n && balances.addressBalance > 0n
          ? 'Sends the larger of the two parts your SUI is held in, minus the network fee. Unused fee stays in your wallet.'
          : 'Sends everything you have, minus the network fee (at most 0.01 SUI). Unused fee stays in your wallet.',
      ]
    : [];
  return {
    fee: gasBudget,
    isMaximum: true,
    nativeBalance: balances.total,
    nativeRequired: needed,
    notes,
    suiPlan: { source, gasPrice: network.gasPrice, gasBudget },
    ...(max ? { amount } : {}),
  };
}

async function quoteSolana(chain: ChainConfig, from: string, to: string, req: TransferRequest): Promise<FeeQuote> {
  const client = solanaClient(chain);
  const nativeBalance = await client.getSolBalance(from);
  let fee = SIGNATURE_FEE + PRIORITY_FEE;
  let setupFee = 0n;
  if (req.asset.contract) {
    // The recipient needs a token account for this coin; the sender pays to create it once.
    if (!(await client.accountExists(associatedTokenAddress(to, req.asset.contract)))) {
      setupFee = await client.getTokenAccountRent();
      fee += setupFee;
    }
    return { fee, isMaximum: false, nativeBalance, nativeRequired: fee, notes: [], setupFee };
  }
  // Plain SOL: Solana requires every account to keep a minimum balance.
  if (req.amount < RENT_EXEMPT_MINIMUM && !(await client.accountExists(to))) {
    throw new Error('This address has never been used. The first SOL sent to it must be at least 0.00089 SOL.');
  }
  const left = nativeBalance - req.amount - fee;
  if (left > 0n && left < RENT_EXEMPT_MINIMUM) {
    throw new Error('Leave at least 0.00089 SOL in your wallet, or send a little less.');
  }
  return { fee, isMaximum: false, nativeBalance, nativeRequired: fee + req.amount, notes: [] };
}

async function sendSolana(chain: ChainConfig, from: string, privateKey: string, to: string, req: TransferRequest) {
  const client = solanaClient(chain);
  const instructions = [...priorityFeeInstructions()];
  if (req.asset.contract) {
    const mint = req.asset.contract;
    // CreateIdempotent does nothing if the recipient's token account already exists.
    instructions.push(
      createTokenAccountInstruction(from, to, mint),
      transferTokenInstruction(
        associatedTokenAddress(from, mint),
        mint,
        associatedTokenAddress(to, mint),
        from,
        req.amount,
        req.asset.decimals,
      ),
    );
  } else {
    instructions.push(transferSolInstruction(from, to, req.amount));
  }
  const message = compileMessage(from, instructions, await client.getLatestBlockhash());
  const { wire, signature } = signSolanaTransaction(message, privateKey);
  await client.sendTransaction(wire);
  return signature;
}

export interface SendResult {
  hash: string;
  explorerUrl: string;
}

export async function sendTransfer(
  mode: NetworkMode,
  keys: WalletKeys,
  req: TransferRequest,
  quote: FeeQuote,
): Promise<SendResult> {
  const chain = getChain(mode, req.asset.chain);
  const from = addressFor(keys, req.asset.chain, mode);
  const to = normalizeRecipient(req.asset.chain, req.to);
  if (chain.kind === 'bitcoin') {
    if (!quote.bitcoinPlan) throw new Error('Missing fee quote');
    const signed = signPlan(keys.bitcoin, mode, quote.bitcoinPlan, to, req.amount);
    // Use the txid of what we signed, not whatever the server answers, for tracking and links.
    await bitcoinClient(chain).broadcast(signed.hex);
    return { hash: signed.txid, explorerUrl: chain.explorerTxUrl(signed.txid) };
  }
  const privateKey = privateKeyFor(keys, req.asset.chain);
  let hash: string;

  if (chain.kind === 'sui') {
    if (!quote.suiPlan) throw new Error('Missing fee quote');
    const bytes = encodeSuiTransfer({ sender: from, recipient: to, amount: req.amount, ...quote.suiPlan });
    await suiClient(chain).execute(bytes, signSuiTransaction(bytes, privateKey));
    // Track the digest of what we signed, not whatever the server answers.
    const digest = suiDigest(bytes);
    return { hash: digest, explorerUrl: chain.explorerTxUrl(digest) };
  }

  if (chain.kind === 'evm') {
    if (!quote.evmQuote) throw new Error('Missing fee quote');
    hash = await evm.sendTransfer(
      chain,
      privateKey,
      { from, to, amount: req.amount, token: req.asset.contract },
      quote.evmQuote,
    );
  } else {
    hash = await sendSolana(chain, from, privateKey, to, req);
  }
  return { hash, explorerUrl: chain.explorerTxUrl(hash) };
}

export function errorMessage(e: unknown): string {
  if (e && typeof e === 'object') {
    const err = e as { shortMessage?: string; message?: string; code?: string };
    if (err.code === 'INSUFFICIENT_FUNDS') return 'Not enough balance to pay the network fee';
    if (err.code === 'NETWORK_ERROR' || err.code === 'TIMEOUT') return 'Network unavailable, try again';
    if (err.code === 'CALL_EXCEPTION') return 'The token contract rejected this transfer. Check your balance.';
    if (err.shortMessage) return err.shortMessage;
    if (err.message) return err.message;
  }
  return String(e);
}
