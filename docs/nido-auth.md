# Nido authentication

Heirs Ad Astra supports passwordless sign-in with current Nido **Stellar testnet** wallets. On the account page, select **Continue with Nido**, choose your wallet, and approve the sign-in message with its passkey. Your first sign-in creates a persistent player account; later sign-ins return to its tables and AI roster. No playtest enrollment code, client secret, or manually enrolled public key is needed. Recovery-key accounts remain a separate sign-in method; signing in with a wallet does not merge another account into it.

## Host setup

Nido is enabled by default. Set `APP_ORIGIN` to the exact externally reachable HTTPS origin (including a nonstandard port), for example the origin configured by `scripts/local-host.sh`. Localhost HTTP is supported for development. The server must reach `https://soroban-testnet.stellar.org`.

- `NIDO_AUTH=0` disables wallet sign-in and invalidates wallet sessions on their next API request.
- `NIDO_RPC_URL` optionally selects another trusted **HTTPS testnet RPC**. Its reported network passphrase is checked on every ownership lookup. This does not switch the wallet to another network.
- The wallet is always Nido's testnet wallet, `test.nido.fyi`. Every wallet URL comes from it: the connect page `https://test.nido.fyi/connect/`, each account's pages (sign, security, delegate-doc) at `https://<account>.test.nido.fyi/`, and the RP ID and origin that sign-in assertions must carry. The server publishes these URLs as `nido_wallet` in `GET /api/session`; the lab's "Manage your Nido wallet" link and the Heirs Ad Astra Testnet seat use them. Passkeys belong to one wallet host, so a wallet created on any other host (such as a Nido pull-request preview) cannot sign in here; create one at `test.nido.fyi`.
- `NIDO_WALLET_HOST` is retired. Remove it; a leftover value other than `test.nido.fyi` is ignored with a startup warning.
- `NIDO_SIGNERS_FILE` is retired. Remove it; startup rejects it with an explanation rather than silently continuing static-key authentication.

The Tailscale origin can stay private to your tailnet: the wallet returns through your browser, so Nido's servers do not need access to Heirs Ad Astra. Use the same browser throughout the redirect and return.

## Supported wallet authority

The server reads the wallet's deployed Wasm and stored `RuleSet` through Stellar RPC, plus `configuration()` for an active recovery freeze. It accepts an **admin rule with exactly one external P-256 passkey and nothing else asked of it**, using Nido's current Perch WebAuthn verifier: either the any-contract admin rule that new accounts get, or the self-admin rule of accounts from the 2026-12-07 factory. The rule must reach every function of the account and have no policy, condition, cap, grant, exact root, or last ledger. Multiple independent admin rules are supported. Scoped session keys, delegated signers, post-quantum (passkey and ML-DSA) and other multisig rules, attached policies, active recovery freezes, archived accounts, and unknown/older account implementations fail closed with an account-page explanation. Nido's message protocol supplies one primary-passkey assertion; it cannot prove a multisig quorum. This integration does not submit or authorize a blockchain transaction.

The pins match Nido's testnet deployment (Nido `main` at `ea6615f0`, 2026-12-22, `perch.TESTNET` in `packages/passkey-sdk/src/perch/deployment.ts`), which `test.nido.fyi` serves; checked against the live factory and accounts on 2026-12-31. Since Nido's 2026-10-26 mainnet switchover, `nido.fyi` is the mainnet wallet and is not used here.

- Account Wasm: `284d940a78f3affbd364c573b6ce8eb63ce074037c93326ff9ee398a1ed6efb6` (`perch-account` 0.7.0, deployed by factory `CCSQ6JH36KIIZ7IS6X5DK5OSPE6INPEUC7RI35FNNZ4JKVAGXQSG7REQ` since 2026-12-18) and `b7cbceb23296d8fb4ee06f1aa4fbf05ca2b92479019e498c2f610ecf2581215c` (Perch 8672ecc, factory `CCBKEFAW7MB7G7IRKZD4MM3HTRLXLFJO547VP76RCFCYX6BYJCSYJ3SZ`, 2026-12-07 to 2026-12-18)
- WebAuthn verifier: `CB5OHHMFCANLWLHXROFNUA2EBOBR6VCBIIT7YNQD6DM4TFVGBGEFFHTS` (`perch-webauthn-verifier@0.1.3`, pinned by both factories)
- Network: `Test SDF Network ; September 2015`

