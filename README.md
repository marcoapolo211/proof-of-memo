# Proof of Memo

**Prove you own a wallet without connecting it.**

Proof of Memo (PoM), also known as Smart Memo or Zero Touch Proof, is an open protocol created for Coreum DAO (CCD) for proving ownership of a wallet on the tx network. The user never connects a wallet, never signs a message for a website, and never sends funds to anyone. They send a tiny transaction from their wallet back to themselves with a one time code in the memo. The verifier reads the public chain, finds the memo, and confirms the match.

Proof of Memo is released under the Apache License 2.0 so that any project can use it. If you do, we kindly ask that you credit the author. See the Attribution section below.

## Why Proof of Memo

Wallet connection prompts and "sign this message" pop ups are the most common doorway for phishing and wallet drainers. Many holders, rightly, refuse to connect their wallet to any site. Proof of Memo removes that risk entirely:

* **Nothing to connect.** The verifier never talks to the user's wallet.
* **Nothing to sign for a website.** The only signature is the user's own ordinary transaction, made in their own wallet app.
* **No funds received.** The proof transaction is sent from the wallet to the same wallet. The verifier never takes, holds, or moves anyone's money.
* **Public and auditable.** Every proof is an ordinary transaction on a public chain that anyone can inspect.
* **Simple for the user.** Copy a code, send yourself the smallest amount with that code as the memo, done.

## How it works

1. **Request a code.** The user enters their tx address (it starts with `core1`). The verifier validates the address, records the current block height, and issues a one time code such as `CCD7F3K9Q`.
2. **Send a Smart Memo.** In their own wallet app, the user sends 1 ucore (0.000001 TX) from that address to the same address, with the code in the memo. Claiming staking rewards with the code in the memo is also accepted, so the user can even come out ahead.
3. **Proof on chain.** The verifier searches recent transactions sent by that address. When it finds a successful transaction, inside the code's time window, whose memo contains the code and whose message is a self send (or a reward claim) by that address, the wallet is verified. Any self send amount is accepted (1 ucore is only a suggestion). Funds always stay with the sender.
4. **Burn it.** The code and the transaction hash are marked as used and can never verify anything again.

Only the holder of the wallet's keys can send a transaction from that address, so a copied or guessed address gets nowhere.

Default parameters used by the CCD reference implementation:

* Code format: prefix `CCD` followed by 6 characters from `23456789ABCDEFGHJKMNPQRSTUVWXYZ` (no 0, O, 1, I or L)
* Code lifetime: 5 minutes
* Suggested proof amount: 1 ucore (0.000001 TX), sent to yourself. The amount is not checked; any self send with the memo counts.
* Accepted messages: `cosmos.bank.v1beta1.MsgSend` from the address to itself, or `cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward` by the address
* Each code stays valid on its own (single use, own expiry). A new request does not cancel a code already out for the same address, so nobody can lock out a wallet by requesting codes for it.
* Chain reads: standard Cosmos SDK REST (LCD) endpoints, with fallback across several public nodes

The full protocol is in [SPEC.md](SPEC.md).

## Quick start

The reference implementation is plain Node.js (version 20 or newer) with **no dependencies**. The verifier core lives in `src/`, a minimal HTTP server in `examples/server.js`, and a tiny browser page in `examples/frontend.html`.

```
git clone https://github.com/marcoapolo211/proof-of-memo
cd proof-of-memo
npm test                       # offline unit tests with a mock chain
cp .env.example .env           # then set POM_REST_ENDPOINTS to REST nodes you trust
npm run example                # starts the example server on 127.0.0.1:8790
```

Example server endpoints (base path `/pom`, configurable):

* `POST /pom/start` with `{"address":"core1..."}` returns `id`, `code`, `memo`, `amount`, `sendTo` and `expiresAt`
* `GET /pom/status?id=...` returns `waiting`, `verified`, or an error (`expired`, `used`, `replaced`, `unknown_code`)
* `POST /pom/cancel` with `{"id":"..."}` retires a pending code
* `GET /pom/verified?address=core1...` tells you whether an address is verified

