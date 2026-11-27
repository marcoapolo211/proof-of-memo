# Curl walkthrough

Start the example server (see the README quick start), then:

1. Request a code for your address.

```
curl -s -X POST http://127.0.0.1:8790/pom/start \
  -H 'content-type: application/json' \
  -d '{"address":"core1youraddressgoeshere"}'
```

The response contains an `id`, the `memo` code (for example `CCD7F3K9Q`), the `amount` (1 ucore, shown as 0.000001 TX), `sendTo` (your own address) and `expiresAt`. Codes are valid for 5 minutes by default (`POM_CODE_TTL_SECONDS=300`), so send the transaction soon after requesting the code.

2. In your own wallet app, send that amount from your address to the same address, with the code as the memo.

3. Poll the status with the `id` until it reports `verified`.

```
curl -s 'http://127.0.0.1:8790/pom/status?id=PASTE_ID_HERE'
```

Possible states: `waiting`, `verified`, or an error such as `expired`, `used`, `replaced` or `unknown_code`.

4. Optional: check an address later, or cancel a pending code.

```
curl -s 'http://127.0.0.1:8790/pom/verified?address=core1youraddressgoeshere'
curl -s -X POST http://127.0.0.1:8790/pom/cancel -H 'content-type: application/json' -d '{"id":"PASTE_ID_HERE"}'
```
