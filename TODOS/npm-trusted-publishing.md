# Publish to npm with trusted publishing (OIDC), not NPM_TOKEN

gate: event — human: owner adds a trusted publisher for chat-bet-parse on npmjs.com

The owner chose "Node 24 now, trusted publishing later" (2026-12-04). Node 24
landed in #27; this item is the later half.

`release.yml`'s publish job authenticates with the long-lived `NPM_TOKEN` repo
secret. npm trusted publishing replaces it with a short-lived OIDC credential
minted per run, so no publish token is stored anywhere.

## Prerequisites

- The owner adds a trusted publisher for this package on npmjs.com: repository
  `Scapeshift-Technology/chat-bet-parse`, workflow `release.yml`.
- npm >= 11.5.1 on the publish runner. The publish job already runs Node 24.x
  (since #27), which ships it.

## Then

1. Drop `NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}` from the publish job; keep
   `--provenance` and `id-token: write`.
2. Delete the `NPM_TOKEN` repository secret.
3. Amend `docs/decisions/2026-12-02-release-publishes-the-packed-tarball.md`
   (it holds the release pipeline's design and the token handling this
   changes).
