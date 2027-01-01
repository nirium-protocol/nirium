# A private receipt: only the hash goes out

Anchoring a `record` publishes it on IPFS. For something a business would not publish (a discount, a loan, an internal approval), keep the file and anchor only its SHA-256. Later, whoever you hand the file to can check it is the one you anchored.

A bare hash of a short record can be guessed by trying values, so `sealRecord()` from `nirium` adds a random 256-bit nonce. The file is written as the exact bytes that were hashed.

## Run it

```bash
npm install
npm run demo     # testnet, with a new key; writes records/discount.json
npm run check    # nirium-cli verify, with the hash of your file
npm test
```

On mainnet: `SIGNER_SECRET=S... npm run demo -- --mainnet`, then `npm run check -- --mainnet`.

To check any file against any receipt: `npm run check -- <cid> <file>`, or open the receipt on [nirium.xyz/verify](https://nirium.xyz/verify) and use **Compare with your file**. The browser computes the hash; the file is not uploaded.

## Try it

The sample files are in this folder only so you can try. In real use they stay with you.

| Network | Receipt | File |
| --- | --- | --- |
| mainnet (our own key, a self-test, not usage) | [`QmNzxZu…`](https://nirium.xyz/verify?cid=QmNzxZuiAfGQFHPNJ2Ukfgsdti7xP33Fu3fafhHizTx5uK) | [discount.mainnet.json](./records/discount.mainnet.json) |
| testnet (a throwaway key) | [`QmZQMAm…`](https://nirium.xyz/verify?cid=QmZQMAmJD4vYJQ1f14JGXWBEmAXUxLRbiFVJzZXUjA6MZX) | [discount.json](./records/discount.json) |

Change one character of the file and the check fails.

## What it proves, and what it doesn't

- It shows the file is byte for byte the one anchored, and which key signed it.
- It does not show that what the file says is true, or that the customer agreed.
- If you lose the file, the receipt cannot give it back.
- The receipt itself is public: that something was anchored, the signer's key, the tag and the node's time.
