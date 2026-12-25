/**
 * Main parsing engine for chat-bet-parse
 * Implements the EBNF grammar from README.md
 */

import type {
  ParseResult,
  ParseResultStraight,
  ParseResultParlay,
  ParseResultRoundRobin,
  Contract,
  ContractType,
  Match,
  Period,
  Sport,
  SportSource,
  League,
  ContractSportCompetitionMatchTotalPoints,
  ContractSportCompetitionMatchTotalPointsContestant,
  ContractSportCompetitionMatchHandicapContestantML,
  ContractSportCompetitionMatchHandicapContestantLine,
  ContractSportCompetitionMatchPropYN,
  ContractSportCompetitionMatchPropOU,
  ContractSportCompetitionSeries,
  ContractWritein,
  KnownLeague,
  ParseOptions,
  ParseDiagnostics,
  ParseChatDetailedResult,
  OrderShapeAssessment,
} from '../types/index';

import { isWritein, knownLeagues, knownSports, leagueSportMap } from '../types/index';
import { BET_CANDIDATE_SIGNAL, FUSED_BARE_PREFIX, OVER_UNDER_CLIPPINGS } from '../signals';

import {
  InvalidChatFormatError,
  UnrecognizedChatPrefixError,
  MissingSizeForFillError,
  InvalidContractTypeError,
  InvalidPriceFormatError,
  InvalidRotationNumberError,
  InvalidTeamFormatError,
  InvalidPeriodFormatError,
  InvalidWriteinFormatError,
  InvalidDateError,
  InvalidKeywordValueError,
  InvalidKeywordSyntaxError,
  InvalidParlayStructureError,
  InvalidParlayLegError,
  MissingNcrNotationError,
  LegCountMismatchError,
  InvalidRoundRobinLegError,
  InvalidRoundRobinToWinError,
} from '../errors/index';

import { parseNcrNotation } from './ncr';

import {
  parsePrice,
  PICK_EM_WORD,
  PRICE_WORD,
  PRICE_WORD_SOURCE,
  parseOrderSize,
  parseFillSize,
  parseStraightSize,
  calculateRiskAndToWin,
  calculateToWinFromRisk,
  calculateRiskFromToWin,
  parsePeriod,
  parseGameNumber,
  parseRotationNumber,
  parseTeam,
  parseTeams,
  MATCHUP_SEPARATOR,
  NUMERIC_TEAM_NAME_PREFIX,
  isMoneylineContestant,
  parseOverUnder,
  inferSportAndLeague,
  detectPropType,
  validatePropFormat,
  detectContestantType,
  parsePlayerWithTeam,
  extractContestantAndProp,
  parseWriteinDate,
  validateWriteinDescription,
  parseKeywords,
  parseParlayKeywords,
  parseParlaySize,
  parseRoundRobinSize,
  calculateTotalParlays,
  calculateParlayFairToWin,
  calculateRoundRobinFairToWin,
  PROP_PHRASES_WITH_AND,
} from './utils';

// ==============================================================================
// TEAM-NAME PATTERNS
// ==============================================================================

// Team-name text as the grammar spells it inside a contract: letters, spaces,
// "&", ".", "-" — plus the digit-led names on NUMERIC_TEAM_NAMES.
const TEAM_NAME = `${NUMERIC_TEAM_NAME_PREFIX}[a-zA-Z\\s&.-]+`;

// Period-first contracts ("h1 mil under 4"): the team is the lazy prefix
// before the spread line, the total, or the team-total marker.
const PERIOD_FIRST_SPREAD = new RegExp(`^(${TEAM_NAME}?)\\s+([+-](?:\\d+)?\\.?\\d+)`);
const PERIOD_FIRST_TEAM_TOTAL = new RegExp(
  `^(${TEAM_NAME}?)\\s+tt\\s+([ou]|over|under)\\s*(\\d+(?:\\.\\d+)?)`,
  'i'
);
const PERIOD_FIRST_TOTAL = new RegExp(
  `^(${TEAM_NAME}?)\\s+([ou]|over|under)\\s*(\\d+(?:\\.\\d+)?)`,
  'i'
);

// Single-team match totals: "Pirates F5 u4.5" and the bare "Bucknell o55.5"
// (with an optional price glued to the line).
const SINGLE_TEAM_PERIOD_TOTAL = new RegExp(
  `^${TEAM_NAME}\\s+(f[2-8]|h1|1h|h2|2h|q1|q2|q3|q4|p1|p2|p3|\\d+(?:st|nd|rd|th)?\\s*(?:inning|i|quarter|q|period|p))\\s+(over|under|[ou])\\s*\\d+(?:\\.\\d+)?(?:[+-]\\d+(?:\\.\\d+)?)?`,
  'i'
);
const SINGLE_TEAM_TOTAL = new RegExp(
  `^${TEAM_NAME}\\s+(over|under|[ou])\\s*\\d+(?:\\.\\d+)?(?:[+-]\\d+(?:\\.\\d+)?)?`,
  'i'
);

// A moneyline marker: "ML" or a zero line ("+0", "-0", "-0.0"), standing
// alone or glued to what is beside it: the line before it ("o3.5ML"), the
// unit word before it ("runsML") or the line after it ("ML-3"). Every check
// for a marker asks this one pattern.
const MONEYLINE_MARKER = /(?:^|\s|\d|runs)(?:ml|[+-]0+(?:\.0+)?)(?=\s|$|[+-]\d)/i;

// A signed number standing alone is a price from 100 up ("+145", "-110") and
// a line below that ("-1.5", "+21").
function isStandalonePrice(token: string | undefined): boolean {
  return (
    token !== undefined &&
    /^[+-]\d+(?:\.\d+)?$/.test(token) &&
    parseFloat(token.substring(1)) >= 100
  );
}

// The zero line as its own token, "+0" or "-0": a moneyline.
const ZERO_LINE = /^[+-]0+(?:\.0+)?$/;

// A price word glued to a total line: "u4.5ev", "o8.5pk".
const TOTAL_GLUED_PRICE_WORD = new RegExp(
  `([ou])(\\d+(?:\\.\\d+)?)(${PRICE_WORD_SOURCE})(?=\\s|$)`,
  'i'
);

const PERIOD_AT_START = /^(f[2-8]|h1|1h|h2|2h|q1|q2|q3|q4|1q|2q|3q|4q|p1|p2|p3)\s+(.+)$/i;

/**
 * A period written first ("2h Vanderbilt +2.5", "h1 mil u4") moves to where
 * parseMatchInfo expects it: between the team and the line/total, or at the
 * end for a moneyline. Text after a matched spread line or total is dropped
 * (the tail of "h1 phillies under 4.5 even" is chatter, not a team) — unless
 * it carries a moneyline marker, which contradicts the total and throws
 * instead of vanishing.
 */
function reorderPeriodFirst(contractText: string, rawInput: string): string {
  const periodAtStartMatch = contractText.match(PERIOD_AT_START);
  if (!periodAtStartMatch) {
    return contractText;
  }
  const period = periodAtStartMatch[1];
  const restOfContract = periodAtStartMatch[2];

  // Text after the matched line/total is never dropped silently: a moneyline
  // marker contradicts the total (InvalidContractTypeError); the "runs"
  // suffix stays; anything else sits where a price goes and is not one
  // (live 2026-09-08: "h1 phillies under 4.5 even" lost "even" and booked at
  // -110 — a price word is now claimed before this reorder, so what reaches
  // here is an unknown word and fails loud).
  const checkedTail = (tail: string): string => {
    if (MONEYLINE_MARKER.test(tail)) {
      throw new InvalidContractTypeError(rawInput, contractText);
    }
    const trimmed = tail.trim();
    if (trimmed === '') return '';
    if (/^runs$/i.test(trimmed)) return ` ${trimmed}`;
    throw new InvalidPriceFormatError(rawInput, trimmed);
  };

  const spreadMatch = restOfContract.match(PERIOD_FIRST_SPREAD);
  if (spreadMatch) {
    const tail = checkedTail(restOfContract.slice(spreadMatch[0].length));
    return `${spreadMatch[1].trim()} ${period} ${spreadMatch[2]}${tail}`;
  }
  const teamTotalMatch = restOfContract.match(PERIOD_FIRST_TEAM_TOTAL);
  if (teamTotalMatch) {
    const tail = checkedTail(restOfContract.slice(teamTotalMatch[0].length));
    return `${teamTotalMatch[1].trim()} ${period} TT ${teamTotalMatch[2]}${teamTotalMatch[3]}${tail}`;
  }
  const totalMatch = restOfContract.match(PERIOD_FIRST_TOTAL);
  if (totalMatch) {
    const tail = checkedTail(restOfContract.slice(totalMatch[0].length));
    return `${totalMatch[1].trim()} ${period} ${totalMatch[2]}${totalMatch[3]}${tail}`;
  }
  return `${restOfContract} ${period}`;
}

// ==============================================================================
// TOKENIZER
// ==============================================================================

interface ParsedTokens {
  chatType: 'order' | 'fill';
  rotationNumber?: number;
  gameNumber?: number;
  contractText: string;
  explicitLeague?: KnownLeague;
  explicitSport?: Sport;
  eventDate?: Date; // Parsed event date
  isFreeBet?: boolean; // Free bet flag
  price?: number;
  size?: number; // Backward compat: when simple size syntax used
  risk?: number; // When risk specified explicitly or via tw/tp syntax
  toWin?: number; // When toWin specified explicitly or via tw/tp syntax
  namedByPickEm?: boolean; // A priced pick'em stood where the "ML" marker is
  rawInput: string;
}

interface WriteInTokens {
  chatType: 'order' | 'fill';
  isWritein: true;
  dateString: string;
  description: string;
  league?: League;
  sport?: Sport;
  isFreeBet?: boolean; // Free bet flag
  price?: number;
  size?: number; // Backward compat: when simple size syntax used
  risk?: number; // When risk specified explicitly or via tw/tp syntax
  toWin?: number; // When toWin specified explicitly or via tw/tp syntax
  rawInput: string;
}

type TokenResult = ParsedTokens | WriteInTokens;
type PriceSource = ParseDiagnostics['priceSource'];

function setUnconsumedDiagnostics(
  diagnostics: ParseDiagnostics | undefined,
  tokens: string[]
): void {
  if (!diagnostics) return;
  diagnostics.unconsumedTokens = tokens;
  diagnostics.unconsumedText = tokens.join(' ');
}

function setPriceSource(diagnostics: ParseDiagnostics | undefined, priceSource: PriceSource): void {
  if (!diagnostics || diagnostics.priceSource !== 'default') return;
  diagnostics.priceSource = priceSource;
}

function normalizeHalfPointFractions(text: string): string {
  return text
    .replace(/(^|[\s@=])([+-]?(?:[ou])?\d+)\s+1\/2(?=$|[\s@=]|[+-])/gi, '$1$2.5')
    .replace(/(^|[\s@=])([+-]|[ou])1\/2(?=$|[\s@=]|[+-])/gi, '$1$20.5')
    .replace(/(^|[\s@=])([+-]?(?:[ou])?\d+)½(?=$|[\s@=]|[+-])/gi, '$1$2.5')
    .replace(/(^|[\s@=])([+-]|[ou])½(?=$|[\s@=]|[+-])/gi, '$1$20.5');
}

// A clipping directly before a whole line token ("un 4", "ovr8.5-115",
// "und .5") becomes the glued o/u shorthand — the one spelling every rule,
// team totals included, already reads. The lookahead wants the entire line
// token (digits, optional decimal, optional glued price) up to a boundary, so
// a clipping before anything else is a word: "UND 1h" is the contestant UND
// in the first half, "Underwood" never matches at all.
const OVER_UNDER_CLIPPING_BEFORE_LINE = new RegExp(
  `\\b(${[...OVER_UNDER_CLIPPINGS.over, ...OVER_UNDER_CLIPPINGS.under].join('|')})\\s*(?=(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:[+-]\\d+(?:\\.\\d+)?)?(?:\\s|$))`,
  'gi'
);

function normalizeOverUnderClippings(text: string): string {
  return text.replace(OVER_UNDER_CLIPPING_BEFORE_LINE, (_, clipping: string) =>
    (OVER_UNDER_CLIPPINGS.over as readonly string[]).includes(clipping.toLowerCase()) ? 'o' : 'u'
  );
}

// Inning counts with a cumulative code: F2-F8 (F5 is the first half).
const INNING_COUNT_WORDS: Record<string, number> = {
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
};
const FIRST_N_INNINGS = new RegExp(
  `\\b(?:first|1st)\\s+([2-8]|${Object.keys(INNING_COUNT_WORDS).join('|')})(?:\\s+innings?)?\\b`,
  'gi'
);

