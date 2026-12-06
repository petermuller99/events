import * as btc from '@scure/btc-signer';
import { HDNodeWallet, Mnemonic } from 'ethers';
import { deriveBitcoinKey, planSweep, signPlan, sweepVbytes, type Utxo } from '../src/lib/bitcoin';
import { deriveKeys } from '../src/lib/keys';
import { PRIORITY_FEE, SIGNATURE_FEE } from '../src/lib/solana';
import { suiGasBudget } from '../src/lib/sui';
import { listAssets, quoteTransfer } from '../src/lib/wallet';

// "Max": the most that can be sent once the network fee is taken off, per network.

jest.mock('../src/lib/evm', () => ({
  getProvider: jest.fn(),
  getNativeBalance: jest.fn(),
  getTokenBalance: jest.fn(),
  getTokenDecimals: jest.fn(),
  estimateTransfer: jest.fn(),
}));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const evm = require('../src/lib/evm') as Record<string, jest.Mock>;

const ABANDON = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const keys = deriveKeys(ABANDON);
const native = (chain: Parameters<typeof listAssets>[1]) => listAssets('mainnet', chain).find((a) => a.id === 'native')!;

describe('Bitcoin: send everything', () => {
  const key = deriveBitcoinKey(HDNodeWallet.fromSeed(Mnemonic.fromPhrase(ABANDON).computeSeed()));
  const to = 'bc1q8c6fshw2dlwun7ekn9qwf37cu2rn755upcp6el';
  const utxos: Utxo[] = [
    { txid: 'aa'.repeat(32), vout: 0, value: 50_000, status: { confirmed: true } },
    { txid: 'bb'.repeat(32), vout: 1, value: 30_000, status: { confirmed: true } },
  ];

  it('spends every coin to one output, no change, and signs', () => {
    const plan = planSweep(key, 'mainnet', utxos, to, 10);
    const fee = BigInt(sweepVbytes(2) * 10);
    expect(plan.outputs).toEqual([{ address: to, amount: String(80_000n - fee) }]);
    expect(plan.fee).toBe(String(fee));
    const { hex } = signPlan(key, 'mainnet', plan, to, 80_000n - fee);
    const tx = btc.Transaction.fromRaw(Buffer.from(hex, 'hex'));
    expect(tx.inputsLength).toBe(2);
    expect(tx.outputsLength).toBe(1);
    // The fee covers the real size of the transaction.
    expect(Number(fee) / 10).toBeGreaterThanOrEqual(tx.vsize);
  });

  it('refuses when the fee would eat it all', () => {
    expect(() => planSweep(key, 'mainnet', [{ ...utxos[0], value: 1_500 }], to, 10)).toThrow(/network fee/);
  });
});

describe('quoteTransfer with max', () => {
  const json = (v: unknown) => ({ ok: true, status: 200, json: async () => v });
  afterEach(() => jest.resetAllMocks());

  it('Ethereum-style: the balance minus the most the fee can be', async () => {
    evm.getNativeBalance.mockResolvedValue(10n ** 18n);
    evm.estimateTransfer.mockResolvedValue({ gasLimit: 25_200n, feePerGas: 10n ** 9n, maxFee: 25_200n * 10n ** 9n });
    const q = await quoteTransfer('mainnet', keys, {
      asset: native('ethereum'),
      to: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
      amount: 0n,
      max: true,
    });
    expect(q.amount).toBe(10n ** 18n - 25_200n * 10n ** 9n);
    expect(q.amount! + q.fee).toBe(10n ** 18n);
    expect(q.nativeRequired).toBe(q.nativeBalance);
  });

  it('Ethereum-style: says so when there isn’t enough for the fee', async () => {
    evm.getNativeBalance.mockResolvedValue(1000n);
    evm.estimateTransfer.mockResolvedValue({ gasLimit: 21_000n, feePerGas: 1n, maxFee: 21_000n });
    await expect(
      quoteTransfer('mainnet', keys, { asset: native('bsc'), to: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', amount: 0n, max: true }),
    ).rejects.toThrow(/Not enough BNB to cover the network fee/);
  });

  it('Solana: the balance minus the fixed fee', async () => {
    global.fetch = jest.fn(async (_url: string, init?: { body?: string }) => {
      const { method } = JSON.parse(init!.body!);
      if (method === 'getBalance') return json({ result: { value: 1_000_000_000 } });
      if (method === 'getAccountInfo') return json({ result: { value: { lamports: 1 } } });
      throw new Error(method);
    }) as unknown as typeof fetch;
    const q = await quoteTransfer('mainnet', keys, {
      asset: native('solana'),
      to: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU',
      amount: 0n,
      max: true,
    });
    expect(q.amount).toBe(1_000_000_000n - SIGNATURE_FEE - PRIORITY_FEE);
    expect(q.amount! + q.fee).toBe(1_000_000_000n);
  });

  it('Sui: the larger part of the balance minus the fee cap, paid from that part', async () => {
    global.fetch = jest.fn(async (_url: string, init?: { body?: string }) => {
      const { query } = JSON.parse(init!.body!);
      if (query.includes('totalBalance')) {
        return json({ data: { address: { balance: { totalBalance: '3000000000', coinBalance: '1000000000', addressBalance: '2000000000' } } } });
      }
      if (query.includes('chainIdentifier')) {
        return json({ data: { chainIdentifier: '4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S', epoch: { epochId: 1314, referenceGasPrice: '100' } } });
      }
      throw new Error(query);
    }) as unknown as typeof fetch;
    const q = await quoteTransfer('mainnet', keys, {
      asset: native('sui'),
      to: '0x' + 'ab'.repeat(32),
      amount: 0n,
      max: true,
    });
    expect(q.amount).toBe(2_000_000_000n - suiGasBudget(100n));
    expect(q.suiPlan?.source.kind).toBe('address-balance');
  });
});
