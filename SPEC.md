# Proof of Memo Protocol Specification

Version 1.0 (draft)
Author: Marco Leon

## 1. Purpose

Proof of Memo lets a verifier confirm that a person controls a wallet address on the tx network without any wallet connection, without any website signature request, and without the verifier receiving funds. The proof is an ordinary transaction that the user sends from the address to itself, carrying a one time code in the memo field.

The key words MUST, MUST NOT, SHOULD, SHOULD NOT and MAY are used as described in RFC 2119.

## 2. Roles

* **User:** the person who controls the wallet address being verified.
* **Verifier:** the service that issues codes and checks the chain. It holds no user keys and receives no funds.
* **Chain:** the tx network, read through standard Cosmos SDK REST (LCD) endpoints.

## 3. Flow

1. The user submits an address.
2. The verifier validates the address (Section 4), applies rate limits (Section 9), reads the latest block height, and issues a pending code (Section 5).
3. The verifier returns the code, the expiry time, and the suggested transaction: amount 1 ucore (0.000001 TX), recipient equal to sender, memo equal to the code.
4. The user sends that transaction from their own wallet app.
5. The client polls the verifier for status. The verifier searches the chain (Section 6) and evaluates candidates (Section 7).
6. On a match, the verifier marks the code and the transaction hash as used (Section 8) and records the address as verified.

## 4. Address validation

The verifier MUST accept only valid bech32 addresses with the human readable part `core` whose decoded payload is 20 bytes (standard accounts) or 32 bytes (module and contract style accounts). Mixed case input MUST be rejected; input SHOULD be normalized to lower case.

## 5. Codes

### 5.1 Format

A code is the prefix `CCD` followed by 6 characters drawn uniformly at random, using a cryptographically secure generator, from this 31 character alphabet:

```
23456789ABCDEFGHJKMNPQRSTUVWXYZ
```

The alphabet omits 0, O, 1, I and L to avoid reading mistakes. Example: `CCD7F3K9Q`. Six characters give about 887 million possible codes per prefix. Implementations MAY use their own prefix; the prefix `CCD` identifies codes issued by Coreum DAO.

### 5.2 Memo matching

When comparing a memo with a code, the verifier MUST convert both to upper case and remove every character that is not A to Z or 0 to 9. The memo matches if the compacted memo contains the compacted code, and the compacted code is at least 9 characters long. This tolerates spaces, separators and lower case typing by the user.

### 5.3 Lifetime

* A code is valid for **5 minutes** from issue.
* The verifier MAY keep looking for a matching transaction for up to **60 minutes** after expiry, to allow for slow wallets or a user who stepped away. This grace period only extends the search; the transaction itself MUST still fall inside the code window (Section 7).
* After the grace period the pending record is discarded.

### 5.4 Concurrent codes

Issuing a new code for an address MUST NOT retire earlier unused codes for that address. Each code stays valid until it expires, is used, or is cancelled. This prevents an attacker from invalidating someone else's live code by requesting a new one for the same address. A client MAY cancel a pending code at any time.

### 5.5 Pending record

Each pending record holds: an opaque random identifier (at least 128 bits), the address, the code, the issue time, the expiry time, the block height at issue, and a used flag. The opaque identifier is given only to the client that requested the code and is the handle for status polling. If records are stored where they could be altered, implementations SHOULD protect them, for example with an HMAC tag computed with a server secret.

## 6. Chain query

To find candidates the verifier queries transactions by sender, starting just below the height recorded at issue:

```
GET /cosmos/tx/v1beta1/txs
    ?query=message.sender='<address>' AND tx.height>=<issueHeight minus 2> AND tx.height<=<issueHeight plus 299000>
    &order_by=ORDER_BY_DESC
    &pagination.limit=50
```

The latest height is read from `/cosmos/base/tendermint/v1beta1/blocks/latest`. Some public gateways require a bounded height range; because codes live only minutes, a range of 299,000 blocks always covers the window. Verifiers SHOULD configure several independent REST endpoints and fall back between them, SHOULD apply a short cache to identical queries, and SHOULD coalesce concurrent status checks for the same code into one query. Clients SHOULD poll about every 5 seconds.

## 7. Matching rules

A transaction proves ownership for a pending code only if all of the following hold:

1. The transaction succeeded (result code 0).
2. The memo matches the code (Section 5.2).
3. The block timestamp is no earlier than 15 seconds before the issue time and no later than the expiry time.
4. The block height is at least the height recorded at issue minus 2.
5. The transaction contains at least one accepted message signed by the address:
   * **Self send:** `/cosmos.bank.v1beta1.MsgSend` where both `from_address` and `to_address` equal the address. Any amount is acceptable (this is by design: the funds return to the sender); 1 ucore is suggested.
   * **Reward claim:** `/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward` where `delegator_address` equals the address.
