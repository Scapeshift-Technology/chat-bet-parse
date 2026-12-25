---
"chat-bet-parse": minor
---

**BREAKING (fail closed): a moneyline marker (`ML`, `+0`, `-0`) beside a line, a total or a prop throws `InvalidContractTypeError`.** Only a game total checked for it, so these parsed, wrongly:

- `IW LAA TT o3.5 ML @ -115` booked a team total on a team named "LAA ML" (also glued: `o3.5ML`, `o3.5 runsML`).
- `IW Pelicans ML -3 @ -110` booked a spread on a team named "Pelicans ML" (also glued: `ML-3`).
- `IW LAA TT o3.5 -0.0 @ -115` booked a team named "LAA -0.0": the zero line is a marker however it is spelled.
- `IW DET first team to score ML @ -170` booked a prop on a contestant named "DET first team to score ML".
- `IW LeBron points o25.5 ML @ -115` booked the prop and dropped the marker without a trace.

All of them now throw, as `IW mil under 4 ML` already did, and so does the priced pick'em spelling of each (`IW LAA TT o3.5 pk @ -115`), which reads as `ML`. A message that already threw another error for such a marker (`IW LAA TT o3.5 +0 @ -115`, an `InvalidTeamFormatError`) now throws `InvalidContractTypeError`. A moneyline keeps its marker, and so does a series (`Lakers 7-Game Series ML @ +120`): it has no line to contradict.
