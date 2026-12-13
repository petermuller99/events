import {
  Keypair,
  Message,
  PublicKey,
  SystemInstruction,
  SystemProgram,
  Transaction,
} from '@solana/web3.js';
import { derivePath } from 'ed25519-hd-key';
import { Mnemonic } from 'ethers';
import {
  associatedTokenAddress,
  checkSolanaAddress,
  compileMessage,
  createTokenAccountInstruction,
  decodeAddress,
  deriveSolanaKey,
  encodeAddress,
  priorityFeeInstructions,
  signTransaction,
  TOKEN_2022_PROGRAM,
  SolanaClient,
  transferSolInstruction,
  transferTokenInstruction,
  TOKEN_PROGRAM,
} from '../src/lib/solana';
import { TEST_PHRASE } from './helpers';

const USDC = 'EPjFWdd5AufqSSqeM2qN1xxybapC8G4wEGGkZwyTDt1v';
const seed = Mnemonic.fromPhrase(TEST_PHRASE).computeSeed();
const me = deriveSolanaKey(seed);
const other = Keypair.generate().publicKey.toBase58();
const BLOCKHASH = 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N';

describe('Solana keys', () => {
  it('derives the same key as ed25519-hd-key and web3.js (Phantom path)', () => {
    const ref = derivePath("m/44'/501'/0'/0'", seed.slice(2));
    expect(me.privateKey.slice(2)).toBe(ref.key.toString('hex'));
    expect(me.address).toBe(Keypair.fromSeed(ref.key).publicKey.toBase58());
  });

  it('round-trips addresses, including ones with leading zero bytes', () => {
    for (const a of [me.address, USDC, '11111111111111111111111111111111']) {
      expect(encodeAddress(decodeAddress(a)!)).toBe(a);
      expect(Buffer.from(decodeAddress(a)!).equals(new PublicKey(a).toBuffer())).toBe(true);
    }
  });

  it('tells wallets, program addresses and junk apart', () => {
    expect(checkSolanaAddress(me.address)).toBe('ok');
    expect(checkSolanaAddress(associatedTokenAddress(me.address, USDC))).toBe('program');
    expect(checkSolanaAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266')).toBe('invalid');
    expect(checkSolanaAddress('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t')).toBe('invalid');
  });

  it('finds the same token account address as web3.js', () => {
    const [ref] = PublicKey.findProgramAddressSync(
      [new PublicKey(me.address).toBuffer(), new PublicKey(TOKEN_PROGRAM).toBuffer(), new PublicKey(USDC).toBuffer()],
      new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'),
    );
    expect(associatedTokenAddress(me.address, USDC)).toBe(ref.toBase58());
  });

  it('finds Token-2022 accounts (PUMP) the same way as web3.js', () => {
    const PUMP = 'pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn';
    const [ref] = PublicKey.findProgramAddressSync(
      [new PublicKey(me.address).toBuffer(), new PublicKey(TOKEN_2022_PROGRAM).toBuffer(), new PublicKey(PUMP).toBuffer()],
      new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'),
    );
    expect(associatedTokenAddress(me.address, PUMP, TOKEN_2022_PROGRAM)).toBe(ref.toBase58());
    // A different account from a classic token's, so the program must not be mixed up.
    expect(associatedTokenAddress(me.address, PUMP)).not.toBe(ref.toBase58());
    // Creating and transferring go to the Token-2022 program.
    const create = createTokenAccountInstruction(me.address, other, PUMP, TOKEN_2022_PROGRAM);
    expect(create.keys[5].pubkey).toBe(TOKEN_2022_PROGRAM);
    expect(create.keys[1].pubkey).toBe(associatedTokenAddress(other, PUMP, TOKEN_2022_PROGRAM));
    const send = transferTokenInstruction(ref.toBase58(), PUMP, create.keys[1].pubkey, me.address, 5n, 6, TOKEN_2022_PROGRAM);
    expect(send.programId).toBe(TOKEN_2022_PROGRAM);
    expect(Array.from(send.data)).toEqual([12, 5, 0, 0, 0, 0, 0, 0, 0, 6]);
  });
});

describe('Solana transactions', () => {
  it('builds a SOL transfer that web3.js decodes and verifies', () => {
    const message = compileMessage(me.address, [...priorityFeeInstructions(), transferSolInstruction(me.address, other, 1_234_567n)], BLOCKHASH);
    const { wire, signature } = signTransaction(message, me.privateKey);
    const tx = Transaction.from(Buffer.from(wire));
    expect(tx.verifySignatures()).toBe(true);
    expect(tx.feePayer?.toBase58()).toBe(me.address);
    expect(tx.recentBlockhash).toBe(BLOCKHASH);
    const transfer = tx.instructions[2];
    expect(transfer.programId.equals(SystemProgram.programId)).toBe(true);
    const info = SystemInstruction.decodeTransfer(transfer);
    expect(info.toPubkey.toBase58()).toBe(other);
    expect(info.lamports).toBe(1_234_567n);
    expect(signature.length).toBeGreaterThan(80);
  });

  it('builds a token transfer with account setup that web3.js decodes', () => {
    const source = associatedTokenAddress(me.address, USDC);
    const dest = associatedTokenAddress(other, USDC);
    const message = compileMessage(
      me.address,
      [createTokenAccountInstruction(me.address, other, USDC), transferTokenInstruction(source, USDC, dest, me.address, 5_000_000n, 6)],
      BLOCKHASH,
    );
    const parsed = Message.from(Buffer.from(message));
    expect(parsed.header.numRequiredSignatures).toBe(1);
    const tx = Transaction.populate(parsed);
    const [create, transfer] = tx.instructions;
    expect(create.keys[1].pubkey.toBase58()).toBe(dest);
    expect(create.keys[1].isWritable).toBe(true);
    expect(transfer.programId.toBase58()).toBe(TOKEN_PROGRAM);
    expect(transfer.keys.map((k) => k.pubkey.toBase58())).toEqual([source, USDC, dest, me.address]);
    expect(transfer.keys[3].isSigner).toBe(true);
    expect(transfer.data[0]).toBe(12);
    expect(Buffer.from(transfer.data).readBigUInt64LE(1)).toBe(5_000_000n);
    expect(transfer.data[9]).toBe(6);
  });

  it('adds up token balances for one mint, querying by token program', async () => {
    const usdc = 'EPjFWdd5AufqSSqeM2qN1xxybapC8G4wEGGkZwyTDt1v';
    const account = (mint: string, amount: string) => ({
      account: { data: { parsed: { info: { mint, tokenAmount: { amount } } } } },
    });
    let params: unknown[] = [];
    const client = new SolanaClient('https://rpc.test', async (_url, init) => {
      params = JSON.parse(String(init?.body)).params;
      const result = { value: [account(usdc, '1500000'), account('OtherMint111', '9'), account(usdc, '500000')] };
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
    });
    expect(await client.getTokenBalance('Owner111', usdc)).toBe(2_000_000n);
    expect(params[1]).toEqual({ programId: TOKEN_PROGRAM });
  });
});
