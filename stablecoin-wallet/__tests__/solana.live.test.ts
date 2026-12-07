import { getChain } from '../src/lib/config';
import {
  associatedTokenAddress,
  compileMessage,
  createTokenAccountInstruction,
  deriveSolanaKey,
  priorityFeeInstructions,
  signTransaction,
  SolanaClient,
  toBase64,
  transferSolInstruction,
  transferTokenInstruction,
} from '../src/lib/solana';

// Talks to real Solana nodes, so it only runs when SOLANA_LIVE=1 (in CI).
const live = process.env.SOLANA_LIVE === '1' ? describe : describe.skip;
jest.setTimeout(60_000);

live('Solana network (live)', () => {
  const mainnet = getChain('mainnet', 'solana');
  const devnet = getChain('testnet', 'solana');

  it('token contracts report the configured decimals', async () => {
    const results: Record<string, string> = {};
    const recipientForBalance = deriveSolanaKey(new Uint8Array(64).fill(9)).address;
    const expected: Record<string, string> = {};
    for (const chain of [mainnet, devnet]) {
      const client = new SolanaClient(chain.rpcUrl);
      for (const t of chain.tokens) {
        const key = `${chain.name} ${t.symbol} ${t.address}`;
        expected[key] = String(t.decimals);
        results[key] = await client.getTokenDecimals(t.address).then(String, (e: Error) => `error: ${e.message}`);
        // The node may not serve a mint (then the app skips the check), but balances must load.
        if (results[key] === 'null') results[key] = expected[key] = 'not served (check skipped)';
        const balance = await client
          .getTokenBalance(recipientForBalance, t.address)
          .then(String, (e: Error) => `error: ${e.message}`);
        results[`${key} balance`] = balance;
        expected[`${key} balance`] = '0';
      }
    }
    console.log('Solana token checks:', JSON.stringify(results, null, 2));
    expect(results).toEqual(expected);
  });

  // An unfunded sender: the node must parse and signature-check the transaction, then
  // reject it only because the fee payer has no SOL. A format or signing bug would fail
  // earlier with a different error.
  it('accepts the format and signature of SOL and USDC transfers', async () => {
    const client = new SolanaClient(devnet.rpcUrl);
    const sender = deriveSolanaKey(new Uint8Array(64).map((_, i) => (i * 7 + Date.now()) % 256));
    const recipient = deriveSolanaKey(new Uint8Array(64).fill(3)).address;
    // Circle's devnet USDC mint: any real mint will do to check the transaction format.
    const usdc = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';
    const blockhash = await client.getLatestBlockhash();
    const messages = [
      compileMessage(sender.address, [...priorityFeeInstructions(), transferSolInstruction(sender.address, recipient, 1_000_000n)], blockhash),
      compileMessage(
        sender.address,
        [
          ...priorityFeeInstructions(),
          createTokenAccountInstruction(sender.address, recipient, usdc),
          transferTokenInstruction(associatedTokenAddress(sender.address, usdc), usdc, associatedTokenAddress(recipient, usdc), sender.address, 1n, 6),
        ],
        blockhash,
      ),
    ];
    for (const message of messages) {
      const { wire } = signTransaction(message, sender.privateKey);
      const result = await client.call<{ value: { err: unknown } }>('simulateTransaction', [
        toBase64(wire),
        { encoding: 'base64', sigVerify: true, commitment: 'confirmed' },
      ]);
      // Parsed and signature-checked, then refused only for the unfunded fee payer (the
      // node's wording changed from AccountNotFound to InvalidAccountForFee in late 2026).
      expect(['AccountNotFound', 'InvalidAccountForFee']).toContain(result.value.err);
    }
  });
});