6. The transaction hash has not been used before (Section 8).

Transactions sending funds to any other address MUST NOT be accepted as proof, so users are never taught to send funds to a third party.

## 8. Single use

On a successful match the verifier MUST, atomically:

* mark the pending code as used and record the transaction hash on it, and
* add the transaction hash to a used set.

A used code MUST NOT verify again, and a used transaction hash MUST NOT be accepted for any code. The reference implementation keeps used hashes for 400 days, far longer than any code window.

## 9. Rate limits

The reference implementation applies sliding window limits:

* Code requests: 8 per visitor and 120 across the process per 10 minutes. A visitor is one IPv4 address or one IPv6 /64 network (mapped IPv4 is unwrapped to the IPv4 address).
* Status polls: 40 per visitor per minute.

There is no per wallet limit: a per address cap would let anyone lock out a wallet by requesting codes for it. Verifiers SHOULD return HTTP 429 with a retry hint when a limit is hit. In memory limits reset when the process restarts; production stores SHOULD persist or share them if several processes run behind one service.

## 10. Verifier interface (reference)

The reference implementation exposes these JSON endpoints in its example server (base path configurable, default `/pom`):

* **Start** (`POST /pom/start`): takes `{ address }`. Returns an opaque `id`, the `code` (also as `memo`), `sendTo` (the same address), `issuedAt`, `expiresAt`, `ttlSeconds`, `lateCheckUntil`, and the suggested `amount` (`{ denom: "ucore", base: "1", display: "0.000001 TX" }`).
* **Status** (`GET /pom/status?id=`): returns `waiting` (with the expiry and a suggested next poll interval), `verified` (with the transaction hash, height, method `self_send` or `reward_claim`, and verification time), or a final error: `expired`, `used`, `replaced`, or `unknown_code`.
* **Cancel** (`POST /pom/cancel`): takes `{ id }` and retires the code.
* **Verified** (`GET /pom/verified?address=`): reports whether an address currently holds a verification.

After verification an implementation MAY issue its own session token or give the verification a lifetime. Token design is outside the core protocol.

## 11. Security considerations

### 11.1 Replay

A transaction found on chain cannot be reused: each code is single use, each accepted hash is stored in a used set, and the block time must fall inside the window of the specific code. An old transaction that happens to contain a similar memo fails the time and height checks.

### 11.2 Front running and copied codes

Codes are public once they appear on chain, and anyone watching the mempool or the verifier screen could copy a code into their own transaction. This gives an attacker nothing: the code is bound to one address, and only a transaction signed by that address counts. A copied code sent from a different wallet never matches.

### 11.3 Guessing

With about 887 million possible codes, a 5 minute lifetime, and visitor rate limits, guessing a code is impractical. Guessing also cannot help, because the attacker would still need to sign from the victim's address.

### 11.4 Memo privacy

Memos are permanent and public. The code reveals only that the address completed a verification at that time with a verifier using that prefix. Verifiers MUST NOT ask users to put any personal data, email, user name, or account identifier in the memo. Implementations that want to hide which verifier was used MAY use a neutral prefix, at the cost of easy recognition.

### 11.5 Address linkage

Verification links an address to whatever account or session the verifier creates. Verifiers SHOULD store only what they need, SHOULD NOT publish lists of verified addresses, and SHOULD let users verify without giving any other identity.

### 11.6 Phishing resistance

Proof of Memo exists so that users never need to connect a wallet or sign a website message. Verifiers MUST NOT combine it with wallet connection prompts, signature requests, or any transaction to a third party. User interfaces SHOULD state plainly: "You send to yourself. We will never ask you to connect your wallet or send funds to anyone else."

### 11.7 Funds

The proof transaction returns to the sender, so the only cost is the normal network fee. The verifier MUST NOT require any payment as part of verification.

### 11.8 Chain availability

If no REST endpoint can be reached, the verifier SHOULD report a temporary chain error and keep the code valid, rather than failing the user. The grace period in Section 5.3 covers short outages.

### 11.9 Server secret

Any secret used to protect stored records or issue tokens MUST be generated randomly, kept out of source control, and stored with restrictive file permissions.

## 12. Optional extension: returning device check

A verifier MAY let an already verified address confirm itself on a new device using the same mechanism: the verifier shows a challenge, the user sends a self send whose memo carries a reply code derived from that challenge, and the same window, single use, binding, and rate limit rules apply.

## 13. Attribution

Proof of Memo was created by Marco Leon for Coreum DAO (https://coreumcommunitydao.com). If you implement or use it, please credit the author and link to https://coreumcommunitydao.com. Implementations MAY display the optional "Verified with Proof of Memo" badge, linked to the same address.
