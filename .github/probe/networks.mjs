// Read-only checks of public endpoints, run from the probe workflow. Prints what each
// service answers so the wallet's settings can be confirmed before they're used.
const get = async (url) => {
  try {
    const res = await fetch(url, { headers: { accept: 'application/json' } });
    return { status: res.status, json: await res.json().catch(() => null) };
  } catch (e) {
    return { status: 'ERR ' + e.message, json: null };
  }
};
const rpc = async (url, method, params = []) => {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    return JSON.stringify(await res.json()).slice(0, 300);
  } catch (e) {
    return 'ERR ' + e.message;
  }
};
const CG = 'https://api.coingecko.com/api/v3';

for (const q of ['pump', 'lighter', 'hyperliquid']) {
  const r = await get(`${CG}/search?query=${q}`);
  console.log(`== search ${q}`, JSON.stringify((r.json?.coins ?? []).slice(0, 6).map((c) => [c.id, c.symbol, c.name, c.market_cap_rank])));
}
const ids = ['pump-fun', 'lighter', 'hyperliquid'];
for (const id of ids) {
  const r = await get(`${CG}/coins/${id}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`);
  const c = r.json ?? {};
  console.log(`== coin ${id}`, r.status, JSON.stringify({
    symbol: c.symbol, name: c.name, platforms: c.platforms, detail: c.detail_platforms, image: c.image?.large,
    homepage: c.links?.homepage?.[0], categories: c.categories, desc: (c.description?.en ?? '').slice(0, 700),
  }));
}
const platforms = await get(`${CG}/asset_platforms`);
console.log('== hyper platforms', JSON.stringify((platforms.json ?? []).filter((p) => /hyper/i.test(p.id + p.name)).map((p) => [p.id, p.chain_identifier, p.name, p.native_coin_id])));

const SOL = 'https://api.mainnet-beta.solana.com';
const pump = await get(`${CG}/coins/pump-fun?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`);
const mint = pump.json?.platforms?.solana;
if (mint) console.log('== pump mint account', await rpc(SOL, 'getAccountInfo', [mint, { encoding: 'jsonParsed' }]));

for (const [name, url] of [['hyperevm main', 'https://rpc.hyperliquid.xyz/evm'], ['hyperevm test', 'https://rpc.hyperliquid-testnet.xyz/evm']]) {
  console.log(`== ${name} chainId`, await rpc(url, 'eth_chainId'));
  console.log(`== ${name} gasPrice`, await rpc(url, 'eth_gasPrice'));
  console.log(`== ${name} block`, (await rpc(url, 'eth_getBlockByNumber', ['latest', false])).slice(0, 160));
  console.log(`== ${name} multicall3`, (await rpc(url, 'eth_getCode', ['0xcA11bde05977b3631167028862bE2a173976CA11', 'latest'])).slice(0, 80));
}
for (const u of ['https://hyperevmscan.io/', 'https://www.hyperscan.com/', 'https://testnet.purrsec.com/', 'https://app.hyperliquid-testnet.xyz/drip']) {
  try {
    const res = await fetch(u, { redirect: 'manual' });
    console.log('== page', u, res.status);
  } catch (e) {
    console.log('== page', u, 'ERR', e.message);
  }
}
