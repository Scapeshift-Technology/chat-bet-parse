---
"chat-bet-parse": patch
---

A series bet's team is everything before the series length and `series`, validated like every other team (issue #9: `YG Yankees+105 series @ -120 = 1k` parsed as a Series fill with an empty `Team1`/`Contestant`, a contract that can never resolve downstream).

- The team capture is anchored at the start of the contract text, so an invalid prefix (`Yankees+105`) throws InvalidTeamFormatError instead of being skipped.
- A series bet with no team (`YG series @ -120 = 1k`) throws InvalidTeamFormatError ("Team name cannot be empty") instead of InvalidContractTypeError.
- Series teams go through the same `parseTeam` check as straight bets (letters, digits, spaces, `&-.'`, at most 50 characters), so a name with digits or an apostrophe is now kept whole rather than cut down to its trailing letters.
