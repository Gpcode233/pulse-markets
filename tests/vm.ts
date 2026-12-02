/**
 * litesvm 1.x speaks @solana/kit (string addresses, compiled transactions). The tests are written
 * against web3.js, so this wraps it with the small web3.js-style surface they use.
 *
 * Why 1.x: litesvm 0.x aborts with std::bad_alloc after running a program built with
 * platform-tools v1.54 (reproduced on Ubuntu CI and WSL); 1.6 runs it cleanly.
 */
import { LiteSVM as KitSVM, FailedTransactionMetadata, type Clock } from "litesvm";
import { address, getTransactionDecoder, lamports } from "@solana/kit";
import { PublicKey, type Transaction } from "@solana/web3.js";

export { FailedTransactionMetadata };

export interface Account {
  lamports: number;
  data: Uint8Array;
  owner: PublicKey;
  executable: boolean;
}

const decoder = getTransactionDecoder();
const addr = (k: PublicKey) => address(k.toBase58());

export class LiteSVM {
  private svm = new KitSVM();

  addProgram(id: PublicKey, so: Uint8Array) {
    this.svm.addProgram(addr(id), so);
  }

  setAccount(key: PublicKey, a: Account) {
    this.svm.setAccount({
      address: addr(key),
      lamports: lamports(BigInt(a.lamports)),
      data: Uint8Array.from(a.data),
      programAddress: addr(a.owner),
      executable: a.executable,
      space: BigInt(a.data.length),
    });
  }

  getAccount(key: PublicKey): Account | null {
    const a = this.svm.getAccount(addr(key));
    if (!a.exists) return null;
    return { lamports: Number(a.lamports), data: a.data, owner: new PublicKey(a.programAddress), executable: a.executable };
  }

  airdrop(key: PublicKey, amount: bigint) {
    return this.svm.airdrop(addr(key), lamports(amount));
  }

  getClock(): Clock {
    return this.svm.getClock();
  }

  setClock(c: Clock) {
    this.svm.setClock(c);
  }

  expireBlockhash() {
    this.svm.expireBlockhash();
  }

  latestBlockhash(): string {
    return this.svm.latestBlockhash();
  }

  /** Sends a signed web3.js transaction. */
  sendTransaction(tx: Transaction) {
    return this.svm.sendTransaction(decoder.decode(tx.serialize()) as never);
  }
}
