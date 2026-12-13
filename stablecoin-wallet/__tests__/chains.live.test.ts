import { JsonRpcProvider } from 'ethers';
import { getChain } from '../src/lib/config';
import * as evm from '../src/lib/evm';
import { fetchCoinbasePrices, parsePrices } from '../src/lib/prices';
import { SolanaClient, TOKEN_2022_PROGRAM } from '../src/lib/solana';
import { listAssets } from '../src/lib/wallet';

// Talks to the real HyperEVM, Solana and Ethereum networks and the price services, so it
// only runs when CHAINS_LIVE=1 (in CI). Read-only: nothing is signed or sent.
const live = process.env.CHAINS_LIVE === '1' ? describe : describe.skip;
jest.setTimeout(60_000);

for (const mode of ['mainnet', 'testnet'] as const) {
  live(`HyperEVM ${mode} (live)`, () => {
    it('answers with the configured chain id and fees', async () => {
      const chain = getChain(mode, 'hyperevm');
      const provider = new JsonRpcProvider(chain.rpcUrl, chain.chainId, { staticNetwork: true });
      const chainId = Number(await provider.send('eth_chainId', []));
      const fees = await provider.getFeeData();
      console.log(`HyperEVM ${mode}:`, JSON.stringify({ chainId, maxFee: String(fees.maxFeePerGas), gasPrice: String(fees.gasPrice) }));
      expect(chainId).toBe(chain.chainId);
      expect(fees.maxFeePerGas ?? fees.gasPrice).not.toBeNull();
    });
  });
}

live('PUMP and LIT tokens (live)', () => {
  it('PUMP is a Token-2022 mint with the configured decimals and no freeze authority', async () => {
    const pump = listAssets('mainnet', 'solana').find((a) => a.symbol === 'PUMP')!;
    const client = new SolanaClient(getChain('mainnet', 'solana').rpcUrl);
    const r = await client.call<{
      value: { owner: string; data: { parsed: { info: { decimals: number; freezeAuthority: string | null; extensions?: { extension: string }[] } } } };
    }>('getAccountInfo', [pump.contract, { encoding: 'jsonParsed' }]);
    const info = r.value.data.parsed.info;
    console.log('PUMP mint:', JSON.stringify({ owner: r.value.owner, decimals: info.decimals, freeze: info.freezeAuthority, ext: info.extensions?.map((e) => e.extension) }));
    expect(r.value.owner).toBe(TOKEN_2022_PROGRAM);
    expect(info.decimals).toBe(pump.decimals);
    expect(info.freezeAuthority).toBeNull();
    // Extensions that would let someone take or block tokens must not appear.
    for (const bad of ['permanentDelegate', 'pausableConfig', 'nonTransferable', 'defaultAccountState']) {
      expect(info.extensions?.some((e) => e.extension === bad)).toBeFalsy();
    }
    // A zero balance loads for an address that never held PUMP.
    expect(await client.getTokenBalance('9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM', pump.contract!, TOKEN_2022_PROGRAM)).toBeGreaterThanOrEqual(0n);
  });

  it('LIT reports the configured decimals on Ethereum', async () => {
    const lit = listAssets('mainnet', 'ethereum').find((a) => a.symbol === 'LIT')!;
    const decimals = await evm.getTokenDecimals(getChain('mainnet', 'ethereum'), lit.contract!);
    console.log('LIT decimals:', decimals);
    expect(decimals).toBe(lit.decimals);
  });
});

live('prices (live)', () => {
  it('CoinGecko prices HYPE, PUMP and LIT', async () => {
    const res = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=hyperliquid,pump-fun,lighter&vs_currencies=usd');
    const json = (await res.json()) as Record<string, { usd?: number }>;
    console.log('Growth coin prices:', JSON.stringify(json));
    for (const id of ['hyperliquid', 'pump-fun', 'lighter']) expect(json[id]?.usd).toBeGreaterThan(0);
  });

  it('CoinGecko and the Coinbase backup agree within 3% where Coinbase lists the coin', async () => {
    const res = await fetch(
      'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,binancecoin,hyperliquid,solana&vs_currencies=usd',
    );
    const gecko = parsePrices(await res.json());
    const coinbase = await fetchCoinbasePrices(['bitcoin', 'ethereum', 'bsc', 'hyperevm', 'solana']);
    const rows = Object.entries(gecko).map(([chain, g]) => {
      const c = coinbase[chain as keyof typeof coinbase];
      const diff = c ? Math.abs(Number(c) / Number(g) - 1) * 100 : null;
      return { chain, coingecko: Number(g) / 1e6, coinbase: c ? Number(c) / 1e6 : null, diffPercent: diff?.toFixed(2) ?? null };
    });
    console.log('Price check:', JSON.stringify(rows));
    expect(rows.length).toBe(5);
    for (const r of rows) {
      // HYPE may not be on Coinbase: then there's no backup for it, only CoinGecko.
      if (r.chain !== 'hyperevm') expect(r.coinbase).not.toBeNull();
      if (r.diffPercent != null) expect(Number(r.diffPercent)).toBeLessThan(3);
    }
  });
});
