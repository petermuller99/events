// Read-only checks of public endpoints, run from the probe workflow. Prints what each
// service answers so the wallet's settings can be confirmed before they're used.
const rpc = async (url, method, params = []) => {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return res.json();
};

// PUMP: owner program and every Token-2022 extension on the mint.
const SOL = 'https://api.mainnet-beta.solana.com';
const mint = await rpc(SOL, 'getAccountInfo', ['pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn', { encoding: 'jsonParsed' }]);
const v = mint.result?.value;
console.log('== pump owner', v?.owner);
const info = v?.data?.parsed?.info ?? {};
console.log('== pump mint', JSON.stringify({ decimals: info.decimals, mintAuthority: info.mintAuthority, freezeAuthority: info.freezeAuthority, supply: info.supply }));
for (const e of info.extensions ?? []) console.log('== pump ext', JSON.stringify(e).slice(0, 400));

// Lighter's logo from its CoinGecko listing, as base64 (small PNG).
for (const [name, url] of [
  ['lighter', 'https://coin-images.coingecko.com/coins/images/71121/large/lighter.png?1765888098'],
  ['pump', 'https://coin-images.coingecko.com/coins/images/67164/large/pump.jpg?1751949376'],
]) {
  try {
    const res = await fetch(url);
    const buf = Buffer.from(await res.arrayBuffer());
    console.log(`== logo ${name} ${res.status} ${res.headers.get('content-type')} ${buf.length}`);
    if (name === 'lighter') for (let i = 0; i < buf.length * 4 / 3 + 4; i += 2000) console.log(`== b64 ${String(i).padStart(6, '0')} ${buf.toString('base64').slice(i, i + 2000)}`);
  } catch (e) {
    console.log('== logo', name, 'ERR', e.message);
  }
}
// HyperEVM test explorer.
for (const u of ['https://testnet.hyperevmscan.io/', 'https://hyperevmscan.io/tx/0x0']) {
  try {
    const res = await fetch(u, { redirect: 'manual' });
    console.log('== page', u, res.status);
  } catch (e) {
    console.log('== page', u, 'ERR', e.message);
  }
}