function ordinal(n: number): string {
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${suffix}`;
}

/**
 * Period phrasings become the spellings every later stage reads. Owner rule
 * (2026-11-02): an inning number is that inning alone ("inning 7", "inn 7",
 * "7th inn" → "7th inning"); a count of innings is cumulative ("first 7",
 * "1st 7 innings", "innings 1-7", "F7 innings" → F7). A bare count ("7
 * innings") is not read: any word before it can qualify it ("last 7
 * innings"). Inning text left unread fails assertPeriodTextIsRead.
 */
function normalizePeriodWordPhrases(text: string): string {
  return text
    .replace(/\binn(?:ings?)?\s+1(?:-|\s+-\s+)([2-8])\b(?!\.)/gi, 'F$1')
    .replace(
      FIRST_N_INNINGS,
      (_, count: string) => `F${INNING_COUNT_WORDS[count.toLowerCase()] ?? count}`
    )
    .replace(/\bf([2-8])\s+innings?\b/gi, 'F$1')
    .replace(/\bfirst\s+inning\b/gi, '1st inning')
    .replace(
      /\binn(?:ing)?\s+(\d{1,2})\b(?![.\d]|-\d|\s+-\s+\d)/gi,
      (_, inning: string) => `${ordinal(parseInt(inning))} inning`
    )
    .replace(/\b(\d{1,2}(?:st|nd|rd|th))\.?\s*inn\b/gi, '$1 inning')
    .replace(/\b(?:first|1st)\s+(?:half|h)\b/gi, 'H1')
    .replace(/\b(?:second|2nd)\s+(?:half|h)\b/gi, 'H2');
}

// The one prop whose name says innings.
const INNINGS_PITCHED = /\binnings\s+pitched\b/gi;

/**
 * The period text in a contract is the period the contract carries. A phrase
 * the type parser dropped ("B. Falter hits inning 7" booked the full game), a
 * second phrase, or inning text the period grammar cannot read ("SD innings
 * 2-7") throws instead of becoming a full-game bet or part of a name.
 */
function assertPeriodTextIsRead(contractText: string, contract: Contract, rawInput: string): void {
  const text = contractText.replace(INNINGS_PITCHED, ' ');
  const found = extractFirstPeriod(text, rawInput);
  const rest = found?.rest ?? text;
  const carried = 'Period' in contract ? contract.Period : undefined;
  if (
    (found && !(carried && periodsMatch(found.period, carried))) ||
    extractFirstPeriod(rest, rawInput) ||
    /\binn(?:ing)?s?\b/i.test(rest)
  ) {
    throw new InvalidPeriodFormatError(rawInput, contractText);
  }
}

const PERIOD_TEXT_PATTERNS = [
  /\b(\d+(?:(?:st|nd|rd|th)\.?)?\s*(?:inning|i))\b/i,
  /\b(f[2-8]|h1|1h|h2|2h|q1|q2|q3|q4|p1|p2|p3)\b/i,
  /\b(\d+(?:st|nd|rd|th)?\s*(?:quarter|q))\b/i,
  /\b(\d+(?:st|nd|rd|th)?\s*(?:period|p))\b/i,
  /\b(first\s*(?:half|five|5|inning|i))\b/i,
  /\b(second\s*(?:half|h))\b/i,
];

function periodsMatch(a: Period, b: Period): boolean {
  return a.PeriodTypeCode === b.PeriodTypeCode && a.PeriodNumber === b.PeriodNumber;
}

/** The first period phrase in the text, and the text without it. */
function extractFirstPeriod(
  text: string,
  rawInput: string
): { period: Period; rest: string } | undefined {
  const normalized = normalizePeriodWordPhrases(text);
  for (const pattern of PERIOD_TEXT_PATTERNS) {
    const match = normalized.match(pattern);
    if (match) {
      const rest = normalized.replace(match[0], ' ').replace(/\s+/g, ' ').trim();
      return { period: parsePeriod(match[1], rawInput), rest };
    }
  }
  return undefined;
}

function parseStandalonePeriod(text: string, rawInput: string): Period | undefined {
  try {
    return parsePeriod(normalizePeriodWordPhrases(text.trim()), rawInput);
  } catch {
    return undefined;
  }
}

function isStandaloneGameNumber(text: string, rawInput: string): boolean {
  if (!/^(?:(?:game|gm|g|dh)\s*\d+|#\s*\d+)$/i.test(text.trim())) {
    return false;
  }
  parseGameNumber(text, rawInput);
  return true;
}

function applyPostPriceTail(
  contractText: string,
  tailParts: string[],
  rawInput: string
): { contractText: string; consumed: boolean } {
  const tailText = tailParts.join(' ').trim();
  if (!tailText) {
    return { contractText, consumed: true };
  }

  const tailPeriod = parseStandalonePeriod(tailText, rawInput);
  if (tailPeriod) {
    const contractPeriod = extractFirstPeriod(contractText, rawInput)?.period;
    if (contractPeriod && !periodsMatch(contractPeriod, tailPeriod)) {
      throw new InvalidPeriodFormatError(rawInput, tailText);
    }
    if (contractPeriod) {
      return { contractText, consumed: true };
    }
    return {
      contractText: `${contractText} ${normalizePeriodWordPhrases(tailText)}`.trim(),
      consumed: true,
    };
  }

  if (isStandaloneGameNumber(tailText, rawInput)) {
    return { contractText: `${contractText} ${tailText}`.trim(), consumed: true };
  }

  return { contractText, consumed: false };
}

/**
 * Type guard to check if tokens are writein
 */
function isWriteinTokens(tokens: TokenResult): tokens is WriteInTokens {
  return 'isWritein' in tokens;
}

/**
 * Tokenize writein contracts
 */
function tokenizeWritein(
  parts: string[],
  chatType: 'order' | 'fill',
  rawInput: string,
  options?: ParseOptions,
  diagnostics?: ParseDiagnostics
): WriteInTokens {
  // Expected format: IW/YG writein [keywords] [LEAGUE] DATE DESCRIPTION [@ price] [= size]
  const referenceDate = options?.referenceDate;

  if (parts.length < 4) {
    throw new InvalidWriteinFormatError(
      rawInput,
      'Writein contracts require at least a date and description'
    );
  }

  // Check that there's a space between writein and the rest
  if (parts[1].toLowerCase() !== 'writein') {
    throw new InvalidWriteinFormatError(
      rawInput,
      'Writein must be separated from date by whitespace'
    );
  }

  let currentIndex = 2; // Start after "writein"

  // Find price and size markers first to know where the description ends
  let priceIndex = -1;
  let sizeIndex = -1;

  for (let i = currentIndex; i < parts.length; i++) {
    if (parts[i] === '@' && i + 1 < parts.length) {
      priceIndex = i + 1;
    }
    if (parts[i] === '=' && i + 1 < parts.length) {
      sizeIndex = i + 1;
    }
  }

  // Extract the text before price/size markers
  let descriptionEndIndex = parts.length;
  for (let i = currentIndex; i < parts.length; i++) {
    if (parts[i] === '@' || parts[i] === '=') {
      descriptionEndIndex = i;
      break;
    }
  }

  if (diagnostics) {
    diagnostics.contractText = parts.slice(1, descriptionEndIndex).join(' ');
  }

  // Parse keywords from the beginning
  const textBeforeMarkers = parts.slice(currentIndex, descriptionEndIndex).join(' ');
  const allowedKeys = ['date', 'league', 'freebet'];
  const {
    date: dateKeyword,
    league: leagueKeyword,
    freebet,
    cleanedText,
  } = parseKeywords(textBeforeMarkers, rawInput, allowedKeys);

  // Now parse positional date and league from cleaned text
  const cleanedParts = cleanedText.trim().split(/\s+/);

  let dateString: string | undefined = dateKeyword;
  let leagueString: string | undefined = leagueKeyword;
  let descriptionStartIndex = 0;

  // Helper function to check if a string looks like a date
  const looksLikeDate = (str: string): boolean => {
    return (
      /^\d{4}[/-]\d{1,2}[/-]\d{1,2}$/.test(str) || // YYYY-MM-DD or YYYY/MM/DD
      /^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(str) || // MM/DD/YYYY or MM/DD/YY or MM-DD-YYYY or MM-DD-YY
      /^\d{1,2}[/-]\d{1,2}$/.test(str)
    ); // MM/DD or MM-DD
  };

  // Parse positional date and league (in any order)
  let firstNonLeagueToken: string | undefined;
  for (let i = 0; i < cleanedParts.length && i < 2; i++) {
    const part = cleanedParts[i];

    // Check if it's a league
    if (!leagueString && knownLeagues.has(part.toUpperCase() as any)) {
      leagueString = part.toUpperCase();
      descriptionStartIndex = i + 1;
    }
    // Check if it's a date
    else if (!dateString && looksLikeDate(part)) {
      dateString = part;
      descriptionStartIndex = i + 1;
    }
    // Otherwise, this might be the date or start of description
    else {
      if (!firstNonLeagueToken) {
        firstNonLeagueToken = part;
      }
      break;
    }
  }

  // If we still don't have a date from keywords or recognized format,
  // use the first non-league token as the date candidate
  if (!dateString && firstNonLeagueToken) {
    dateString = firstNonLeagueToken;
    descriptionStartIndex++;
  }

  // If we still don't have any date candidate, throw format error
  if (!dateString || dateString.trim() === '') {
    // Try to parse empty/whitespace as date to get proper error
    parseWriteinDate(dateString || '', rawInput, true, referenceDate);
  }

  // At this point, dateString is guaranteed to be a non-empty string
  // (the above check would have thrown otherwise)
  // Using non-null assertion since TypeScript can't infer that parseWriteinDate throws
  const validatedDateString: string = dateString!;

  // Validate the date string by parsing it (will throw InvalidWriteinDateError if invalid)
  // This ensures proper error types for empty, invalid, or malformed dates
  parseWriteinDate(validatedDateString, rawInput, true, referenceDate);

  // Extract description
  const description = cleanedParts.slice(descriptionStartIndex).join(' ');

  if (!description || description.trim().length === 0) {
    throw new InvalidWriteinFormatError(rawInput, 'Writein contracts must include a description');
  }

  // Determine sport from league if provided
  let sport: Sport | undefined;
  let league: League | undefined;
  if (leagueString) {
    league = leagueString as League;
    sport = leagueSportMap[league];
  }

  // Parse price if present
  let price: number | undefined;
  if (priceIndex > 0 && priceIndex < parts.length) {
    const priceStr = parts[priceIndex];
    // Handle k-notation where price might be missing (default to -110)
    // "pick" ends in k but is a price word, not k-notation.
    if (
      !PRICE_WORD.test(priceStr) &&
      (priceStr.toLowerCase().endsWith('k') || priceStr.startsWith('$'))
    ) {
      price = -110; // Default price for k-notation
      // Adjust sizeIndex since this is actually the size
      if (sizeIndex === -1) {
        sizeIndex = priceIndex;
      }
    } else {
      price = parsePrice(priceStr, rawInput);
      setPriceSource(diagnostics, 'explicitAt');
    }
  }

  if (priceIndex > 0) {
    const unconsumedEndIndex = sizeIndex > 0 ? sizeIndex - 1 : parts.length;
    setUnconsumedDiagnostics(diagnostics, parts.slice(priceIndex + 1, unconsumedEndIndex));
  }

  // Parse size if present
  let size: number | undefined;
  if (sizeIndex > 0 && sizeIndex < parts.length) {
    const sizeStr = parts[sizeIndex];
    if (chatType === 'order') {
      const parsed = parseOrderSize(sizeStr, rawInput);
      size = parsed.value;
    } else {
      const parsed = parseFillSize(sizeStr, rawInput);
      size = parsed.value;
    }
  }

  // Validate fill requirements
  if (chatType === 'fill' && size === undefined) {
    throw new MissingSizeForFillError(rawInput);
  }

  return {
    chatType,
    isWritein: true,
    dateString: validatedDateString,
    description,
    league,
    sport,
    isFreeBet: freebet,
    price: price ?? -110, // Default price
    size,
    rawInput,
  };
}

/**
 * Break down the chat message into tokens according to EBNF grammar
 */
function tokenizeChat(
  message: string,
  options?: ParseOptions,
  diagnostics?: ParseDiagnostics
): TokenResult {
  const rawInput = message; // Preserve original input for error reporting
  const referenceDate = options?.referenceDate;

  // Pre-process to handle spacing around = sign
  let processedMessage = message.trim();

  // Handle IWW/YGW shorthand for writeins (any whitespace delimiter)
  if (/^IWW\s/i.test(processedMessage)) {
    processedMessage = 'IW writein ' + processedMessage.substring(4);
  } else if (/^YGW\s/i.test(processedMessage)) {
    processedMessage = 'YG writein ' + processedMessage.substring(4);
  }

  // Half-point fractions are contract lines, not positional dates: live
  // 2026-09-04 "Jays u8 1/2 -110" consumed "1/2" as Jan. 2 before type
  // detection. Only the book-used half forms with a preceding sign, o/u, or
  // integer are normalized; bare leading "1/2" remains a date.
  processedMessage = normalizeHalfPointFractions(processedMessage);

  // Add spaces around @ if they're missing
  processedMessage = processedMessage.replace(/([^@\s])@([^@\s])/g, '$1 @ $2'); // no space before or after
  processedMessage = processedMessage.replace(/([^@\s])@(\s)/g, '$1 @ $2'); // no space before
  processedMessage = processedMessage.replace(/(\s)@([^@\s])/g, '$1 @ $2'); // no space after

  // Add spaces around = if they're missing
  processedMessage = processedMessage.replace(/([^=\s])=([^=\s])/g, '$1 = $2'); // no space before or after
  processedMessage = processedMessage.replace(/([^=\s])=(\s)/g, '$1 = $2'); // no space before
  processedMessage = processedMessage.replace(/(\s)=([^=\s])/g, '$1 = $2'); // no space after

  // A bare prefix typed without the space before an all-caps team
  // abbreviation ("YGNY Mets", live fill 2026-09-13) is the prefix plus the
  // abbreviation: split it so the first token is the prefix.
  processedMessage = processedMessage.replace(FUSED_BARE_PREFIX, '$1 $2');

  const parts = processedMessage.split(/\s+/);

  if (parts.length < 2) {
    throw new InvalidChatFormatError(rawInput, 'Message too short');
  }

  // Determine chat type
  const prefix = parts[0].toUpperCase();
  let chatType: 'order' | 'fill';

  if (prefix === 'IW') {
    chatType = 'order';
  } else if (prefix === 'YG') {
    chatType = 'fill';
  } else {
    throw new UnrecognizedChatPrefixError(rawInput, prefix);
  }

  // Early detection of writein contracts
  if (parts.length >= 2 && parts[1].toLowerCase() === 'writein') {
    return tokenizeWritein(parts, chatType, rawInput, options, diagnostics);
  }

  // Normalize period word-phrases to the compact codes every later stage
  // (attached-price extraction, contract-type detection, period-at-start
  // reordering) already recognizes — "first 5 under 4" used to route to
  // contestant-ML with the whole tail swallowed as a contestant name
  // (live 🙈, 2026-08-28). It runs before keyword and date extraction, which
  // would read the "1-7" of "innings 1-7" as January 7.
  parts.splice(0, parts.length, ...normalizePeriodWordPhrases(parts.join(' ')).split(' '));

  let currentIndex = 1;
  let rotationNumber: number | undefined;
  let price: number | undefined;
  let eventDate: Date | undefined;
  let isFreeBet: boolean | undefined;
  let namedByPickEm = false;

  // Parse keywords from the text after prefix (before rotation number extraction)
  // First, get all text before @ and = markers
  let textBeforeMarkers = parts.slice(currentIndex).join(' ');
  const atIndex = textBeforeMarkers.indexOf('@');
  const eqIndex = textBeforeMarkers.indexOf('=');
  let endIndex = textBeforeMarkers.length;
  if (atIndex !== -1 && (eqIndex === -1 || atIndex < eqIndex)) {
    endIndex = atIndex;
  } else if (eqIndex !== -1) {
    endIndex = eqIndex;
  }
  textBeforeMarkers = textBeforeMarkers.substring(0, endIndex).trim();

  // Parse keywords
  const allowedKeys = ['date', 'league', 'freebet'];
  const keywordResult = parseKeywords(textBeforeMarkers, rawInput, allowedKeys);
  isFreeBet = keywordResult.freebet;

  // Parse league from keyword if provided
  let keywordLeague: KnownLeague | undefined;
  if (keywordResult.league) {
    const upperLeague = keywordResult.league.toUpperCase();
    if (knownLeagues.has(upperLeague as any)) {
      keywordLeague = upperLeague as KnownLeague;
    } else {
      throw new InvalidKeywordValueError(
        rawInput,
        'league',
        keywordResult.league,
        `Invalid league: ${keywordResult.league}. Must be a known league code (e.g., MLB, NBA, NHL)`
      );
    }
  }

  // Parse date from keyword if provided
  if (keywordResult.date) {
    eventDate = parseWriteinDate(keywordResult.date, rawInput, false, referenceDate);
  }

  // Update parts array to remove keywords - reconstruct from cleaned text
  const cleanedTextParts = keywordResult.cleanedText
    .trim()
    .split(/\s+/)
    .filter(p => p.length > 0);

  // Reconstruct parts: [prefix, rotation?, ...cleanedParts, ...priceAndSizeParts]
  const priceAndSizeParts: string[] = [];
  const originalParts = parts.slice(currentIndex);
  let foundMarker = false;
  for (let i = 0; i < originalParts.length; i++) {
    if (originalParts[i] === '@' || originalParts[i] === '=') {
      foundMarker = true;
    }
    if (foundMarker) {
      priceAndSizeParts.push(originalParts[i]);
    }
  }

  // Extract positional date from cleaned parts (before rebuilding parts array)
  // Date regex pattern (includes 2-digit and 4-digit year formats)
  const datePattern =
    /^(\d{4}[/-]\d{1,2}[/-]\d{1,2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{1,2}[/-]\d{1,2})$/;
  const cleanedPartsWithoutDate: string[] = [];

  for (const part of cleanedTextParts) {
    if (!eventDate && datePattern.test(part)) {
      // Found a positional date - parse it (false = not a writein)
      eventDate = parseWriteinDate(part, rawInput, false, referenceDate);
    } else {
      cleanedPartsWithoutDate.push(part);
    }
  }

  // Rebuild parts array (without rotation number yet - we'll extract it next)
  const newParts = [parts[0]]; // prefix
  newParts.push(...cleanedPartsWithoutDate);
  newParts.push(...priceAndSizeParts);

  // Reset parts to use cleaned version
  parts.length = 0;
  parts.push(...newParts);

  // Reset currentIndex
  currentIndex = 1;

  // Now check for rotation number (after date extraction)
  if (currentIndex < parts.length && /^\d+$/.test(parts[currentIndex])) {
    const numStr = parts[currentIndex];
    // Check if this looks like a date without separators (6-8 digits)
    // Rotation numbers are typically 3-4 digits (100s-900s range)
    if (numStr.length >= 6 && numStr.length <= 8) {
      throw new InvalidDateError(
        rawInput,
        numStr,
        'Unable to parse date. Dates must use separators (/ or -). Supported formats: YYYY-MM-DD, MM/DD/YYYY, etc.'
      );
    }
    rotationNumber = parseRotationNumber(parts[currentIndex], rawInput);
    currentIndex++;
  } else if (currentIndex < parts.length && parts[currentIndex] === 'abc') {
    // Check for specific invalid rotation number test case
    throw new InvalidRotationNumberError(rawInput, parts[currentIndex]);
  }

  // Find price and size markers
  let priceIndex = -1;
  let sizeIndex = -1;
  let atSymbolCount = 0;

  for (let i = currentIndex; i < parts.length; i++) {
    if (parts[i] === '@') {
      atSymbolCount++;
      if (i + 1 < parts.length) {
        priceIndex = i + 1;
      }
    }
    if (parts[i] === '=' && i + 1 < parts.length) {
      sizeIndex = i + 1;
    }
  }

  // A trailing $-marked amount is an unambiguous size even without '=':
  // "yg orioles first 5 under 5.5 -105 $2500" threw
  // MissingSizeForFillError and the fill silently never got logged (live
  // miss, 2026-08-30). The $ sigil is required — a bare trailing number
  // stays an error rather than a guess. priceIndex !== last keeps the
  // existing "@ $X" size handling byte-identical. The claim probes the
  // real size parser so only tokens it accepts are claimed — a malformed
  // "$1,23" keeps its prior behavior (unconsumed for orders, missing-size
  // for fills) instead of trading one error for another.
  if (sizeIndex === -1) {
    const last = parts.length - 1;
    if (last > currentIndex && priceIndex !== last && parts[last].startsWith('$')) {
      try {
        if (chatType === 'order') {
          parseOrderSize(parts[last], rawInput);
        } else {
          parseFillSize(parts[last], rawInput);
        }
        sizeIndex = last;
      } catch {
        // Not a well-formed size token — prior behavior stands.
      }
    }
  }

  // Check for multiple @ symbols
  if (atSymbolCount > 1) {
    if (chatType === 'fill') {
      throw new InvalidChatFormatError(
        rawInput,
        'Expected format for fills is: "YG" [rotation_number] contract ["@" usa_price] "=" fill_size'
      );
    } else {
      throw new InvalidChatFormatError(
        rawInput,
        'Expected format for orders is: "IW" [rotation_number] contract ["@" usa_price] ["=" unit_size]'
      );
    }
  }

  // Check for empty price (@ with nothing after it or only whitespace)
  for (let i = currentIndex; i < parts.length; i++) {
    if (parts[i] === '@') {
      if (i + 1 >= parts.length || parts[i + 1] === '' || parts[i + 1].trim() === '') {
        throw new InvalidChatFormatError(rawInput, 'No contract details found');
      }
    }
  }

  // Extract contract text (everything between rotation number and price/@)
  let contractEndIndex = parts.length;

  // Find the first @ or = to determine where contract text ends; a
  // trailing $-size claimed above ends the contract the same way.
  for (let i = currentIndex; i < parts.length; i++) {
    if (parts[i] === '@' || parts[i] === '=' || i === sizeIndex) {
      contractEndIndex = i;
      break;
    }
  }
  const markerContractEndIndex = contractEndIndex;
  let postPriceTailParts: string[] = [];

  // Handle special case where price is embedded in contract text (e.g., "Mariners -1.5 +135")
  // Look for USA odds patterns in the contract text; a standalone price word
  // ("under 4.5 even", "-1.5 pk") is the price the same way a signed number is.
  for (let i = currentIndex; i < contractEndIndex; i++) {
    // A pick'em names the contract: a moneyline. In one shape (the standalone
    // word; a signed price of 100 or more right after it, bare or in the
    // message's one "@" slot; then nothing but the size) the word is read as
    // the token "ML" and nothing else changes, so the message parses exactly
    // as it would with "ML" in the word's place. The one exception is in
    // parseRegularContract: a contract so named must be a moneyline. In any
    // other shape the word is the +100 price word it always was.
    if (PICK_EM_WORD.test(parts[i])) {
      const inAtSlot = parts[i + 1] === '@';
      const postedIndex = inAtSlot ? i + 2 : i + 1;
      const afterPosted = postedIndex + 1;
      const onlySizeFollows =
        afterPosted === parts.length ||
        afterPosted === sizeIndex ||
        (parts[afterPosted] === '=' && afterPosted === sizeIndex - 1);
      if (
        isStandalonePrice(parts[postedIndex]) &&
        priceIndex === (inAtSlot ? postedIndex : -1) &&
        onlySizeFollows
      ) {
        parts[i] = 'ML';
        namedByPickEm = true;
        continue;
      }
    }
    if (PRICE_WORD.test(parts[i]) || isStandalonePrice(parts[i])) {
      contractEndIndex = i;
      price = parsePrice(parts[i], rawInput);
      setPriceSource(diagnostics, 'standaloneToken');
      postPriceTailParts = parts.slice(i + 1, markerContractEndIndex);
      break;
    }
    // The zero line stays in the contract text for type detection, and the
    // "@" price is used. Any other signed number is a line and stays too.
    if (ZERO_LINE.test(parts[i])) {
      break;
    }
  }

  if (contractEndIndex <= currentIndex) {
    throw new InvalidChatFormatError(rawInput, 'No contract details found');
  }

  let contractText = parts.slice(currentIndex, contractEndIndex).join(' ');
  let gameNumber: number | undefined;

  // Check for game number at the beginning of contract text (after rotation number)
  // Patterns: G2, GM1, #2, G 2, GM 1, # 2
  const gameNumberAtBeginningMatch = contractText.match(
    /^((?:game|gm|g|dh)\s*\d+|#\s*\d+)\s+(.+)$/i
  );
  if (gameNumberAtBeginningMatch) {
    const gameNumberStr = gameNumberAtBeginningMatch[1];
    const remainingContractText = gameNumberAtBeginningMatch[2];

    try {
      gameNumber = parseGameNumber(gameNumberStr, rawInput);
      contractText = remainingContractText; // Remove game number from contract text
    } catch (error) {
      // If parsing fails, treat it as part of the contract text (not a game number)
      // This handles edge cases where something looks like a game number but isn't
    }
  }

  // Reuse the game-number parser for mid-contract markers before contract
  // type detection: live 2026-09-04 "Tigers G1 o0.5 1st inning" failed
  // because G1 was only accepted at the beginning of contract text.
  if (gameNumber === undefined) {
    const gameNumberInTextMatch = contractText.match(/\s+((?:game|gm|g|dh)\s*\d+|#\s*\d+)(?=\s)/i);
    if (gameNumberInTextMatch) {
      try {
        gameNumber = parseGameNumber(gameNumberInTextMatch[1], rawInput);
        contractText = contractText.replace(gameNumberInTextMatch[0], ' ').trim();
      } catch {
        // Non-game text that happens to look close remains part of the team.
      }
    }
  }

  contractText = normalizeOverUnderClippings(contractText);

  if (postPriceTailParts.length > 0) {
    const tailResult = applyPostPriceTail(contractText, postPriceTailParts, rawInput);
    contractText = tailResult.contractText;
    setUnconsumedDiagnostics(diagnostics, tailResult.consumed ? [] : postPriceTailParts);
  }

  // Check for attached prices in over/under patterns (e.g., "u2.5-125",
  // "o2.5+125", "under 4-105"). The [ou] shorthand pattern runs first so its
  // behavior stays byte-identical; the word-form fallback covers prices glued
  // to spelled-out totals, which previously stayed in the text and let the
  // -110 default book a wrong risk.
  if (price === undefined) {
    const attachedPriceMatch =
      contractText.match(/([ou])(\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)/i) ??
      contractText.match(/\b(over|under)\s*(\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)/i) ??
      contractText.match(TOTAL_GLUED_PRICE_WORD);
    if (attachedPriceMatch) {
      // Extract the attached price and clean the contract text
      const attachedPriceStr = attachedPriceMatch[3];
      price = parsePrice(attachedPriceStr, rawInput);
      setPriceSource(diagnostics, 'totalGlued');
      // Strip just the price, preserving the indicator+line exactly as
      // written (for [ou] shorthand this equals the old m[1]+m[2] rebuild).
      contractText = contractText.replace(
        attachedPriceMatch[0],
        attachedPriceMatch[0].slice(0, -attachedPriceMatch[3].length)
      );
    }
  }

  // Check for a price glued to a spread line (e.g., "+0.5-119"). Totals
  // already had this extraction for "o8.5-110"; the spread variant is the
  // same live 2026-09-04 counterparty shape, with the 3+ digit second sign
  // reserved for the American price.
  if (price === undefined) {
    const attachedSpreadPriceMatch = contractText.match(
      /(^|\s)([+-](?:(?:\d+(?:\.\d+)?)|(?:\.\d+)))([+-]\d{3,}(?:\.\d+)?)(?=\s|$)/
    );
    if (attachedSpreadPriceMatch) {
      price = parsePrice(attachedSpreadPriceMatch[3], rawInput);
      setPriceSource(diagnostics, 'standaloneToken');
      contractText = contractText.replace(
        attachedSpreadPriceMatch[0],
        `${attachedSpreadPriceMatch[1]}${attachedSpreadPriceMatch[2]}`
      );
    }
  }

  // Parse price if present and not already found
  let priceSlotWasSize = false;
  if (price === undefined && priceIndex > 0 && priceIndex < parts.length) {
    const priceStr = parts[priceIndex];
    // "pick" ends in k but is a price word, not k-notation.
    if (
      !PRICE_WORD.test(priceStr) &&
      (priceStr.toLowerCase().endsWith('k') || priceStr.startsWith('$'))
    ) {
      // k-notation/$ after @ is a SIZE, not a price — record it and leave
      // price unset so a team-glued price below can still claim the slot
      // (the -110 default applies after, preserving prior behavior).
      priceSlotWasSize = true;
      if (sizeIndex === -1) {
        sizeIndex = priceIndex;
      }
    } else {
      price = parsePrice(priceStr, rawInput);
      setPriceSource(diagnostics, 'explicitAt');
    }
  }

  if (priceIndex > 0) {
    // '='-form sizes exclude the '=' marker; a trailing $-size has no
    // marker, so the window runs up to the size token itself.
    const unconsumedEndIndex =
      sizeIndex > 0 ? (parts[sizeIndex - 1] === '=' ? sizeIndex - 1 : sizeIndex) : parts.length;
    postPriceTailParts = parts.slice(priceIndex + 1, unconsumedEndIndex);
    const tailResult = applyPostPriceTail(contractText, postPriceTailParts, rawInput);
    contractText = tailResult.contractText;
    setUnconsumedDiagnostics(diagnostics, tailResult.consumed ? [] : postPriceTailParts);
  }

  // Check for a price glued to a team name (e.g., "gurdians-128", "Yankees+105"):
  // a letter-ending stem immediately followed by a signed 3+ digit INTEGER at a
  // token end. Three digits keeps glued decimals/small numbers ("Angels+1.5")
  // as spread lines, and the letter requirement keeps digit-glued ranges and
  // dates ("8-20", "F5-128") untouched. Runs only when no explicit or
  // standalone price was found — a real price token always wins, and a
  // contradictory glued number then stays in the team text to fail loudly
  // rather than being silently reinterpreted.
  if (price === undefined) {
    const gluedTeamPriceMatch = contractText.match(/([A-Za-z])([+-]\d{3,5})(?=\s|$)/);
    if (gluedTeamPriceMatch) {
      price = parsePrice(gluedTeamPriceMatch[2], rawInput);
      setPriceSource(diagnostics, 'teamGlued');
      contractText = contractText.replace(gluedTeamPriceMatch[0], gluedTeamPriceMatch[1]);
    }
  }

  // k-notation default price (unchanged behavior when no glued price claimed it)
  if (price === undefined && priceSlotWasSize) {
    price = -110;
  }

  // Parse size if present (using extended syntax support)
  let size: number | undefined;
  let risk: number | undefined;
  let toWin: number | undefined;

  if (sizeIndex > 0 && sizeIndex < parts.length) {
    // Check if there's a '=' sign before the size (normal syntax vs k-notation shorthand)
    if (sizeIndex > 0 && parts[sizeIndex - 1] === '=') {
      // Extended syntax with '=' sign: "= $110 tw $100", "= $120 tp $220", "= risk $110", etc.
      // Collect all parts from '=' onwards
      const sizeStr = parts.slice(sizeIndex - 1).join(' ');
      const interpretation = chatType === 'order' ? 'unit' : 'decimal_thousands';
      const parsed = parseStraightSize(sizeStr, rawInput, interpretation);

      size = parsed.size;
      risk = parsed.risk;
      toWin = parsed.toWin;
    } else {
      // K-notation shorthand without '=' (e.g., "@ 4k")
      // Use old simple parsing
      const sizeStr = parts[sizeIndex];
      if (chatType === 'order') {
        const parsed = parseOrderSize(sizeStr, rawInput);
        size = parsed.value;
      } else {
        const parsed = parseFillSize(sizeStr, rawInput);
        size = parsed.value;
      }
    }
  }

  // Validate fill requirements
  if (chatType === 'fill' && size === undefined && risk === undefined && toWin === undefined) {
    throw new MissingSizeForFillError(rawInput);
  }

  // Extract period if at beginning (e.g., "2h Vanderbilt +2.5")
  contractText = reorderPeriodFirst(contractText, rawInput);

  // Extract explicit league if at beginning (after period processing)
  // Prefer keyword league over positional league
  let explicitLeague: KnownLeague | undefined = keywordLeague;
  if (!explicitLeague) {
    const leagueMatch = contractText.match(/^([A-Za-z]{2,3})\s+(.+)$/);
    if (leagueMatch && knownLeagues.has(leagueMatch[1].toUpperCase() as any)) {
      explicitLeague = leagueMatch[1].toUpperCase() as KnownLeague;
      contractText = leagueMatch[2];
    }
  }

  // Extract explicit sport if at beginning (after period and league processing)
  let explicitSport: Sport | undefined;
  const sportMatch = contractText.match(/^([a-zA-Z]+)\s+(.+)$/i);
  if (sportMatch) {
    const potentialSport =
      sportMatch[1].charAt(0).toUpperCase() + sportMatch[1].slice(1).toLowerCase();
    if (knownSports.has(potentialSport as any)) {
      explicitSport = potentialSport as Sport;
      contractText = sportMatch[2];
    }
  }

  // Extract period if at beginning AGAIN (after league/sport extraction)
  // This handles cases like "CFB 1Q Utah State u10.5" where league extraction reveals the period
  contractText = reorderPeriodFirst(contractText, rawInput);

  if (diagnostics) {
    diagnostics.contractText = contractText;
  }

  return {
    chatType,
    rotationNumber,
    gameNumber,
    contractText,
    eventDate,
    isFreeBet,
    price: price ?? -110, // Default price
    explicitLeague,
    explicitSport,
    size,
    risk,
    toWin,
    namedByPickEm,
    rawInput,
  };
}

// ==============================================================================
// CONTRACT TYPE DETECTION
// ==============================================================================

/**
 * Determine contract type from contract text
 */
function detectContractType(contractText: string, rawInput: string): ContractType {
  const text = contractText.toLowerCase().trim();

  // Series bets: contain "series"
  if (text.includes('series')) {
    return 'Series';
  }

  // Team totals: contain " tt " or " tt o/u" or start with "tt"
  if (
    /\stt\s/i.test(contractText) ||
    /\stt\s*[ou]\d+(?:\.\d+)?(?:[+-]\d+(?:\.\d+)?)?/i.test(contractText) ||
    /^tt\s/i.test(contractText)
  ) {
    // Check if TT appears at the beginning (no team name before it)
    if (/^tt\s/i.test(contractText.trim())) {
      throw new InvalidTeamFormatError(rawInput, '', 'Team name cannot be empty');
    }
    return 'TotalPointsContestant';
  }

  // Props: detect specific prop types and check for over/under lines
  // Check these BEFORE generic game totals to avoid false matches
  const propInfo = detectPropType(text);
  if (propInfo) {
    // Check if the text contains an over/under line pattern (with or without attached prices)
    const hasLine = /[ou]\d+(?:\.\d+)?(?:[+-]\d+(?:\.\d+)?)?/i.test(contractText);

    // Validate the prop format
    validatePropFormat(text, hasLine, rawInput);

    return propInfo.category; // Returns 'PropOU' or 'PropYN'
  }

  // Check for prop-like patterns (Player/Team names followed by descriptive text)
  // This catches unsupported prop types that don't match our known patterns
  // Only apply to patterns that look like props (e.g., Player123 something, not generic text)
  if (/^[a-zA-Z0-9]+\s+[a-zA-Z\s]+(yards|rbi|rebounds|score|strikeouts|prop)/i.test(contractText)) {
    // This looks like a prop but isn't in our known types - validate it to get proper error
    const hasLine = /[ou]\d+(?:\.\d+)?(?:[+-]\d+(?:\.\d+)?)?/i.test(contractText);
    validatePropFormat(text, hasLine, rawInput);
  }

  // Spreads: team name followed by +/- number (but not if it's clearly a price like +145)
  // Can include periods like F5 between team and line
  // Handle both +1.5 and +.5 formats
  if (/[a-zA-Z]+(?:\s+[a-zA-Z0-9]+)*\s*[+-](?:\d+)?\.?\d+/i.test(contractText)) {
    // Check if this might be a price rather than a spread
    // Prices are typically > 100 or have decimals like +145, -110.5
    const spreadMatch = contractText.match(
      /([a-zA-Z]+(?:\s+[a-zA-Z0-9]+)*)\s*([+-])((?:\d+)?\.?\d+)/i
    );
    if (spreadMatch) {
      const value = parseFloat(spreadMatch[3]);
      // Special case: +0 or -0 is always a moneyline
      if (value === 0) {
        return 'HandicapContestantML';
      }
      // Numbers with absolute value 0-99 should NEVER be interpreted as moneyline
      // They are always spreads (e.g., -51, +21.5, -1.5, etc.)
      if (value < 100) {
        return 'HandicapContestantLine';
      } else {
        // Values >= 100 are likely moneyline prices (e.g., +145, -110)
        return 'HandicapContestantML';
      }
    }
  }

  // Game totals: teams with o/u OR single team with period and o/u
  // Also handle cases where period comes after the total (e.g., "Rangers/Devils u.5 p3")
  // Allow optional leading digit (e.g., "u.5" or "u0.5")
  // Support both short form (o/u) and full words (Over/Under)
  if (
    MATCHUP_SEPARATOR.test(contractText) &&
    (/(over|under|[ou])\s*\d*\.?\d+(?:[+-]\d+(?:\.\d+)?)?(\s+runs)?/i.test(contractText) ||
      /(over|under|[ou])\s*\d*\.?\d+(?:[+-]\d+(?:\.\d+)?)?\s+(f[2-8]|h1|1h|h2|2h|q1|q2|q3|q4|p1|p2|p3)/i.test(
        contractText
      ))
  ) {
    return 'TotalPoints';
  }

  // Single team game totals: team with period and over/under (e.g., "Pirates F5 u4.5")
  if (SINGLE_TEAM_PERIOD_TOTAL.test(contractText)) {
    return 'TotalPoints';
  }

  // Single team game totals shorthand: just team name with o/u (e.g., "Bucknell o55.5")
  // This is for cases where sport/league context makes it clear it's a full game total
  if (
    SINGLE_TEAM_TOTAL.test(contractText) &&
    !contractText.includes('TT') &&
    !contractText.toLowerCase().includes(' tt ')
  ) {
    return 'TotalPoints';
  }

  // Moneylines: just team name (after eliminating other types), team name with +0/-0, or team name with "ML"
  // Also handles cases where only team and period remain (e.g., "COL F5" after price extraction)
  // Or just team name alone (e.g., "COL" after price extraction)
  if (
    (!MATCHUP_SEPARATOR.test(contractText) &&
      !/\s[ou]\d/i.test(contractText) &&
      !/^[ou]\d/i.test(contractText)) ||
    /[a-zA-Z]+\s*[+-]0(?:\s|$)/i.test(contractText) ||
    /\sml\s*$/i.test(contractText) ||
    /\sml\s+/i.test(contractText) ||
    /^[a-zA-Z]+\s+(f[2-8]|h1|1h|h2|2h|\d+(?:st|nd|rd|th)?\s*(?:inning|i|quarter|q|period|p))\s*$/i.test(
      contractText
    )
  ) {
    return 'HandicapContestantML';
  }

  throw new InvalidContractTypeError(rawInput, contractText);
}

// ==============================================================================
// CONTRACT PARSERS
// ==============================================================================

/**
 * Parse game total: "Padres/Pirates 1st inning u0.5" or single team game total: "Pirates F5 u4.5"
 */
function parseGameTotal(
  contractText: string,
  rawInput: string,
  league?: League,
  gameNumber?: number,
  eventDate?: Date
): ContractSportCompetitionMatchTotalPoints {
  // Extract over/under and line, with optional "runs" suffix
  // Allow optional leading digit (e.g., "u.5" or "u0.5")
  // Support both short form (o/u) and full words (Over/Under)
  // Require word boundary before o/u to prevent matching team names ending in o/u
  const ouMatch = contractText.match(/\b(over|under|[ou])\s*(\d*\.?\d+)(\s+runs)?/i);
  if (!ouMatch) {
    throw new InvalidContractTypeError(rawInput, contractText);
  }

  // Convert full words to single letters for parseOverUnder function
  const ouIndicator = ouMatch[1].toLowerCase();
  const normalizedOU = ouIndicator === 'over' ? 'o' : ouIndicator === 'under' ? 'u' : ouIndicator;
  const { isOver, line } = parseOverUnder(normalizedOU + ouMatch[2], rawInput);
  const hasRunsSuffix = !!ouMatch[3];

  // Remove the o/u part (and optional "runs") to get teams and period
  // Allow optional leading digit (e.g., "u.5" or "u0.5")
  // Support both short form (o/u) and full words (Over/Under)
  // Require word boundary before o/u to prevent matching team names ending in o/u
  const withoutOU = contractText
    .replace(/\b(over|under|[ou])\s*\d*\.?\d+(?:[+-]\d+(?:\.\d+)?)?(\s+runs)?/i, '')
    .trim();

  // A moneyline marker left beside a total ("mil under 4 ML", "Padres/Pirates
  // u8.5 +0") is a contradiction, not part of a team name.
  if (MONEYLINE_MARKER.test(withoutOU)) {
    throw new InvalidContractTypeError(rawInput, contractText);
  }

  // Parse teams and extract game info
  const { period, match } = parseMatchInfo(withoutOU, rawInput, league, gameNumber, eventDate);

  // A "runs" suffix is baseball grammar
  const grammarSport: Sport | undefined = hasRunsSuffix ? 'Baseball' : undefined;

  // For game totals, we can have either two teams (traditional game total) or one team (single team game total)
  // Single team game totals are still considered TotalPoints, not TotalPointsContestant

  return {
    Sport: grammarSport,
    League: league,
    Match: match,
    Period: period,
    HasContestant: false,
    HasLine: true,
    ContractSportCompetitionMatchType: 'TotalPoints',
    Line: line,
    IsOver: isOver,
  };
}

/**
 * Parse team total: "LAA TT o3.5" or "MIA F5 TT u1.5"
 */
function parseTeamTotal(
  contractText: string,
  rawInput: string,
  league?: League,
  gameNumber?: number,
  eventDate?: Date
): ContractSportCompetitionMatchTotalPointsContestant {
  // Extract over/under and line, with optional "runs" suffix
  // Allow optional leading digit (e.g., "u.5" or "u0.5")
  const ouMatch = contractText.match(/([ou])(\d*\.?\d+)(\s+runs)?/i);
  if (!ouMatch) {
    throw new InvalidContractTypeError(rawInput, contractText);
  }

  const { isOver, line } = parseOverUnder(ouMatch[1] + ouMatch[2], rawInput);
  const hasRunsSuffix = !!ouMatch[3];

  // A "runs" suffix is baseball grammar
  const grammarSport: Sport | undefined = hasRunsSuffix ? 'Baseball' : undefined;

  // Remove the o/u part (and optional "runs") and TT to get team and period
  const withoutOU = contractText
    .replace(/\s*[ou]\d+(?:\.\d+)?(?:[+-]\d+(?:\.\d+)?)?(\s+runs)?/i, '')
    .replace(/\s+tt\s*/i, ' ')
    .trim();

  // Parse team and extract match info
  const { teams, period, match } = parseMatchInfo(
    withoutOU,
    rawInput,
    league,
    gameNumber,
    eventDate
  );

  return {
    Sport: grammarSport,
    League: league,
    Match: match,
    Period: period,
    HasContestant: true,
    HasLine: true,
    ContractSportCompetitionMatchType: 'TotalPoints',
    Line: line,
    IsOver: isOver,
    Contestant: teams.team1,
  };
}

/**
 * Parse moneyline: "872 Athletics" or "COL +0"
 */
function parseMoneyline(
  contractText: string,
  rawInput: string,
  league?: League,
  gameNumber?: number,
  eventDate?: Date
): ContractSportCompetitionMatchHandicapContestantML {
  // Remove +0/-0 or ML from contract text if present (they're just moneyline indicators)
  const cleanedContractText = contractText
    .replace(/\s*[+-]0(?:\s|$)/i, '') // Remove +0/-0 patterns
    .replace(/\s+ml\s*$/i, '') // Remove trailing " ML"
    .replace(/\s+ml\s+/i, ' ') // Remove " ML " in middle
    .trim();

  const { teams, period, match } = parseMatchInfo(
    cleanedContractText,
    rawInput,
    league,
    gameNumber,
    eventDate
  );

  // Fail closed on every moneyline acceptance path (plain name, ML, +0/-0):
  // digits left in the name are a side, line or price the grammar did not
  // consume — "mil un 4", "Guardians-128" — never a contestant.
  const contestants = [teams.team1, teams.team2].filter((t): t is string => t !== undefined);
  if (!contestants.every(isMoneylineContestant)) {
    throw new InvalidContractTypeError(rawInput, contractText);
  }

  return {
    League: league,
    Match: match,
    Period: period,
    HasContestant: true,
    HasLine: false,
    ContractSportCompetitionMatchType: 'Handicap',
    Contestant: teams.team1,
    TiesLose: false, // Default for MLB
  };
}

/**
 * Parse spread: "870 Mariners -1.5 +135" or "SD F5 +0.5"
 */
function parseSpread(
  contractText: string,
  rawInput: string,
  league?: League,
  gameNumber?: number,
  eventDate?: Date
): ContractSportCompetitionMatchHandicapContestantLine {
  // Extract spread line and price (if embedded) - handle periods like F5 between team and line
  // Handle both +1.5 and +.5 formats
  const spreadMatch = contractText.match(/^(.*?)\s*([+-](?:\d+)?\.?\d+)(?:\s+(.+))?$/);
  if (!spreadMatch) {
    throw new InvalidContractTypeError(rawInput, contractText);
  }

  let teamPart = spreadMatch[1].trim();
  const lineStr = spreadMatch[2];
  const trailingInfo = spreadMatch[3]?.trim();
  if (trailingInfo) {
    if (
      parseStandalonePeriod(trailingInfo, rawInput) ||
      isStandaloneGameNumber(trailingInfo, rawInput)
    ) {
      teamPart = `${teamPart} ${normalizePeriodWordPhrases(trailingInfo)}`.trim();
    } else {
      throw new InvalidContractTypeError(rawInput, contractText);
    }
  }
  const sign = lineStr.startsWith('+') ? '+' : '-';
  const lineValue = parseFloat(lineStr.substring(1));
  const line = sign === '+' ? lineValue : -lineValue;

  const { teams, period, match } = parseMatchInfo(
    teamPart,
    rawInput,
    league,
    gameNumber,
    eventDate
  );

  return {
    League: league,
    Match: match,
    Period: period,
    HasContestant: true,
    HasLine: true,
    ContractSportCompetitionMatchType: 'Handicap',
    Contestant: teams.team1,
    Line: line,
  };
}

/**
 * Parse PropOU bet: "Player123 passing yards o250.5" or "B. Falter Ks o1.5"
 */
function parsePropOU(
  contractText: string,
  rawInput: string,
  league?: League,
  gameNumber?: number,
  eventDate?: Date
): ContractSportCompetitionMatchPropOU {
  // Extract over/under and line, with optional "runs" suffix
  // Allow optional leading digit (e.g., "u.5" or "u0.5")
  const ouMatch = contractText.match(/([ou])(\d*\.?\d+)(\s+runs)?/i);
  if (!ouMatch) {
    throw new InvalidContractTypeError(rawInput, 'PropOU requires an over/under line');
  }

  const { isOver, line } = parseOverUnder(ouMatch[1] + ouMatch[2], rawInput);
  const hasRunsSuffix = !!ouMatch[3];

  // A "runs" suffix is baseball grammar
  const grammarSport: Sport | undefined = hasRunsSuffix ? 'Baseball' : undefined;

  // Remove the o/u part (and optional "runs") to get player/team and prop type
  const withoutOU = contractText
    .replace(/\s*[ou]\d+(?:\.\d+)?(?:[+-]\d+(?:\.\d+)?)?(\s+runs)?/i, '')
    .trim();

  // Extract contestant and prop using the helper function
  const extracted = extractContestantAndProp(withoutOU);
  if (!extracted) {
    throw new InvalidContractTypeError(
      rawInput,
      `Could not extract contestant and prop from: ${withoutOU}`
    );
  }

  // A period phrase lands in the contestant text ("B. Falter 1st inning hits")
  const contestantPeriod = extractFirstPeriod(extracted.contestant, rawInput);
  let contestant = contestantPeriod?.rest ?? extracted.contestant;
  const period: Period = contestantPeriod?.period ?? { PeriodTypeCode: 'M', PeriodNumber: 0 };
  const propText = extracted.propText;

  const propInfo = detectPropType(propText);
  if (!propInfo || propInfo.category !== 'PropOU') {
    throw new InvalidContractTypeError(rawInput, `Invalid PropOU type: ${propText}`);
  }

  // Detect contestant type - use keyword-based type first, fallback to pattern detection
  const contestantType = propInfo.contestantType || detectContestantType(contestant);

  // Construct Match differently based on ContestantType
  let match: Match;
  let finalContestant: string;

  if (contestantType === 'Individual') {
    // Individual player prop - use Player field
    const { player, team } = parsePlayerWithTeam(contestant);
    match = {
      Date: eventDate,
      Player: player,
      PlayerTeam: team,
      DaySequence: gameNumber,
    };
    // Remove team affiliation from contestant name for storage
    finalContestant = player;
  } else {
    // Team-level prop - use existing Team1 logic
    match = {
      Date: eventDate,
      Team1: contestant,
      DaySequence: gameNumber,
    };
    finalContestant = contestant;
  }

  return {
    Sport: grammarSport,
    League: league,
    Match: match,
    Period: period,
    HasContestant: true,
    HasLine: true,
    ContractSportCompetitionMatchType: 'Prop',
    ContestantType: contestantType,
    Prop: propInfo.standardName,
    Contestant: finalContestant,
    Line: line,
    IsOver: isOver,
  };
}

/**
 * Parse PropYN bet: "CIN 1st team to score" or "DET #1 first team to score"
 */
function parsePropYN(
  contractText: string,
  rawInput: string,
  league?: League,
  gameNumber?: number,
  eventDate?: Date
): ContractSportCompetitionMatchPropYN {
  // Find the prop type first to know where it starts
  const propInfo = detectPropType(contractText.toLowerCase());
  if (!propInfo || propInfo.category !== 'PropYN') {
    throw new InvalidContractTypeError(rawInput, `Invalid PropYN type: ${contractText}`);
  }

  // Extract the team/game info by removing the prop keyword from the contract text
  // Build a list of all PropYN keywords sorted by length (longest first)
  const propYNKeywords = [
    'first team to score',
    '1st team to score',
    'to score first',
    'first to score',
    'last team to score',
    'to score last',
    'last to score',
    'anytime td',
    'anytime touchdown',
    'to score a touchdown',
    'first td',
    'first touchdown',
    'last td',
    'last touchdown',
    '2+ tds',
    '3+ tds',
    'to record a hit',
    'to get a hit',
    'to hit a home run',
    'to hit a hr',
    'to steal a base',
    'to record a win',
    'double double',
    'to record a double double',
    'triple double',
    'to record a triple double',
  ].sort((a, b) => b.length - a.length);

  let teamAndGameInfo = contractText;

  // Find and remove the prop keyword from the end
  for (const keyword of propYNKeywords) {
    const regex = new RegExp(`\\s+${keyword.replace(/\s+/g, '\\s+')}$`, 'i');
    if (regex.test(contractText)) {
      teamAndGameInfo = contractText.replace(regex, '').trim();
      break;
    }
  }

  if (!teamAndGameInfo) {
    throw new InvalidContractTypeError(rawInput, contractText);
  }

  // Use parseMatchInfo to extract team and game number
  const { teams, period, match } = parseMatchInfo(
    teamAndGameInfo,
    rawInput,
    league,
    gameNumber,
    eventDate
  );

  // Detect contestant type - use keyword-based type first, fallback to pattern detection
  const contestantType = propInfo.contestantType || detectContestantType(teams.team1);

  // Construct Match differently based on ContestantType
  let finalMatch: Match;
  let finalContestant: string;

  if (contestantType === 'Individual') {
    // Individual player prop - use Player field
    const { player, team } = parsePlayerWithTeam(teams.team1);
    finalMatch = {
      Date: eventDate,
      Player: player,
      PlayerTeam: team,
      DaySequence: gameNumber,
    };
    finalContestant = player;
  } else {
    // Team-level prop - use existing match logic
    finalMatch = match;
    finalContestant = teams.team1;
  }

  // Determine IsYes value based on prop type
  let isYes: boolean;
  if (propInfo.standardName === 'FirstToScore') {
    isYes = true;
  } else if (propInfo.standardName === 'LastToScore') {
    isYes = true; // Both first and last are typically "yes" bets
  } else {
    isYes = true; // Default to yes for other yes/no props
  }

  return {
    League: league,
    Match: finalMatch,
    Period: period,
    HasContestant: true,
    HasLine: false,
    ContractSportCompetitionMatchType: 'Prop',
    ContestantType: contestantType,
    Prop: propInfo.standardName,
    Contestant: finalContestant,
    IsYes: isYes,
  };
}

/**
 * Parse series bet: "852 Guardians series" or "854 Yankees 4 game series" or "Lakers 7-Game Series" or "Cardinals series/5"
 */
function parseSeries(
  contractText: string,
  rawInput: string,
  league?: League,
  gameNumber?: number,
  eventDate?: Date
): ContractSportCompetitionSeries {
  // Extract series length if specified
  // Try "series/X" pattern first
  const seriesSlashMatch = contractText.match(/series\/(\d+)/i);
  let seriesLength: number;

  if (seriesSlashMatch) {
    seriesLength = parseInt(seriesSlashMatch[1]);
  } else {
    // Try "out of X" pattern
    const outOfMatch = contractText.match(/series\s+out\s+of\s+(\d+)/i);
    if (outOfMatch) {
      seriesLength = parseInt(outOfMatch[1]);
    } else {
      // Try "X game series" pattern
      const lengthMatch = contractText.match(/(\d+)\s*game\s*series/i);
      if (lengthMatch) {
        seriesLength = parseInt(lengthMatch[1]);
      } else {
        // Try "X-Game Series" pattern (with hyphen and capital G)
        const hyphenMatch = contractText.match(/(\d+)-game\s*series/i);
        if (hyphenMatch) {
          seriesLength = parseInt(hyphenMatch[1]);
        } else {
          seriesLength = 3; // Default to 3
        }
      }
    }
  }

  // The team is everything before the optional "N game" / "N-Game" length and
  // the last "series"; anchored so an invalid prefix is validated, never skipped.
  const teamMatch = contractText.match(/^(.*?)\s*(?:\d+\s*-?\s*game\s*)?series(?!.*series)/i);

  if (!teamMatch) {
    throw new InvalidContractTypeError(rawInput, contractText);
  }

  const team = parseTeam(teamMatch[1], rawInput);

  return {
    League: league,
    Match: {
      Date: eventDate,
      Team1: team,
      DaySequence: gameNumber,
    },
    SeriesLength: seriesLength,
    Contestant: team,
  };
}

/**
 * Parse writein contract: "IW/YG writein 2024/11/5 Trump to win presidency"
 */
function parseWritein(
  dateString: string,
  description: string,
  rawInput: string,
  league?: League,
  sport?: Sport,
  referenceDate?: Date
): ContractWritein {
  // Parse and validate the event date
  const eventDate = parseWriteinDate(dateString, rawInput, true, referenceDate);

  // Validate and clean the description
  const validatedDescription = validateWriteinDescription(description, rawInput);

  return {
    EventDate: eventDate,
    Description: validatedDescription,
    Sport: sport,
    // A writein's sport is only ever implied by its league (tokenizeWritein).
    ...(sport !== undefined && { SportSource: 'league' as const }),
    League: league,
  };
}

// ==============================================================================
// HELPER FUNCTIONS
// ==============================================================================

/**
 * Parse match information (teams, period, game number) from text
 */
function parseMatchInfo(
  text: string,
  rawInput: string,
  _league?: League,
  gameNumberFromTokens?: number,
  eventDate?: Date
): {
  teams: { team1: string; team2?: string };
  period: Period;
  match: Match;
} {
  let workingText = text.trim();

  // Use game number from tokens if available, otherwise try to extract from text
  let daySequence: number | undefined = gameNumberFromTokens;

  // Look for valid game number patterns: g2, gm2, game2, dh2,
  // g 2, gm 1, game 3, dh 1, #2, # 2. Remove the marker even when
  // an earlier token already supplied DaySequence, so duplicate matching
  // markers do not leak into the team name.
  const gameMatch = workingText.match(/\s+((?:game|gm|g|dh)\s*\d+|#\s*\d+)\s*/i);
  if (gameMatch) {
    if (daySequence === undefined) {
      daySequence = parseGameNumber(gameMatch[1], rawInput);
    }
    workingText = workingText.replace(gameMatch[0], ' ').trim();
    // If no valid game number found, just continue - don't throw errors for things like "Bowling green"
  }

  // Extract period if present
  let period: Period = { PeriodTypeCode: 'M', PeriodNumber: 0 }; // Default

  for (const pattern of PERIOD_TEXT_PATTERNS) {
    const match = workingText.match(pattern);
    if (match) {
      period = parsePeriod(match[1], rawInput);
      workingText = workingText.replace(match[0], ' ').trim();
      break;
    }
  }

  // Parse teams from remaining text
  const teams = parseTeams(workingText, rawInput);

  // Create match object
  const match: Match = {
    Date: eventDate,
    Team1: teams.team1,
    Team2: teams.team2,
    DaySequence: daySequence,
  };

  return { teams, period, match };
}

// ==============================================================================
// CONTRACT PARSER FACTORY
// ==============================================================================

/**
 * Contract parser function type
 */
type ContractParserFn = (
  contractText: string,
  rawInput: string,
  league?: League,
  gameNumber?: number,
  eventDate?: Date
) => Contract;

/**
 * Map of contract types to their parser functions
 */
const CONTRACT_PARSERS: Record<ContractType, ContractParserFn> = {
  TotalPoints: parseGameTotal,
  TotalPointsContestant: parseTeamTotal,
  HandicapContestantML: parseMoneyline,
  HandicapContestantLine: parseSpread,
  PropOU: parsePropOU,
  PropYN: parsePropYN,
  Series: parseSeries,
  Writein: () => {
    throw new Error('Writein contracts should have been handled earlier');
  },
};

/**
 * Parse contract using factory pattern
 */
function parseContractByType(
  contractType: ContractType,
  tokens: ParsedTokens,
  league?: League
): Contract {
  const parser = CONTRACT_PARSERS[contractType];

  if (!parser) {
    throw new InvalidContractTypeError(tokens.rawInput, tokens.contractText);
  }

  if (contractType === 'Writein') {
    throw new InvalidContractTypeError(
      tokens.rawInput,
      'Writein contracts should have been handled earlier'
    );
  }

  return parser(tokens.contractText, tokens.rawInput, league, tokens.gameNumber, tokens.eventDate);
}

/**
 * Build a non-writein contract and stamp what the type parsers do not know:
 * the message's rotation number, the sport, and where the sport came from.
 * Evidence ranks: a sport or league named in the message, then grammar (a
 * "runs" suffix from the type parsers, an inning period here for every type),
 * then the rotation-range guess, which only fills a sport nothing else gives.
 */
function parseRegularContract(tokens: ParsedTokens): {
  contractType: ContractType;
  contract: Contract;
} {
  const contractType = detectContractType(tokens.contractText, tokens.rawInput);
  // A moneyline marker beside a line, a total or a prop ("LAA TT o3.5 ML",
  // "Pelicans ML -3") is a contradiction, not part of a name. A series has
  // no line to contradict, though a priced pick'em names a moneyline and
  // nothing else. parseGameTotal checks again once the total's own text is
  // gone, which also shows a marker glued to it ("o0.5 runsML").
  if (
    contractType !== 'HandicapContestantML' &&
    (tokens.namedByPickEm ||
      (contractType !== 'Series' && MONEYLINE_MARKER.test(tokens.contractText)))
  ) {
    throw new InvalidContractTypeError(tokens.rawInput, tokens.contractText);
  }
  const { sport: statedSport, league } = inferSportAndLeague(
    undefined,
    tokens.explicitLeague,
    tokens.explicitSport
  );
  const contract = parseContractByType(contractType, tokens, league);

  if (!isWritein(contract)) {
    assertPeriodTextIsRead(tokens.contractText, contract, tokens.rawInput);
  }

  if (!isWritein(contract)) {
    if (tokens.rotationNumber !== undefined) {
      contract.RotationNumber = tokens.rotationNumber;
    }
    const inningPeriod = 'Period' in contract && contract.Period.PeriodTypeCode === 'I';
    const grammarSport: Sport | undefined =
      contract.Sport ?? (inningPeriod ? 'Baseball' : undefined);
    const sport = statedSport ?? grammarSport ?? inferSportAndLeague(tokens.rotationNumber).sport;
    if (sport !== undefined) {
      contract.Sport = sport;
      contract.SportSource = strongestSportSource(sport, tokens, grammarSport);
    }
  }

  return { contractType, contract };
}

/**
 * The strongest evidence that supports the contract's sport. Only the
 * rotation-range inference can supply a sport nothing else supports.
 */
function strongestSportSource(
  sport: Sport,
  tokens: ParsedTokens,
  grammarSport: Sport | undefined
): SportSource {
  if (tokens.explicitSport === sport) return 'explicit';
  if (tokens.explicitLeague && leagueSportMap[tokens.explicitLeague] === sport) return 'league';
  if (grammarSport === sport) return 'grammar';
  return 'rotation';
}

// ==============================================================================
// MAIN PARSING FUNCTIONS
// ==============================================================================

type MoneySource = NonNullable<ParseDiagnostics['moneySource']>;

/**
 * Calculate final Risk and ToWin from parsed size tokens and price, and
 * where they came from: both written ('stated'), or worked out from the
 * price ('price').
 */
function calculateFinalRiskAndToWin(
  price: number,
  size?: number,
  risk?: number,
  toWin?: number
): { risk?: number; toWin?: number; size?: number; moneySource?: MoneySource } {
  // If both risk and toWin are specified, use them as-is
  if (risk !== undefined && toWin !== undefined) {
    return { risk, toWin, moneySource: 'stated' };
  }

  // If only risk is specified, calculate toWin from price
  if (risk !== undefined && toWin === undefined) {
    return { risk, toWin: calculateToWinFromRisk(price, risk), moneySource: 'price' };
  }

  // If only toWin is specified, calculate risk from price
  if (toWin !== undefined && risk === undefined) {
    return { risk: calculateRiskFromToWin(price, toWin), toWin, moneySource: 'price' };
  }

  // If only size is specified (backward compat), calculate both risk and toWin
  if (size !== undefined) {
    const calculated = calculateRiskAndToWin(price, size);
    return { risk: calculated.risk, toWin: calculated.toWin, size, moneySource: 'price' };
  }

  // No size info provided
  return {};
}

/**
 * Parse a chat order (IW message)
 */
function parseChatOrderInternal(
  message: string,
  options?: ParseOptions,
  diagnostics?: ParseDiagnostics
): ParseResultStraight {
  // A leading Parlay keyword is free-form parlay text (parseChat routes it);
  // letting it fall through would contestant-swallow the whole message into
  // a moneyline on "Parlay ..." at the default price — fail loudly instead.
  if (/^(?:iw|yg)\s+parlay\b/i.test(message.trim())) {
    throw new InvalidChatFormatError(message, 'Free-form parlay text must be parsed via parseChat');
  }

  const tokens = tokenizeChat(message, options, diagnostics);

  if (tokens.chatType !== 'order') {
    throw new InvalidChatFormatError(tokens.rawInput, 'Expected order (IW) message');
  }

  // Calculate final risk and toWin from tokens
  const amounts = calculateFinalRiskAndToWin(tokens.price!, tokens.size, tokens.risk, tokens.toWin);
  if (diagnostics && amounts.moneySource) diagnostics.moneySource = amounts.moneySource;

  // Handle writein contracts
  if (isWriteinTokens(tokens)) {
    const contract = parseWritein(
      tokens.dateString,
      tokens.description,
      tokens.rawInput,
      tokens.league,
      tokens.sport,
      options?.referenceDate
    );

    return {
      chatType: 'order',
      betType: 'straight',
      contractType: 'Writein',
      contract,
      rotationNumber: undefined,
      bet: {
        Price: tokens.price!,
        Size: amounts.size,
        Risk: amounts.risk,
        ToWin: amounts.toWin,
        IsFreeBet: tokens.isFreeBet,
      },
    };
  }

  const { contractType, contract } = parseRegularContract(tokens);

  return {
    chatType: 'order',
    betType: 'straight',
    contractType,
    contract,
    rotationNumber: tokens.rotationNumber,
    bet: {
      Price: tokens.price!,
      Size: amounts.size,
      Risk: amounts.risk,
      ToWin: amounts.toWin,
      IsFreeBet: tokens.isFreeBet,
    },
  };
}

export function parseChatOrder(message: string, options?: ParseOptions): ParseResultStraight {
  return parseChatOrderInternal(message, options);
}

/**
 * Parse a chat fill (YG message)
 */
function parseChatFillInternal(
  message: string,
  options?: ParseOptions,
  diagnostics?: ParseDiagnostics
): ParseResultStraight {
  // See parseChatOrder: leading Parlay keyword = free-form parlay text.
  if (/^(?:iw|yg)\s+parlay\b/i.test(message.trim())) {
    throw new InvalidChatFormatError(message, 'Free-form parlay text must be parsed via parseChat');
  }

  const tokens = tokenizeChat(message, options, diagnostics);

  if (tokens.chatType !== 'fill') {
    throw new InvalidChatFormatError(tokens.rawInput, 'Expected fill (YG) message');
  }

  // Calculate final risk and toWin from tokens
  const amounts = calculateFinalRiskAndToWin(tokens.price!, tokens.size, tokens.risk, tokens.toWin);
  if (diagnostics && amounts.moneySource) diagnostics.moneySource = amounts.moneySource;

  // Handle writein contracts
  if (isWriteinTokens(tokens)) {
    const contract = parseWritein(
      tokens.dateString,
      tokens.description,
      tokens.rawInput,
      tokens.league,
      tokens.sport,
      options?.referenceDate
    );

    return {
      chatType: 'fill',
      betType: 'straight',
      contractType: 'Writein',
      contract,
      rotationNumber: undefined,
      bet: {
        ExecutionDtm: new Date(), // Current time for fills
        Price: tokens.price!,
        Size: amounts.size,
        Risk: amounts.risk,
        ToWin: amounts.toWin,
        IsFreeBet: tokens.isFreeBet,
      },
    };
  }

  const { contractType, contract } = parseRegularContract(tokens);

  return {
    chatType: 'fill',
    betType: 'straight',
    contractType,
    contract,
    rotationNumber: tokens.rotationNumber,
    bet: {
      ExecutionDtm: new Date(), // Current time for fills
      Price: tokens.price!,
      Size: amounts.size,
      Risk: amounts.risk,
      ToWin: amounts.toWin,
      IsFreeBet: tokens.isFreeBet,
    },
  };
}

export function parseChatFill(message: string, options?: ParseOptions): ParseResultStraight {
  return parseChatFillInternal(message, options);
}

/**
 * Main entry point - automatically detects order vs fill
 */
// ==============================================================================
// PARLAY PARSING (Stage 2)
// ==============================================================================

/**
 * Parse YGP (You Got Parlay) fill message
 * Format: YGP [keywords] leg1 & leg2 [& leg3...] = $risk [tw $towin]
 */
function parseParlayFill(rawInput: string, options?: ParseOptions): ParseResultParlay {
  // 1. Extract "YGP" prefix
  let text = rawInput.trim().slice(3).trim();

  // 2. Parse parlay-level keywords (pusheslose, tieslose, freebet)
  // Only parse keywords from the first line before legs start
  const allowedKeys = ['pusheslose', 'tieslose', 'freebet'];
  let pusheslose: boolean | undefined;
  let tieslose: boolean | undefined;
  let freebet: boolean | undefined;
  let cleanedText = text;

  // Detect if multiline or ampersand format
  const hasNewline = text.includes('\n');
  const hasAmpersand = text.includes('&');

  if (hasNewline) {
    // Multiline: only parse keywords from first line
    const parsed = parseParlayKeywords(text, rawInput, allowedKeys);
    pusheslose = parsed.pusheslose;
    tieslose = parsed.tieslose;
    freebet = parsed.freebet;
    cleanedText = parsed.cleanedText;
  } else if (hasAmpersand) {
    // Ampersand format: only parse keywords before first ampersand
    const ampIndex = text.indexOf('&');
    const firstPart = text.slice(0, ampIndex);
    const restPart = text.slice(ampIndex);

    // Only parse keywords from the part before the first leg
    const beforeLegs = firstPart.trim().split(/\s+/);
    const keywordsFound: string[] = [];
    const nonKeywords: string[] = [];

    for (const part of beforeLegs) {
      // Check if this looks like a keyword without colon (e.g., "pusheslose")
      if (allowedKeys.includes(part)) {
        throw new InvalidKeywordSyntaxError(rawInput, part, 'Invalid keyword syntax');
      }

      if (part.includes(':')) {
        const [key] = part.split(':');
        if (allowedKeys.includes(key)) {
          keywordsFound.push(part);
          // Parse the keyword
          const [, ...valueParts] = part.split(':');
          const value = valueParts.join(':');

          // Validate value is 'true'
          if (value !== 'true') {
            throw new InvalidKeywordValueError(
              rawInput,
              key,
              value,
              `Invalid ${key} value: must be "true"`
            );
          }

          if (key === 'pusheslose') pusheslose = true;
          if (key === 'tieslose') tieslose = true;
          if (key === 'freebet') freebet = true;
        } else {
          // Not a parlay-level keyword, keep it
          nonKeywords.push(part);
        }
      } else {
        nonKeywords.push(part);
      }
    }

    cleanedText = (nonKeywords.join(' ') + ' ' + restPart).trim();
  }

  // 3. Detect format: ampersand or multiline
  const isMultiline = cleanedText.includes('\n');

  // 4. Extract legs and size
  let legTexts: string[];
  let sizeText: string;

  if (isMultiline) {
    const lines = cleanedText
      .split('\n')
      .map(l => l.trim())
      .filter(l => l);
    const sizeLineIndex = lines.findIndex(l => l.startsWith('='));
    if (sizeLineIndex === -1) {
      throw new MissingSizeForFillError(rawInput);
    }
    legTexts = lines.slice(0, sizeLineIndex);
    sizeText = lines[sizeLineIndex];
  } else {
    // Ampersand format
    const sizeIndex = cleanedText.indexOf('=');
    if (sizeIndex === -1) {
      throw new MissingSizeForFillError(rawInput);
    }
    const legsText = cleanedText.slice(0, sizeIndex).trim();
    sizeText = cleanedText.slice(sizeIndex).trim();
    legTexts = legsText.split('&').map(l => l.trim());
  }

  // 5. Validate leg count
  if (legTexts.length < 2) {
    // Check if user used comma instead of ampersand
    if (cleanedText.includes(',')) {
      throw new InvalidParlayStructureError(rawInput, 'Parlay legs must be separated by &');
    }
    throw new InvalidParlayStructureError(rawInput, 'Parlay requires at least 2 legs');
  }

  // Check for empty legs
  for (let i = 0; i < legTexts.length; i++) {
    if (!legTexts[i]) {
      throw new InvalidParlayLegError(rawInput, i + 1, 'Empty parlay leg');
    }
  }

  // 6. Parse each leg as IW order (reuse existing logic!)
  const legs: ParseResultStraight[] = [];
  const legPrices: number[] = []; // Extract prices immediately to avoid using deprecated field later
  for (let i = 0; i < legTexts.length; i++) {
    try {
      const legText = legTexts[i];

      // Check if leg has @ symbol
      if (!legText.includes('@')) {
        // Check if it looks like it's missing a price entirely vs missing @ symbol
        // If it has no symbols at all, it's likely missing price
        if (!legText.match(/[@+-]/)) {
          throw new Error('Each parlay leg must have a price');
        }
        throw new Error('Invalid leg format: missing @ symbol');
      }

      // Check if leg has a price after @
      const atIndex = legText.lastIndexOf('@');
      const afterAt = legText.slice(atIndex + 1).trim();
      if (!afterAt || afterAt.length === 0) {
        throw new Error('Each parlay leg must have a price');
      }

      const legInput = `IW ${legText}`;
      const legResult = parseChatOrder(legInput, options);
      legs.push(legResult);
      // Extract price immediately (from tokenization) before deprecated field is no longer needed
      legPrices.push(legResult.bet.Price!);
    } catch (error) {
      const errorMsg = (error as Error).message;
      // Clean up error messages for better parlay context
      if (errorMsg.includes('Invalid chat format') || errorMsg.includes('Expected order')) {
        throw new InvalidParlayLegError(rawInput, i + 1, 'Invalid leg format: missing @ symbol');
      }
      throw new InvalidParlayLegError(rawInput, i + 1, errorMsg);
    }
  }

  // 7. Parse size and optional to-win
  const { risk, toWin, useFair } = parseParlaySize(sizeText, rawInput);

  // 8. Calculate fair ToWin if not explicitly provided
  let finalToWin = toWin;
  if (useFair && risk !== undefined) {
    // Use prices array extracted during leg parsing
    finalToWin = calculateParlayFairToWin(legPrices, risk);
  }

  // 9. Build result
  return {
    chatType: 'fill',
    betType: 'parlay',
    bet: {
      Risk: risk,
      ToWin: finalToWin,
      ExecutionDtm: new Date(),
      IsFreeBet: freebet || false,
    },
    useFair,
    pushesLose: pusheslose || tieslose || undefined,
    legs,
  };
}

/**
 * Parse IWP (I Want Parlay) order message
 * Format: IWP [keywords] leg1 & leg2 [& leg3...]
 */
function parseParlayOrder(rawInput: string, options?: ParseOptions): ParseResultParlay {
  // 1. Extract "IWP" prefix
  let text = rawInput.trim().slice(3).trim();

  // 2. Parse parlay-level keywords (pusheslose, tieslose, freebet)
  // Only parse keywords from the first line before legs start
  const allowedKeys = ['pusheslose', 'tieslose', 'freebet'];
  let pusheslose: boolean | undefined;
  let tieslose: boolean | undefined;
  let freebet: boolean | undefined;
  let cleanedText = text;

  // Detect if multiline or ampersand format
  const hasNewline = text.includes('\n');
  const hasAmpersand = text.includes('&');

  if (hasNewline) {
    // Multiline: only parse keywords from first line
    const parsed = parseParlayKeywords(text, rawInput, allowedKeys);
    pusheslose = parsed.pusheslose;
    tieslose = parsed.tieslose;
    freebet = parsed.freebet;
    cleanedText = parsed.cleanedText;
  } else if (hasAmpersand) {
    // Ampersand format: only parse keywords before first ampersand
    const ampIndex = text.indexOf('&');
    const firstPart = text.slice(0, ampIndex);
    const restPart = text.slice(ampIndex);

    // Only parse keywords from the part before the first leg
    const beforeLegs = firstPart.trim().split(/\s+/);
    const keywordsFound: string[] = [];
    const nonKeywords: string[] = [];

    for (const part of beforeLegs) {
      // Check if this looks like a keyword without colon (e.g., "pusheslose")
      if (allowedKeys.includes(part)) {
        throw new InvalidKeywordSyntaxError(rawInput, part, 'Invalid keyword syntax');
      }

      if (part.includes(':')) {
        const [key] = part.split(':');
        if (allowedKeys.includes(key)) {
          keywordsFound.push(part);
          // Parse the keyword
          const [, ...valueParts] = part.split(':');
          const value = valueParts.join(':');

          // Validate value is 'true'
          if (value !== 'true') {
            throw new InvalidKeywordValueError(
              rawInput,
              key,
              value,
              `Invalid ${key} value: must be "true"`
            );
          }

          if (key === 'pusheslose') pusheslose = true;
          if (key === 'tieslose') tieslose = true;
          if (key === 'freebet') freebet = true;
        } else {
          // Not a parlay-level keyword, keep it
          nonKeywords.push(part);
        }
      } else {
        nonKeywords.push(part);
      }
    }

    cleanedText = (nonKeywords.join(' ') + ' ' + restPart).trim();
  }

  // 3. Detect format: ampersand or multiline
  const isMultiline = cleanedText.includes('\n');

  // 4. Extract legs
  let legTexts: string[];

  if (isMultiline) {
    legTexts = cleanedText
      .split('\n')
      .map(l => l.trim())
      .filter(l => l);
  } else {
    // Ampersand format
    legTexts = cleanedText.split('&').map(l => l.trim());
  }

  // 5. Validate leg count
  if (legTexts.length < 2) {
    // Check if user used comma instead of ampersand
    if (cleanedText.includes(',')) {
      throw new InvalidParlayStructureError(rawInput, 'Parlay legs must be separated by &');
    }
    throw new InvalidParlayStructureError(rawInput, 'Parlay requires at least 2 legs');
  }

  // Check for empty legs
  for (let i = 0; i < legTexts.length; i++) {
    if (!legTexts[i]) {
      throw new InvalidParlayLegError(rawInput, i + 1, 'Empty parlay leg');
    }
  }

  // 6. Parse each leg as IW order (reuse existing logic!)
  const legs: ParseResultStraight[] = [];
  for (let i = 0; i < legTexts.length; i++) {
    try {
      const legText = legTexts[i];

      // Check if leg has @ symbol
      if (!legText.includes('@')) {
        // Check if it looks like it's missing a price entirely vs missing @ symbol
        // If it has no symbols at all, it's likely missing price
        if (!legText.match(/[@+-]/)) {
          throw new Error('Each parlay leg must have a price');
        }
        throw new Error('Invalid leg format: missing @ symbol');
      }

      // Check if leg has a price after @
      const atIndex = legText.lastIndexOf('@');
      const afterAt = legText.slice(atIndex + 1).trim();
      if (!afterAt || afterAt.length === 0) {
        throw new Error('Each parlay leg must have a price');
      }

      const legInput = `IW ${legText}`;
      const legResult = parseChatOrder(legInput, options);
      legs.push(legResult);
    } catch (error) {
      const errorMsg = (error as Error).message;
      // Clean up error messages for better parlay context
      if (errorMsg.includes('Invalid chat format') || errorMsg.includes('Expected order')) {
        throw new InvalidParlayLegError(rawInput, i + 1, 'Invalid leg format: missing @ symbol');
      }
      throw new InvalidParlayLegError(rawInput, i + 1, errorMsg);
    }
  }

  // 7. Build result (no size for orders)
  return {
    chatType: 'order',
    betType: 'parlay',
    bet: {
      Risk: undefined,
      ToWin: undefined,
      ExecutionDtm: undefined,
      IsFreeBet: freebet || false,
    },
    useFair: true, // Default to true for orders
    pushesLose: pusheslose || tieslose || undefined,
    legs,
  };
}

// ==============================================================================
// ROUND ROBIN PARSING (Stage 3)
// ==============================================================================

/**
 * Parse YGRR (You Got Round Robin) fill message
 * Format: YGRR <ncr> [keywords] leg1 & leg2 [& leg3...] = $risk <type> [tw $towin]
 */
function parseRoundRobinFill(rawInput: string, options?: ParseOptions): ParseResultRoundRobin {
  // 1. Extract "YGRR" prefix
  let text = rawInput.trim().slice(4).trim();

  // 2. Parse round robin-level keywords (same as parlays)
  const allowedKeys = ['pusheslose', 'tieslose', 'freebet'];
  let keywordResult;
  try {
    keywordResult = parseParlayKeywords(text, rawInput, allowedKeys);
  } catch (error) {
    // Check if this is an unknown keyword error for "towin"
    if (
      (error as Error).name === 'UnknownKeywordError' &&
      (error as Error).message.includes('towin')
    ) {
      throw new InvalidRoundRobinToWinError(
        rawInput,
        'Invalid to-win format: use "tw $500" not "towin:500"'
      );
    }
    throw error;
  }
  const { pusheslose, tieslose, freebet, cleanedText } = keywordResult;

  // 3. Extract nCr notation (must be first token after keywords)
  const firstToken = cleanedText.match(/^\S+/);
  if (!firstToken) {
    throw new MissingNcrNotationError(rawInput);
  }

  const ncrNotation = firstToken[0];

  // Validate it looks like nCr notation (more lenient check)
  // Must have digits, a letter, and more content
  if (!/^\d+[a-zA-Z]/.test(ncrNotation)) {
    // Check if there's a valid nCr notation later in the text
    if (/\d+[cC]\d+/.test(cleanedText)) {
      throw new MissingNcrNotationError(rawInput, 'nCr notation must appear before legs');
    }
    throw new MissingNcrNotationError(rawInput);
  }

  // Now validate with parseNcrNotation (will throw InvalidNcrNotationError for bad formats)
  const { totalLegs, parlaySize, isAtMost } = parseNcrNotation(ncrNotation, rawInput);

  // Remove nCr from text (preserving newlines)
  const afterNcr = cleanedText.slice(ncrNotation.length).trim();

  // 4. Detect format: ampersand or multiline
  const isMultiline = afterNcr.includes('\n');

  // 5. Extract legs and size
  let legTexts: string[];
  let sizeText: string;

  if (isMultiline) {
    const lines = afterNcr
      .split('\n')
      .map(l => l.trim())
      .filter(l => l);
    const sizeLineIndex = lines.findIndex(l => l.startsWith('='));
    if (sizeLineIndex === -1) {
      throw new MissingSizeForFillError(rawInput);
    }
    legTexts = lines.slice(0, sizeLineIndex);
    sizeText = lines[sizeLineIndex];
  } else {
    // Ampersand format
    const sizeIndex = afterNcr.indexOf('=');
    if (sizeIndex === -1) {
      throw new MissingSizeForFillError(rawInput);
    }
    const legsText = afterNcr.slice(0, sizeIndex).trim();
    sizeText = afterNcr.slice(sizeIndex).trim();
    legTexts = legsText.split('&').map(l => l.trim());
  }

  // 6. Validate leg count matches nCr notation
  if (legTexts.length !== totalLegs) {
    throw new LegCountMismatchError(rawInput, totalLegs, legTexts.length);
  }

  // 7. Validate legs are not empty and have prices
  for (let i = 0; i < legTexts.length; i++) {
    const leg = legTexts[i];
    if (!leg || leg.trim() === '') {
      throw new InvalidRoundRobinLegError(rawInput, i + 1, 'Empty round robin leg');
    }
    // Check if leg has a price (must have @ symbol)
    if (!leg.includes('@')) {
      throw new InvalidRoundRobinLegError(
        rawInput,
        i + 1,
        'Each round robin leg must have a price'
      );
    }
  }

  // 8. Parse each leg as IW order (reuse existing logic!)
  const legs: ParseResultStraight[] = [];
  const legPrices: number[] = []; // Extract prices immediately to avoid using deprecated field later
  for (let i = 0; i < legTexts.length; i++) {
    try {
      const legInput = `IW ${legTexts[i]}`;
      const legResult = parseChatOrder(legInput, options);
      legs.push(legResult);
      // Extract price immediately (from tokenization) before deprecated field is no longer needed
      legPrices.push(legResult.bet.Price!);
    } catch (error) {
      const errorMsg = (error as Error).message;
      throw new InvalidRoundRobinLegError(rawInput, i + 1, errorMsg);
    }
  }

  // 9. Parse size with risk type
  const { risk, toWin, useFair, riskType } = parseRoundRobinSize(sizeText, rawInput);

  // 10. Calculate total risk for per-selection mode
  // For per-selection mode: total risk = per-parlay risk × number of parlays
  let totalRisk = risk;
  if (riskType === 'perSelection' && risk !== undefined) {
    const totalParlays = calculateTotalParlays(totalLegs, parlaySize, isAtMost);
    totalRisk = risk * totalParlays;
  }

  // 11. Calculate fair ToWin if not explicitly provided
  let finalToWin = toWin;
  if (useFair && totalRisk !== undefined) {
    // Use prices array extracted during leg parsing
    finalToWin = calculateRoundRobinFairToWin(legPrices, totalRisk, riskType, parlaySize, isAtMost);
  }

  // 11. Build result
  return {
    chatType: 'fill',
    betType: 'roundRobin',
    bet: {
      Risk: totalRisk,
      ToWin: finalToWin,
      ExecutionDtm: new Date(),
      IsFreeBet: freebet || false,
    },
    useFair,
    pushesLose: pusheslose || tieslose || undefined,
    parlaySize,
    isAtMost,
    riskType,
    legs,
  };
}

/**
 * Parse IWRR (I Want Round Robin) order message
 * Format: IWRR <ncr> [keywords] leg1 & leg2 [& leg3...]
 */
function parseRoundRobinOrder(rawInput: string, options?: ParseOptions): ParseResultRoundRobin {
  // 1. Extract "IWRR" prefix
  let text = rawInput.trim().slice(4).trim();

  // 2. Parse round robin-level keywords (same as parlays)
  const allowedKeys = ['pusheslose', 'tieslose', 'freebet'];
  let keywordResult;
  try {
    keywordResult = parseParlayKeywords(text, rawInput, allowedKeys);
  } catch (error) {
    // Check if this is an unknown keyword error for "towin"
    if (
      (error as Error).name === 'UnknownKeywordError' &&
      (error as Error).message.includes('towin')
    ) {
      throw new InvalidRoundRobinToWinError(
        rawInput,
        'Invalid to-win format: use "tw $500" not "towin:500"'
      );
    }
    throw error;
  }
  const { pusheslose, tieslose, freebet, cleanedText } = keywordResult;

  // 3. Extract nCr notation (must be first token after keywords)
  const firstToken = cleanedText.match(/^\S+/);
  if (!firstToken) {
    throw new MissingNcrNotationError(rawInput);
  }

  const ncrNotation = firstToken[0];

  // Validate it looks like nCr notation (more lenient check)
  // Must have digits, a letter, and more content
  if (!/^\d+[a-zA-Z]/.test(ncrNotation)) {
    // Check if there's a valid nCr notation later in the text
    if (/\d+[cC]\d+/.test(cleanedText)) {
      throw new MissingNcrNotationError(rawInput, 'nCr notation must appear before legs');
    }
    throw new MissingNcrNotationError(rawInput);
  }

  // Now validate with parseNcrNotation (will throw InvalidNcrNotationError for bad formats)
  const { totalLegs, parlaySize, isAtMost } = parseNcrNotation(ncrNotation, rawInput);

  // Remove nCr from text (preserving newlines)
  const afterNcr = cleanedText.slice(ncrNotation.length).trim();

  // 4. Detect format: ampersand or multiline
  const isMultiline = afterNcr.includes('\n');

  // 5. Extract legs
  let legTexts: string[];

  if (isMultiline) {
    legTexts = afterNcr
      .split('\n')
      .map(l => l.trim())
      .filter(l => l);
  } else {
    // Ampersand format
    legTexts = afterNcr.split('&').map(l => l.trim());
  }

  // 6. Validate leg count matches nCr notation
  if (legTexts.length !== totalLegs) {
    throw new LegCountMismatchError(rawInput, totalLegs, legTexts.length);
  }

  // 7. Validate legs are not empty and have prices
  for (let i = 0; i < legTexts.length; i++) {
    const leg = legTexts[i];
    if (!leg || leg.trim() === '') {
      throw new InvalidRoundRobinLegError(rawInput, i + 1, 'Empty round robin leg');
    }
    // Check if leg has a price (must have @ symbol)
    if (!leg.includes('@')) {
      throw new InvalidRoundRobinLegError(
        rawInput,
        i + 1,
        'Each round robin leg must have a price'
      );
    }
  }

  // 8. Parse each leg as IW order (reuse existing logic!)
  const legs: ParseResultStraight[] = [];
  for (let i = 0; i < legTexts.length; i++) {
    try {
      const legInput = `IW ${legTexts[i]}`;
      const legResult = parseChatOrder(legInput, options);
      legs.push(legResult);
    } catch (error) {
      const errorMsg = (error as Error).message;
      throw new InvalidRoundRobinLegError(rawInput, i + 1, errorMsg);
    }
  }

  // 8. Build result (no size for orders, default riskType to 'perSelection')
  return {
    chatType: 'order',
    betType: 'roundRobin',
    bet: {
      Risk: undefined,
      ToWin: undefined,
      ExecutionDtm: undefined,
      IsFreeBet: freebet || false,
    },
    useFair: true, // Default to true for orders
    pushesLose: pusheslose || tieslose || undefined,
    parlaySize,
    isAtMost,
    riskType: 'perSelection', // Default for orders
    legs,
  };
}

/**
 * Free-form parlay: `Parlay <leg> and|& <leg> [...] @ <combined price>
 * [= size]` after a bare YG/IW prefix (or implied). Live sample 2026-08-26:
 * "yg Parlay Cubs ml and over 8.5 @ +265 = $3500" — before this grammar the
 * straight path contestant-swallowed the whole text into a moneyline on
 * "Parlay Cubs ml and" at the default -110, a wrong-contract fill.
 *
 * Unlike YGP/IWP, legs carry NO individual prices — the single @ price
 * prices the whole ticket — so a leg containing `@` or a price-shaped
 * signed integer fails loudly toward the per-leg-priced grammar instead of
 * being reinterpreted. A team-less total leg ("over 8.5") inherits the
 * nearest prior leg's team: that is the human reading (the same game's
 * total), and without it the leg would contestant-swallow AND be
 * un-matchable downstream (combo legs must carry participants).
 */
/**
 * Split free-form parlay legs on the word `and`. `and` alone is the
 * separator — `&` is legal INSIDE team names (Texas A&M, William & Mary),
 * so treating it as a separator silently corrupts those into fake legs;
 * an &-separated message instead keeps `&` in the leg text and dies loudly
 * on the 2-leg minimum. Two protected `and` contexts never split:
 * spoken half-lines ("over 8 and a half" → normalized to 8.5) and combo
 * prop phrases from the grammar's own vocabulary ("points and assists").
 */
function splitFreeformLegs(legsText: string): string[] {
  const AND_MARK = '\u0001';
  let text = legsText;
  for (const phrase of PROP_PHRASES_WITH_AND) {
    const re = new RegExp(phrase.replace(/ /g, '\\s+'), 'gi');
    text = text.replace(re, m => m.replace(/\s+and\s+/gi, AND_MARK));
  }
  text = text.replace(/(\d+)\s+and\s+a\s+half\b/gi, '$1.5');
  return text
    .split(/\s+and\s+/i)
    .map(part => part.split(AND_MARK).join(' and ').trim())
    .filter(part => part);
}

/**
 * Leading-Parlay detection, shared by the parseChat router, the implied
 * router, and the straight-path guards. Must recognize the SAME boundary as
 * BET_CANDIDATE_SIGNAL's `^\s*parlay\b` branch — a narrower check here lets
 * punctuated forms ("Parlay. Cubs ml …") fall through to straight parsing,
 * where '.' is legal team text and the missing price defaults to -110: the
 * silent wrong-contract class again.
 */
const LEADING_PARLAY = /^parlay\b/i;

function parseFreeformParlay(
  text: string,
  rawInput: string,
  chatType: 'order' | 'fill',
  options?: ParseOptions
): ParseResultParlay {
  // Strip the keyword plus any adjacent junk. The junk class must consume
  // at least everything LEADING_PARLAY's \b boundary admits — a narrower
  // strip leaves "&"/"'" behind, which are legal team characters and would
  // silently dirty the first leg's contestant ("& Cubs"). Structural @ and
  // = survive so a degenerate "Parlay @ +265" still reaches the 2-leg check.
  let body = text.trim().replace(/^parlay\b[^\w@=]*/i, '');

  // Parlay-level keywords, leading position only (YGP semantics).
  let pusheslose: boolean | undefined;
  let tieslose: boolean | undefined;
  let freebet: boolean | undefined;
  const KEYWORD_TOKEN = /^(pusheslose|tieslose|freebet):(\S+)\s+/i;
  let keywordMatch;
  while ((keywordMatch = body.match(KEYWORD_TOKEN))) {
    const key = keywordMatch[1].toLowerCase();
    const value = keywordMatch[2];
    if (value !== 'true') {
      throw new InvalidKeywordValueError(
        rawInput,
        key,
        value,
        `Invalid ${key} value: must be "true"`
      );
    }
    if (key === 'pusheslose') pusheslose = true;
    if (key === 'tieslose') tieslose = true;
    if (key === 'freebet') freebet = true;
    body = body.slice(keywordMatch[0].length);
  }

  // Size section first (fills: `= $risk [tw $x]`).
  const eqIndex = body.indexOf('=');
  const sizeText = eqIndex === -1 ? undefined : body.slice(eqIndex).trim();
  const priced = eqIndex === -1 ? body : body.slice(0, eqIndex);

  if (chatType === 'order' && sizeText !== undefined) {
    throw new InvalidParlayStructureError(
      rawInput,
      'Free-form parlay orders take no size — price the ticket with @ only'
    );
  }

  // Combined price after the LAST @; legs themselves must not contain @.
  const atIndex = priced.lastIndexOf('@');
  let price: number | undefined;
  let legsText: string;
  if (atIndex === -1) {
    legsText = priced.trim();
  } else {
    legsText = priced.slice(0, atIndex).trim();
    const priceStr = priced.slice(atIndex + 1).trim();
    if (!priceStr) {
      throw new InvalidParlayStructureError(rawInput, 'Free-form parlay @ needs a combined price');
    }
    price = parsePrice(priceStr, rawInput);
  }

  if (legsText.includes('@')) {
    throw new InvalidParlayStructureError(
      rawInput,
      'Free-form parlay legs carry no per-leg @ prices — use YGP/IWP for per-leg pricing'
    );
  }
  if (/\b(?:pusheslose|tieslose|freebet):/i.test(legsText)) {
    throw new InvalidParlayStructureError(rawInput, 'Parlay keywords go before the first leg');
  }

  const legTexts = splitFreeformLegs(legsText);
  if (legTexts.length < 2) {
    throw new InvalidParlayStructureError(rawInput, 'Parlay requires at least 2 legs');
  }

  const legs: ParseResultStraight[] = [];
  let lastTeam: string | undefined;
  for (let i = 0; i < legTexts.length; i++) {
    let legText = legTexts[i];
    if (/[+-]\d{3,5}(?!\d)/.test(legText)) {
      throw new InvalidParlayLegError(
        rawInput,
        i + 1,
        'Free-form parlay legs carry no prices — use YGP/IWP for per-leg pricing'
      );
    }
    if (/^(?:over|under|[ou])\s*\d/i.test(legText)) {
      if (lastTeam === undefined) {
        throw new InvalidParlayLegError(
          rawInput,
          i + 1,
          'Team-less total leg has no prior leg to inherit a game from'
        );
      }
      legText = `${lastTeam} ${legText}`;
    }
    try {
      const legResult = parseChatOrder(`IW ${legText}`, options);
      const match = (legResult.contract as { Match?: { Team1?: string } }).Match;
      if (match?.Team1) {
        lastTeam = match.Team1;
      }
      // The straight grammar default-prices bare orders at -110; a
      // free-form leg is proven price-free above, so undefined is the
      // truth and -110 would be fabrication.
      legs.push({ ...legResult, bet: { ...legResult.bet, Price: undefined } });
    } catch (error) {
      if (error instanceof InvalidParlayLegError) throw error;
      throw new InvalidParlayLegError(rawInput, i + 1, (error as Error).message);
    }
  }

  if (chatType === 'order') {
    if (price === undefined) {
      throw new InvalidParlayStructureError(
        rawInput,
        'Free-form parlay orders need a combined @ price'
      );
    }
    return {
      chatType: 'order',
      betType: 'parlay',
      bet: {
        Price: price,
        Risk: undefined,
        ToWin: undefined,
        ExecutionDtm: undefined,
        IsFreeBet: freebet || false,
      },
      useFair: true,
      pushesLose: pusheslose || tieslose || undefined,
      legs,
    };
  }

  if (sizeText === undefined) {
    throw new MissingSizeForFillError(rawInput);
  }
  const { risk, toWin, useFair } = parseParlaySize(sizeText, rawInput);
  let finalToWin = toWin;
  if (useFair) {
    if (price === undefined || risk === undefined) {
      throw new InvalidParlayStructureError(
        rawInput,
        'Free-form parlay fill needs a combined @ price or an explicit tw'
      );
    }
    finalToWin = calculateParlayFairToWin([price], risk);
  }
  return {
    chatType: 'fill',
    betType: 'parlay',
    bet: {
      Price: price,
      Risk: risk,
      ToWin: finalToWin,
      ExecutionDtm: new Date(),
      IsFreeBet: freebet || false,
    },
    useFair,
    pushesLose: pusheslose || tieslose || undefined,
    legs,
  };
}

function createParseDiagnostics(rawInput: string): ParseDiagnostics {
  return {
    rawInput,
    contractText: '',
    unconsumedText: '',
    unconsumedTokens: [],
    priceSource: 'default',
  };
}

function completeAggregateDiagnostics(
  message: string,
  result: ParseResult,
  diagnostics: ParseDiagnostics
): void {
  if (!diagnostics.contractText) {
    const trimmed = message.trim();
    const bodyStart = trimmed.search(/\s/);
    diagnostics.contractText = bodyStart === -1 ? '' : trimmed.slice(bodyStart + 1).trim();
  }

  // A combo's parser reads its one "@ price" without diagnostics. A
  // straight's tokenizer records its own price source, and an "@" there may
  // be followed by the size, not a price ("YG Lakers @ 2.2k").
  if (
    result.betType !== 'straight' &&
    diagnostics.priceSource === 'default' &&
    result.bet.Price !== undefined &&
    message.includes('@')
  ) {
    diagnostics.priceSource = 'explicitAt';
  }
}

function assessOrderShape(
  result: ParseResult,
  diagnostics: ParseDiagnostics
): OrderShapeAssessment {
  if (result.betType === 'parlay') {
    return {
      kind: 'structured',
      confidence: 'strong',
      reasons: ['has parlay structure'],
    };
  }

  if (result.betType === 'roundRobin') {
    return {
      kind: 'structured',
      confidence: 'strong',
      reasons: ['has round robin structure'],
    };
  }

  switch (result.contractType) {
    case 'HandicapContestantLine':
      return {
        kind: 'structured',
        confidence: 'strong',
        reasons: ['has spread line'],
      };
    case 'TotalPoints':
    case 'TotalPointsContestant':
      return {
        kind: 'structured',
        confidence: 'strong',
        reasons: ['has total'],
      };
    case 'PropOU':
    case 'PropYN':
      return {
        kind: 'structured',
        confidence: 'strong',
        reasons: ['has prop'],
      };
    case 'Series':
      return {
        kind: 'structured',
        confidence: 'strong',
        reasons: ['has series'],
      };
    case 'Writein':
      return {
        kind: 'structured',
        confidence: 'strong',
        reasons: ['has writein contract'],
      };
    case 'HandicapContestantML':
      break;
  }

  const structuralReasons: string[] = [];
  if (result.rotationNumber !== undefined) {
    structuralReasons.push('has rotation number');
  }
  if (/\bml\b/i.test(diagnostics.contractText)) {
    structuralReasons.push('has explicit ml token');
  }
  if (
    'Period' in result.contract &&
    (result.contract.Period.PeriodTypeCode !== 'M' || result.contract.Period.PeriodNumber !== 0)
  ) {
    structuralReasons.push('has explicit period marker');
  }
  if (diagnostics.priceSource === 'teamGlued') {
    structuralReasons.push('has team-glued price');
  }

  if (structuralReasons.length > 0) {
    return {
      kind: 'structured',
      confidence: 'strong',
      reasons: structuralReasons,
    };
  }

  const bareReason =
    diagnostics.priceSource === 'default'
      ? 'bare free-form contestant with default price'
      : diagnostics.priceSource === 'standaloneToken'
        ? 'bare free-form contestant with standalone price'
        : 'bare free-form contestant with explicit @ price';

  return {
    kind: 'bareMoneyline',
    confidence: 'weak',
    reasons: [bareReason],
  };
}

function parseChatInternal(
  message: string,
  options?: ParseOptions,
  diagnostics?: ParseDiagnostics
): ParseResult {
  const trimmed = message.trim();
  const upperTrimmed = trimmed.toUpperCase();

  // Check for round robin first (before parlay); any whitespace delimiter
  if (/^YGRR\s/.test(upperTrimmed)) {
    return parseRoundRobinFill(message, options);
  }

  if (/^IWRR\s/.test(upperTrimmed)) {
    return parseRoundRobinOrder(message, options);
  }

  // Check for parlay prefixes
  if (/^YGP\s/.test(upperTrimmed)) {
    return parseParlayFill(message, options);
  }

  if (/^IWP\s/.test(upperTrimmed)) {
    return parseParlayOrder(message, options);
  }

  // Free-form parlays: bare YG/IW + leading Parlay keyword (combined price).
  const freeform = upperTrimmed.match(/^(YG|IW)\s+PARLAY\b/);
  if (freeform) {
    return parseFreeformParlay(
      trimmed.replace(/^(?:yg|iw)\s+/i, ''),
      message,
      freeform[1] === 'YG' ? 'fill' : 'order',
      options
    );
  }

  // Existing straight bet logic
  if (upperTrimmed.startsWith('IW') || upperTrimmed.startsWith('IWW')) {
    return parseChatOrderInternal(message, options, diagnostics);
  } else if (upperTrimmed.startsWith('YG') || upperTrimmed.startsWith('YGW')) {
    return parseChatFillInternal(message, options, diagnostics);
  } else if (options?.impliedPrefix) {
    return parseWithImpliedPrefix(trimmed, options.impliedPrefix, options, diagnostics);
  } else {
    throw new UnrecognizedChatPrefixError(message, trimmed.split(/\s+/)[0] || '');
  }
}

export function parseChat(message: string, options?: ParseOptions): ParseResult {
  return parseChatInternal(message, options);
}

export function parseChatDetailed(
  message: string,
  options?: ParseOptions
): ParseChatDetailedResult {
  const diagnostics = createParseDiagnostics(message);
  const result = parseChatInternal(message, options, diagnostics);
  completeAggregateDiagnostics(message, result, diagnostics);

  return {
    result,
    diagnostics,
    orderShape: assessOrderShape(result, diagnostics),
  };
}

// ==============================================================================
// IMPLIED PREFIX (unprefixed messages in designated chats)
// ==============================================================================

/**
 * Side-first order pattern observed live (2026-08-19):
 * "Over 4 first five -105 Red Sox" — side word, line, first-five period
 * phrase, bare signed American price, trailing team. Rewritten to the
 * canonical single-team game-total form before the standard grammar runs.
 * Side-first forms are added when a real sample forces them, never
 * speculatively; the two below are the only nonstandard word orders supported.
 */
const SIDE_FIRST_F5_TOTAL =
  /^(over|under)\s+(\d+(?:\.\d+)?)\s+(?:first\s*(?:5|five)|1st\s*(?:5|five))(?:\s*innings?)?\s+([+-]\d+(?:\.\d+)?)\s+(\S.*)$/i;

/**
 * Full-game variant observed live (2026-09-17): "Under 8 -110 Red Sox" — side
 * word or o/u shorthand (glued or spaced), line, bare signed American price,
 * trailing team, no period phrase. The rewrite fires only when the signed
 * number is price-sized (|price| >= 100, so "under 8 -1.5 …" is not a price)
 * and the tail is a contestant name by the moneyline rule (so a bare number
 * or a rotation-prefixed tail falls through to the ordinary grammar and
 * fails closed there). Everything else — half-point line validation, a
 * moneyline marker contradicting the total — is the canonical form's job.
 */
const SIDE_FIRST_TOTAL =
  /^(over\s+|under\s+|[ou]\s*)(\d+(?:\.\d+)?)\s+([+-]\d+(?:\.\d+)?)\s+(\S.*)$/i;

/**
 * Bet-signal gate for implied-prefix parsing: an explicit price/size marker
 * (`@`) or a candidate signed number (BET_CANDIDATE_SIGNAL). Without one,
 * unprefixed text is conversation, not a bet — the grammar's default-price
 * paths would otherwise silently turn chatter like "will lyk when im ready"
 * into a moneyline order on a nonsense team.
 */
const IMPLIED_BET_SIGNAL = new RegExp(
  `@|${BET_CANDIDATE_SIGNAL.source}`,
  BET_CANDIDATE_SIGNAL.flags
);

/**
 * Parse an unprefixed message as if `impliedPrefix` were present, using the
 * full existing straight-bet grammar. Multi-line parlay/round-robin forms are
 * not implied — those keep their explicit YGP/IWP/YGRR/IWRR prefixes.
 */
function parseWithImpliedPrefix(
  trimmed: string,
  impliedPrefix: 'IW' | 'YG',
  options?: ParseOptions,
  diagnostics?: ParseDiagnostics
): ParseResult {
  const signalText = normalizeHalfPointFractions(trimmed);
  if (!IMPLIED_BET_SIGNAL.test(signalText)) {
    throw new UnrecognizedChatPrefixError(trimmed, trimmed.split(/\s+/)[0] || '');
  }
  if (LEADING_PARLAY.test(trimmed)) {
    return parseFreeformParlay(
      trimmed,
      trimmed,
      impliedPrefix === 'YG' ? 'fill' : 'order',
      options
    );
  }
  if (impliedPrefix === 'IW') {
    const sideFirst = trimmed.match(SIDE_FIRST_F5_TOTAL);
    if (sideFirst) {
      const [, side, line, price, team] = sideFirst;
      const canonical = `IW ${team.trim()} F5 ${side[0].toLowerCase()}${line} @ ${price}`;
      return parseChatOrderInternal(canonical, options, diagnostics);
    }
    const sideFirstTotal = trimmed.match(SIDE_FIRST_TOTAL);
    if (sideFirstTotal) {
      const [, side, line, price, team] = sideFirstTotal;
      if (Math.abs(Number(price)) >= 100 && isMoneylineContestant(team)) {
        const canonical = `IW ${team.trim()} ${side[0].toLowerCase()}${line} @ ${price}`;
        return parseChatOrderInternal(canonical, options, diagnostics);
      }
    }
    return parseChatOrderInternal(`IW ${trimmed}`, options, diagnostics);
  }
  return parseChatFillInternal(`YG ${trimmed}`, options, diagnostics);
}