A step by step curl walkthrough is in [examples/CURL.md](examples/CURL.md).

Using the library directly:

```js
const { createVerifier, createChainClient, configFromEnv } = require('proof-of-memo');

const config = configFromEnv(process.env);
const verifier = createVerifier({
  config,
  chain: createChainClient({ endpoints: config.restEndpoints }),
  // store: your own store object (see src/store.js); defaults to an in memory store
});

const issued = await verifier.start({ address, ip });   // show issued.memo, issued.amount, issued.sendTo
const result = await verifier.status({ id: issued.id, ip }); // poll every few seconds
```

### Configuration

All settings come from environment variables (see `.env.example`) or from an object passed as `config`:

* `POM_REST_ENDPOINTS`: comma separated Cosmos SDK REST endpoints, tried in order
* `POM_ADDRESS_PREFIX`, `POM_DENOM`, `POM_DENOM_DISPLAY`, `POM_DENOM_DECIMALS`: chain settings (defaults `core`, `ucore`, `TX`, `6`)
* `POM_PROOF_AMOUNT`: suggested self send amount in base units (default `1`)
* `POM_CODE_PREFIX`, `POM_CODE_LENGTH`: code shape (defaults `CCD` and `6`)
* `POM_CODE_TTL_SECONDS`, `POM_LATE_CHECK_SECONDS`: code lifetime and extra search time (defaults 300 and 3600)
* `POM_ACCEPT_REWARD_CLAIM`: also accept a reward claim carrying the code (default `true`)
* `POM_VERIFIED_TTL_SECONDS`: how long a verification stays valid (default `0`, no expiry)
* `POM_LIMIT_START_PER_IP`, `POM_LIMIT_START_GLOBAL`, `POM_LIMIT_STATUS_PER_IP`: rate limits (defaults 8 codes per visitor and 120 codes overall per 10 minutes, 40 status checks per visitor per minute). IPv6 visitors are grouped by their /64 network.

### Storage

`src/store.js` contains an in memory store. For production, pass any object with the same async methods backed by Redis, SQL, or a file, so pending codes, used transaction hashes and verifications survive restarts.

## Security at a glance

* Codes are random, single use, bound to one address, and expire after 5 minutes.
* A transaction only counts if its block time falls inside the code's window and its height is at or after the height recorded when the code was issued.
* Every accepted transaction hash is remembered, so a transaction cannot be replayed for a second verification.
* Requests are rate limited per visitor (IPv4 as is, IPv6 by /64) and by a process wide cap. There is no per wallet limit, so one person cannot lock out someone else's address.
* The verifier holds no keys and no funds for verification.
* `src/netguard.js` is a reusable SSRF guard (https only, host allowlist, public IP check, DNS pinning, hand followed redirects, size and time caps) for integrators who fetch NFT or other untrusted URLs. The verifier itself does not fetch those URLs.

See the security considerations in [SPEC.md](SPEC.md) for replay, front running, memo privacy, and phishing guidance.

## Attribution

Proof of Memo was created by **Marco Leon** for **Coreum DAO** (https://coreumcommunitydao.com).

* The code is open under the Apache License 2.0. You may use, modify, and redistribute it, including commercially.
* If you redistribute the code or a derivative, keep the [NOTICE](NOTICE) file, as the license asks.
* If you use Proof of Memo in your product, please credit the author and link to https://coreumcommunitydao.com, for example: "Wallet verification by Proof of Memo, created by Marco Leon for Coreum DAO."
* You are welcome to show the optional **"Verified with Proof of Memo"** badge on your verification screen, linked to https://coreumcommunitydao.com.

Thank you for helping people verify wallets without connecting them.

## License

Copyright 2026 Marco Leon.

Licensed under the Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