Wallets from earlier factories (account Wasm `2c976bfd…` and older) store no `RuleSet` and need a new wallet. New wallets on a device whose passkey supports PRF are post-quantum by default: their admin rule also asks for an ML-DSA signature, which Nido's message protocol cannot carry, so they cannot sign in here. Choose **Continue without it** at that setup step, or create the wallet on a device without PRF. A future Nido account upgrade requires reviewing and updating these pins and the decoder in `crates/server/src/nido_chain.rs`. An older wallet is not automatically upgraded by this app. A testnet reset may also require a new wallet; this integration is not a mainnet identity service.

## Authentication and session lifecycle

1. A five-minute random challenge is bound to an HttpOnly, SameSite=Lax browser cookie. Only its hash is stored. The original game/account destination is stored server-side and restricted to local game pages.
2. The wallet returns its address. Heirs Ad Astra validates its checksum and live authority before requesting a signature over the app origin, testnet network, address, nonce, and expiry.
3. Nido signs (the RP ID and origin are the account's wallet host, `<account>.test.nido.fyi` by default) `SHA-256("Nido signed message (v1):\n" || message)`. Heirs Ad Astra re-reads live wallet authority, checks the envelope, exact account origin and RP hash, WebAuthn challenge, user presence and verification, and P-256 signature. A public key supplied by the browser is never itself an identity authority.
4. Challenge consumption, persistent account creation, and session issuance are atomic. Replay, expiry, cancellation, and invalid proofs cannot issue a session. Errors return to the account UI; successful sign-in returns to the selected destination.
5. Accounts retain the existing `nido:<address>` IDs and display names. Sessions use the same 24-hour expiry, ten-session cap, logout, and revoke-other-sessions controls as recovery-key accounts.
6. Wallet sessions retain the verified public key and recheck live authority on API use after 60 seconds. Removed keys, recovery freezes, and unsupported upgrades invalidate the session. A network outage denies requests after the cached authorization expires; it never extends stale authority. Static-key-era sessions require fresh authentication. Other account types remain usable during RPC outages.

The RPC is a trust dependency. Responses, XDR decoding, parallel lookups, and elapsed lookup time are bounded. The server only calls `getNetwork`, `getLedgerEntries` (the account's instance and `RuleSet`, read together before and after the configuration read, which must agree), and a read-only `simulateTransaction` of `configuration()`; it never calls `sendTransaction`.

## Verification and protocol references

Automated tests cover signed assertions, browser binding, one-time challenges, persistent identity, session revocation, cancellation/expiry, redirect restrictions, network/code pins, ledger ordering, and rejection of insufficient authority. The mock RPC accepts only the three read-only methods and checks that simulations have no signatures or authorizations. A real passkey approval is still a user-operated end-to-end check.

Run the optional read-only smoke against a supported public wallet, for example `CB4ZNJBX3OQ6P3TJQ5Z5BX4GAX5FF75MKP6IV2DZ372H4N4BT7GZBUJB`:

```sh
NIDO_SMOKE_ACCOUNT=C... cargo test -p server live_account_lookup -- --ignored
```

Protocol inspected at Nido commit `27b044bc5546738c6e2c10d221414a37c86a2804`:

- [Message domain and challenge](https://github.com/nidohq/nido/blob/27b044bc5546738c6e2c10d221414a37c86a2804/packages/frontend/src/lib/messageSigning.ts)
- [Assertion envelope](https://github.com/nidohq/nido/blob/27b044bc5546738c6e2c10d221414a37c86a2804/packages/frontend/src/lib/walletSign.ts)
- [Redirect URLs](https://github.com/nidohq/nido/blob/27b044bc5546738c6e2c10d221414a37c86a2804/packages/stellar-wallets-kit-module/src/urls.ts)
- [Deployed contracts](https://github.com/nidohq/nido/blob/ea6615f0d541296a0d1fa035053a9397ca765432/packages/passkey-sdk/src/perch/deployment.ts) and [ownership-proof rule reading](https://github.com/nidohq/nido/blob/ea6615f0d541296a0d1fa035053a9397ca765432/packages/frontend/src/lib/registry/proofVerifier.ts)
- [Perch account rules](https://github.com/stellar-registry/perch/blob/7c635e8f9c29a63550817136023e20fb62de651f/crates/perch-smart-account/src/rules.rs) and [admin-rule invariants](https://github.com/stellar-registry/perch/blob/7c635e8f9c29a63550817136023e20fb62de651f/crates/perch-rule-eval/src/admin.rs)
