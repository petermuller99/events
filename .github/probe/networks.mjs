// Read-only checks of public endpoints, run from the probe workflow. Prints what each
// service answers so the wallet's settings can be confirmed before they're used.
const get = async (url) => {
  try {
    const res = await fetch(url, { headers: { accept: 'application/json' } });
    return `${res.status} ${(await res.text()).slice(0, 300)}`;
  } catch (e) {
    return `ERR ${e.message}`;
  }
};
console.log('== coingecko', await get('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,binancecoin,crypto-com-chain,solana,sui&vs_currencies=usd&include_24hr_change=true&include_last_updated_at=true'));
for (const s of ['BTC', 'ETH', 'BNB', 'CRO', 'SOL', 'SUI']) {
  console.log(`== coinbase ${s}`, await get(`https://api.coinbase.com/v2/prices/${s}-USD/spot`));
}
console.log('== coinbase exchange SOL', await get('https://api.exchange.coinbase.com/products/SOL-USD/ticker'));
console.log('== chart 1W points', await get('https://api.coingecko.com/api/v3/coins/solana/market_chart?vs_currency=usd&days=7').then((s) => s.slice(0, 120)));
