---
"chat-bet-parse": minor
---

`parseChatDetailed` tells a straight's default price and its money apart (calchas ADR-227 amendment 2026-12-07: a chat straight that states no price is agreed at the standard -110, and the caller labels it).

- **`priceSource` stays `default` when a straight's "@" is followed by its size (fix).** `YG Lakers @ 2.2k`, `YG Lakers -3 @ 1k` and a writein's `@ 2k` read the size from the price slot and apply the default -110, but the diagnostics reported `explicitAt` because the aggregate completion step read any "@" as a stated price. That step now applies only to a parlay or round robin, whose parser reads its one "@ price" without diagnostics; a straight's tokenizer records its own price source. An order's shape reason for such a bare moneyline reads "with default price" accordingly.
- **New `diagnostics.moneySource`** on a straight that carries money: `stated` when both amounts are written (`= $500 tw $1000`, `tp`), `price` when one or both are worked out from `bet.Price` (`= $500`, `= risk $500`, `= towin $500`), which is the default -110 when `priceSource` is `default`. Absent on an order with no size and on a parlay or round robin. `parseChat`'s result is unchanged.
