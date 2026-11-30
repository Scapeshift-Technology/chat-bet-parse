/**
 * Unit tests for chat-bet-parse parsers
 * Tests all contract types and error scenarios from EBNF grammar
 */

import {
  parseChat,
  parseChatDetailed,
  parseChatOrder,
  parseChatFill,
  isWritein,
  isParlay,
  isRoundRobin,
  ChatBetParseError,
  InvalidContractTypeError,
  InvalidLineValueError,
  BET_CANDIDATE_SIGNAL,
} from '../../src/index';

// Import test types
import {
  TestCase,
  ErrorTestCase,
  ParlayTestCase,
  RoundRobinTestCase,
  NcrNotationTestCase,
  NcrNotationErrorTestCase,
} from '../fixtures/types';

// Import test fixtures directly from individual files
import { edgeCaseTestCases } from '../fixtures/edge-cases.fixtures';
import { errorTestCases, writeinErrorTestCases } from '../fixtures/error-cases.fixtures';
import { eventDateTestCases } from '../fixtures/event-date.fixtures';
import { eventDateErrorTestCases } from '../fixtures/event-date-errors.fixtures';
import {
  gameSequenceTestCases,
  enhancedGameNumberTestCases,
} from '../fixtures/game-sequence.fixtures';
import { gameTotalsTestCases } from '../fixtures/game-totals.fixtures';
import { individualContestantTestCases } from '../fixtures/individual-contestants.fixtures';
import { moneylinesTestCases } from '../fixtures/moneylines.fixtures';
import { periodParsingTestCases } from '../fixtures/period-parsing.fixtures';
import { priceParsingTestCases } from '../fixtures/price-parsing.fixtures';
import { propsYNTestCases, propsOUTestCases } from '../fixtures/props.fixtures';
import { seriesTestCases } from '../fixtures/series.fixtures';
import { orderSizeTestCases, fillSizeTestCases } from '../fixtures/size-parsing.fixtures';
import { specialFormatsTestCases } from '../fixtures/special-formats.fixtures';
import { sportLeagueInferenceTestCases } from '../fixtures/sport-league-inference.fixtures';
import { spreadsTestCases } from '../fixtures/spreads.fixtures';
import { teamTotalsTestCases } from '../fixtures/team-totals.fixtures';
import { impliedPrefixTestCases } from '../fixtures/implied-prefix.fixtures';
import { writeinTestCases } from '../fixtures/writein.fixtures';
import { parlayTestCases } from '../fixtures/parlay.fixtures';
import { parlayErrorTestCases } from '../fixtures/parlay-errors.fixtures';
import { ncrNotationTestCases, ncrNotationErrorTestCases } from '../fixtures/ncr-notation.fixtures';
import { roundRobinTestCases } from '../fixtures/round-robin.fixtures';
import { roundRobinErrorTestCases } from '../fixtures/round-robin-errors.fixtures';

// Import nCr parser for unit tests
import { parseNcrNotation } from '../../src/parsers/ncr';
import { parsePeriod, parseTeams } from '../../src/parsers/utils';

/**
 * HELPER FUNCTIONS FOR DRY TEST ASSERTIONS
 */

/**
 * Asserts equality only if expected value is defined
 */
function expectIfDefined<T>(actual: T, expected: T | undefined): void {
  if (expected !== undefined) {
    expect(actual).toBe(expected);
  }
}

/**
 * Asserts that a contract has a property with the expected value
 */
function expectContractProperty<T>(
  contract: any,
  propertyName: string,
  expectedValue: T | undefined
): void {
  if (expectedValue !== undefined) {
    expect(propertyName in contract).toBe(true);
    if (propertyName in contract) {
      expect(contract[propertyName]).toBe(expectedValue);
    }
  }
}

/**
 * Validates a single leg (used by both parlay and round robin validation)
 */
function validateLeg(actualLeg: any, expectedLeg: any): void {
  // Each leg must be a straight bet
  expect('contract' in actualLeg).toBe(true);
  if (!('contract' in actualLeg)) return;

  // Validate leg properties
  expect(actualLeg.contractType).toBe(expectedLeg.contractType);
  expect(actualLeg.bet.Price).toBe(expectedLeg.price);

  // Validate leg contract details
  if (expectedLeg.team) {
    expect('Contestant' in actualLeg.contract && actualLeg.contract.Contestant).toBe(
      expectedLeg.team
    );
  }
  if (expectedLeg.teams) {
    expect(actualLeg.contract.Match.Team1).toBe(expectedLeg.teams[0]);
    if (expectedLeg.teams[1]) {
      expect(actualLeg.contract.Match.Team2).toBe(expectedLeg.teams[1]);
    }
  }

  // Individual player prop fields
  expectIfDefined(actualLeg.contract.Match?.Player, expectedLeg.player);
  expectIfDefined(actualLeg.contract.Match?.PlayerTeam, expectedLeg.playerTeam);

  // Line and over/under
  expectContractProperty(actualLeg.contract, 'Line', expectedLeg.line);
  expectContractProperty(actualLeg.contract, 'IsOver', expectedLeg.isOver);

  // Other fields
  expectIfDefined(actualLeg.rotationNumber, expectedLeg.rotationNumber);
  expectIfDefined(actualLeg.contract.Match?.DaySequence, expectedLeg.daySequence);
  expectIfDefined(actualLeg.contract.Sport, expectedLeg.sport);
  expectIfDefined(actualLeg.contract.League, expectedLeg.league);

  // Period validation
  if (expectedLeg.period) {
    expect(actualLeg.contract.Period.PeriodTypeCode).toBe(expectedLeg.period.PeriodTypeCode);
    expect(actualLeg.contract.Period.PeriodNumber).toBe(expectedLeg.period.PeriodNumber);
  }

  // Event date
  if (expectedLeg.eventDate) {
    expect(actualLeg.contract.Match.Date).toEqual(expectedLeg.eventDate);
  }

  // Writein-specific validations
  expectContractProperty(actualLeg.contract, 'Description', expectedLeg.description);
  if (expectedLeg.writeinEventDate) {
    expect('EventDate' in actualLeg.contract && actualLeg.contract.EventDate).toEqual(
      expectedLeg.writeinEventDate
    );
  }
}

/**
 * Generic test function that validates a parsed result against expected values
 */
function validateTestCase(testCase: TestCase) {
  const options =
    testCase.referenceDate || testCase.impliedPrefix
      ? {
          ...(testCase.referenceDate ? { referenceDate: testCase.referenceDate } : {}),
          ...(testCase.impliedPrefix ? { impliedPrefix: testCase.impliedPrefix } : {}),
        }
      : undefined;
  const result = parseChat(testCase.input, options);

  // Basic result structure
  expect(result.chatType).toBe(testCase.expectedChatType);
  expect(result.contractType).toBe(testCase.expectedContractType);

  // Bet details
  expect(result.bet.Price).toBe(testCase.expectedPrice);
  expectIfDefined(result.bet.Size, testCase.expectedSize);
  expectIfDefined(result.bet.Risk, testCase.expectedRisk);
  expectIfDefined(result.bet.ToWin, testCase.expectedToWin);

  // ExecutionDtm - fills have it, orders don't
  if (testCase.expectedChatType === 'fill') {
    expect(result.bet.ExecutionDtm).toBeInstanceOf(Date);
  } else {
    expect(result.bet.ExecutionDtm).toBeUndefined();
  }

  // Contract details - different handling for different contract types
  if (isWritein(result.contract)) {
    // Writein-specific validations
    if (testCase.expectedEventDate !== undefined) {
      expect(result.contract.EventDate).toEqual(testCase.expectedEventDate);
    }
    expectIfDefined(result.contract.Description, testCase.expectedDescription);
  } else {
    // Regular contracts with Match property
    expectIfDefined(result.contract.Match.Team1, testCase.expectedTeam1);
    expectIfDefined(result.contract.Match.Team2, testCase.expectedTeam2);
    expectIfDefined(result.contract.Match.Player, testCase.expectedPlayer);
    expectIfDefined(result.contract.Match.PlayerTeam, testCase.expectedPlayerTeam);
    expectIfDefined(result.contract.Match.DaySequence, testCase.expectedDaySequence);
  }

  // Rotation number
  if (testCase.expectedRotationNumber !== undefined) {
    expect(result.rotationNumber).toBe(testCase.expectedRotationNumber);
    expect(result.contract).toHaveProperty('RotationNumber', testCase.expectedRotationNumber);
  } else {
    expect(result.contract).not.toHaveProperty('RotationNumber');
  }

  // Period info
  if (testCase.expectedPeriod !== undefined) {
    expect('Period' in result.contract).toBe(true);
    if ('Period' in result.contract) {
      expect(result.contract.Period.PeriodTypeCode).toBe(testCase.expectedPeriod.PeriodTypeCode);
      expect(result.contract.Period.PeriodNumber).toBe(testCase.expectedPeriod.PeriodNumber);
    }
  }

  // Contract-specific fields using helper
  expectContractProperty(result.contract, 'Line', testCase.expectedLine);
  expectContractProperty(result.contract, 'IsOver', testCase.expectedIsOver);
  expectContractProperty(result.contract, 'IsYes', testCase.expectedIsYes);
  expectContractProperty(result.contract, 'TiesLose', testCase.expectedTiesLose);
  expectContractProperty(result.contract, 'Prop', testCase.expectedProp);
  expectContractProperty(result.contract, 'SeriesLength', testCase.expectedSeriesLength);
  expectContractProperty(result.contract, 'ContestantType', testCase.expectedContestantType);

  // Sport and League fields (same for both writein and regular contracts)
  expectIfDefined(result.contract.Sport, testCase.expectedSport);
  if (testCase.expectedSportSource !== undefined) {
    expect(result.contract).toHaveProperty('SportSource', testCase.expectedSportSource);
  }
  expectIfDefined(result.contract.League, testCase.expectedLeague);

  // Event date for regular contracts (in addition to writeins)
  if (!isWritein(result.contract) && testCase.expectedEventDate !== undefined) {
    expect(result.contract.Match.Date).toEqual(testCase.expectedEventDate);
  }

  // Free bet flag
  expectIfDefined(result.bet.IsFreeBet, testCase.expectedFreeBet);
}

/**
 * Generic error test function
 */
function validateErrorTestCase(testCase: ErrorTestCase) {
  expect(() => parseChat(testCase.input)).toThrow();

  try {
    parseChat(testCase.input);
  } catch (error) {
    expect(error).toBeInstanceOf(ChatBetParseError);
    expect(error.name).toBe(testCase.expectedErrorType);
    expect(error.message).toContain(testCase.expectedErrorMessage);
    expect(error.rawInput).toBe(testCase.input);
  }
}

/**
 * Parlay test validation function
 */
function validateParlayTestCase(testCase: ParlayTestCase) {
  const options = testCase.referenceDate ? { referenceDate: testCase.referenceDate } : undefined;
  const result = parseChat(testCase.input, options);

  // Verify it's a parlay
  expect(isParlay(result)).toBe(true);
  if (!isParlay(result)) return; // Type guard

  // Validate parlay-level properties
  expect(result.chatType).toBe(testCase.expectedChatType);
  expectIfDefined(result.bet.Risk, testCase.expectedRisk);
  expectIfDefined(result.bet.ToWin, testCase.expectedToWin);
  expect(result.useFair).toBe(testCase.expectedUseFair);
  expectIfDefined(result.pushesLose, testCase.expectedPushesLose);
  expectIfDefined(result.bet.IsFreeBet, testCase.expectedFreeBet);

  // Validate leg count
  expect(result.legs).toHaveLength(testCase.expectedLegs.length);

  // Validate each leg using shared helper
  for (let i = 0; i < testCase.expectedLegs.length; i++) {
    validateLeg(result.legs[i], testCase.expectedLegs[i]);
  }
}

/**
 * Validation function for nCr notation unit tests
 */
function validateNcrTestCase(testCase: NcrNotationTestCase) {
  const result = parseNcrNotation(testCase.input, testCase.input);
  expect(result.totalLegs).toBe(testCase.expectedTotalLegs);
  expect(result.parlaySize).toBe(testCase.expectedParlaySize);
  expect(result.isAtMost).toBe(testCase.expectedIsAtMost);
}

/**
 * Validation function for nCr notation error tests
 */
function validateNcrErrorTestCase(testCase: NcrNotationErrorTestCase) {
  expect(() => parseNcrNotation(testCase.input, testCase.input)).toThrow();
  try {
    parseNcrNotation(testCase.input, testCase.input);
  } catch (error) {
    expect((error as Error).name).toBe(testCase.expectedErrorType);
    expect((error as Error).message).toContain(testCase.expectedErrorMessage);
  }
}

/**
 * Validation function for round robin integration tests
 */
function validateRoundRobinTestCase(testCase: RoundRobinTestCase) {
  const options = testCase.referenceDate ? { referenceDate: testCase.referenceDate } : undefined;
  const result = parseChat(testCase.input, options);

  // Verify it's a round robin
  expect(isRoundRobin(result)).toBe(true);
  if (!isRoundRobin(result)) return; // Type guard

  // Validate round robin-level properties
  expect(result.chatType).toBe(testCase.expectedChatType);
  expect(result.parlaySize).toBe(testCase.expectedParlaySize);
  expect(result.isAtMost).toBe(testCase.expectedIsAtMost);
  expect(result.riskType).toBe(testCase.expectedRiskType);
  expectIfDefined(result.bet.Risk, testCase.expectedRisk);
  expectIfDefined(result.bet.ToWin, testCase.expectedToWin);
  expect(result.useFair).toBe(testCase.expectedUseFair);
  expectIfDefined(result.pushesLose, testCase.expectedPushesLose);
  expectIfDefined(result.bet.IsFreeBet, testCase.expectedFreeBet);

  // Validate leg count
  expect(result.legs).toHaveLength(testCase.expectedLegs.length);

  // Validate each leg using shared helper
  for (let i = 0; i < testCase.expectedLegs.length; i++) {
    validateLeg(result.legs[i], testCase.expectedLegs[i]);
  }
}

describe('Chat Bet Parsing', () => {
  // Edge Cases
  describe('Edge Cases', () => {
    test.each(edgeCaseTestCases)('$description', validateTestCase);
  });

  // Event Dates
  describe('Event Dates', () => {
    test.each(eventDateTestCases)('$description', validateTestCase);
  });

  // Game Sequence
  describe('Game Sequence', () => {
    test.each(gameSequenceTestCases)('$description', validateTestCase);
  });

  // Enhanced Game Number
  describe('Enhanced Game Number', () => {
    test.each(enhancedGameNumberTestCases)('$description', validateTestCase);
  });

  // Game Totals
  describe('Game Totals', () => {
    test.each(gameTotalsTestCases)('$description', validateTestCase);
  });

  // Individual Contestants
  describe('Individual Contestants', () => {
    test.each(individualContestantTestCases)('$description', validateTestCase);
  });

  // Moneylines
  describe('Moneylines', () => {
    test.each(moneylinesTestCases)('$description', validateTestCase);
  });

  // Period Parsing
  describe('Period Parsing', () => {
    test.each(periodParsingTestCases)('$description', validateTestCase);

    test('parses ordinal inning with trailing period like the period-free variant', () => {
      const withPeriod = parseChat('YG 919 Tigers o0.5 1st. inning +113 = 10.0');
      const withoutPeriod = parseChat('YG 919 Tigers o0.5 1st inning +113 = 10.0');

      expect(withPeriod.chatType).toBe(withoutPeriod.chatType);
      expect(withPeriod.contractType).toBe(withoutPeriod.contractType);
      expect(withPeriod.rotationNumber).toBe(withoutPeriod.rotationNumber);
      expect(withPeriod.contract).toEqual(withoutPeriod.contract);
      expect(withPeriod.bet.Price).toBe(withoutPeriod.bet.Price);
      expect(withPeriod.bet.Size).toBe(withoutPeriod.bet.Size);
      expect(withPeriod.bet.Risk).toBe(withoutPeriod.bet.Risk);
      expect(withPeriod.bet.ToWin).toBe(withoutPeriod.bet.ToWin);
    });

    test('parsePeriod accepts ordinal inning token with trailing period', () => {
      expect(parsePeriod('1st. inning', '1st. inning')).toEqual({
        PeriodTypeCode: 'I',
        PeriodNumber: 1,
      });
    });
  });

  // Price Parsing
  describe('Price Parsing', () => {
    test.each(priceParsingTestCases)('$description', validateTestCase);
  });

  // Props (Yes/No)
  describe('Props (Yes/No)', () => {
    test.each(propsYNTestCases)('$description', validateTestCase);
  });

  // Props (Over/Under)
  describe('Props (Over/Under)', () => {
    test.each(propsOUTestCases)('$description', validateTestCase);
  });

  // Series
  describe('Series', () => {
    test.each(seriesTestCases)('$description', validateTestCase);
    test.each(seriesTestCases)('$description: Contestant is the whole team', testCase => {
      const contract = parseChat(testCase.input).contract;
      expect('Contestant' in contract && contract.Contestant).toBe(testCase.expectedTeam1);
    });
  });

  // Order Size Parsing
  describe('Order Size Parsing', () => {
    test.each(orderSizeTestCases)('$description', validateTestCase);
  });

  // Fill Size Parsing
  describe('Fill Size Parsing', () => {
    test.each(fillSizeTestCases)('$description', validateTestCase);
  });

  // Extended Size Parsing (tw, tp, risk, towin) - checks bet.Risk/ToWin instead of bet.Size
  // A trailing $-marked amount is an unambiguous size even without '=':
  // "yg orioles first 5 under 5.5 -105 $2500" failed MissingSizeForFillError
  // and the fill silently never got logged (live miss, 2026-08-30). The $
  // sigil is required — a bare trailing number stays an error rather than a
  // guess.
  describe('Trailing $-size without "="', () => {
    test('fill with standalone price and trailing $ size (live 2026-08-30 miss)', () => {
      const result = parseChat('yg orioles first 5 under 5.5 -105 $2500');
      expect(result.chatType).toBe('fill');
      expect(result.bet.Price).toBe(-105);
      expect(result.bet.Size).toBe(2500);
      expect(result.bet.Risk).toBe(2625);
      expect(result.bet.ToWin).toBe(2500);
    });

    test('trailing $-size leaves no unconsumed diagnostics', () => {
      const { diagnostics } = parseChatDetailed('yg orioles first 5 under 5.5 -105 $2500');
      expect(diagnostics.unconsumedTokens).toEqual([]);
    });

    test('fill with @ price and trailing $ size', () => {
      const result = parseChat('YG Padres ml @ -105 $2500');
      expect(result.chatType).toBe('fill');
      expect(result.bet.Price).toBe(-105);
      expect(result.bet.Size).toBe(2500);
    });

    test('trailing $-and-k combination', () => {
      const result = parseChat('YG Lakers ML -110 $2.5k');
      expect(result.bet.Size).toBe(2500);
    });

    test('order takes a trailing $ amount as stated size', () => {
      const result = parseChat('IW Yankees -120 $500');
      expect(result.chatType).toBe('order');
      expect(result.bet.Price).toBe(-120);
      expect(result.bet.Size).toBe(500);
    });

    test('bare trailing number without $ still fails for fills', () => {
      expect(() => parseChat('yg orioles first 5 under 5.5 -105 2500')).toThrow(
        ChatBetParseError
      );
    });

    test('explicit "=" size is unchanged and wins over the trailing rule', () => {
      const result = parseChat('yg orioles first 5 under 5.5 -107 = $2500');
      expect(result.bet.Price).toBe(-107);
      expect(result.bet.Size).toBe(2500);
      expect(result.bet.Risk).toBe(2675);
    });

    test('malformed $-token is not claimed — order keeps its prior clean parse', () => {
      // "$1,23" fails the size parser's comma validation; claiming it would
      // trade a clean order parse for InvalidSizeFormatError.
      const result = parseChat('IW Yankees -120 $1,23');
      expect(result.chatType).toBe('order');
      expect(result.bet.Price).toBe(-120);
      expect(result.bet.Size).toBeUndefined();
    });

    test('malformed $-token on a fill still reads as missing size', () => {
      expect(() => parseChat('yg orioles first 5 under 5.5 -105 $1,23')).toThrow(
        ChatBetParseError
      );
    });

    test('parlay leg trailing $-amount becomes leg size (deliberate; ticket math unaffected)', () => {
      const result = parseChat('YGP Lakers ml @ +120 $500 & Warriors ml @ -110 = $100');
      expect(isParlay(result)).toBe(true);
      const parlay = result as unknown as {
        bet: { Risk?: number; ToWin?: number };
        legs: Array<{ bet?: { Size?: number } }>;
      };
      // Ticket risk/to-win still come from the ticket-level "= $100".
      expect(parlay.bet.Risk).toBe(100);
      expect(parlay.legs[0].bet?.Size).toBe(500);
    });
  });

  describe('Extended Size Parsing', () => {
    test('tw syntax - risk with to-win override', () => {
      const result = parseChat('YG Lakers ML @ -105 = $110 tw $100');
      expect(result.chatType).toBe('fill');
      expect(result.bet.Price).toBe(-105);
      expect(result.bet.Risk).toBe(110);
      expect(result.bet.ToWin).toBe(100);
      expect(result.bet.Size).toBeUndefined();
    });

    test('"to win" syntax - same as tw', () => {
      const result = parseChat('YG Celtics -1.5 @ -110 = $115 to win $100');
      expect(result.chatType).toBe('fill');
      expect(result.bet.Price).toBe(-110);
      expect(result.bet.Risk).toBe(115);
      expect(result.bet.ToWin).toBe(100);
      expect(result.bet.Size).toBeUndefined();
    });

    test('tp syntax - calculates to-win from to-pay', () => {
      const result = parseChat('YG Warriors ML @ -121 = $120 tp $220');
      expect(result.chatType).toBe('fill');
      expect(result.bet.Price).toBe(-121);
      expect(result.bet.Risk).toBe(120);
      expect(result.bet.ToWin).toBe(100); // $220 - $120
      expect(result.bet.Size).toBeUndefined();
    });

    test('"to pay" syntax - same as tp', () => {
      const result = parseChat('YG Heat ML @ -111 = $110 to pay 0.230');
      expect(result.chatType).toBe('fill');
      expect(result.bet.Price).toBe(-111);
      expect(result.bet.Risk).toBe(110);
      expect(result.bet.ToWin).toBe(120); // $210 - $110
      expect(result.bet.Size).toBeUndefined();
    });

    test('risk keyword - explicit risk amount only, calculates toWin from price', () => {
      const result = parseChat('YG Knicks -2.5 @ -110 = risk $110');
      expect(result.chatType).toBe('fill');
      expect(result.bet.Price).toBe(-110);
      expect(result.bet.Risk).toBe(110);
      expect(result.bet.ToWin).toBe(100); // calculated from -110 odds
      expect(result.bet.Size).toBeUndefined();
    });

    test('towin keyword - explicit to-win amount only, calculates risk from price', () => {
      const result = parseChat('YG Bulls ML @ +150 = towin 0.150');
      expect(result.chatType).toBe('fill');
      expect(result.bet.Price).toBe(150);
      expect(result.bet.Risk).toBe(100); // calculated from +150 odds
      expect(result.bet.ToWin).toBe(150);
      expect(result.bet.Size).toBeUndefined();
    });

    test('backward compat - simple size syntax still works and populates Risk/ToWin', () => {
      const result = parseChat('YG Lakers ML @ -110 = 2.5');
      expect(result.chatType).toBe('fill');
      expect(result.bet.Price).toBe(-110);
      expect(result.bet.Size).toBe(2500); // decimal thousands
      expect(result.bet.Risk).toBe(2750); // 2500 * 110/100
      expect(result.bet.ToWin).toBe(2500);
    });
  });

  // Special Formats
  describe('Special Formats', () => {
    test.each(specialFormatsTestCases)('$description', validateTestCase);
  });

  // Sport/League Inference
  describe('Sport/League Inference', () => {
    test.each(sportLeagueInferenceTestCases)('$description', validateTestCase);
  });

  // Where contract.Sport came from: consumers rank an explicit sport above
  // their own defaults and a rotation-range guess below them.
  describe('Sport provenance (SportSource)', () => {
    const straightContract = (input: string) => {
      const result = parseChat(input);
      if (result.betType !== 'straight') throw new Error('expected a straight');
      return result.contract;
    };

    test.each([
      ['IW Baseball Yankees @ -120', 'Baseball', 'explicit'],
      ['IW league:NFL Dolphins @ +145', 'Football', 'league'],
      ['IW 457 league:NFL Dolphins @ +145', 'Football', 'league'],
      ['IW NBA Lakers @ +120', 'Basketball', 'league'],
      ['YG Rays 1st Inning o0.5 +127 = 15.0', 'Baseball', 'grammar'],
      ['YG 913 Rays 1st Inning o0.5 +127 = 15.0', 'Baseball', 'grammar'],
      ['YG 872 Rays 1st Inning o0.5 +127 = 15.0', 'Baseball', 'grammar'],
      ['IW 872 LAA TT o3.5 runs', 'Baseball', 'grammar'],
      // Grammar outranks a conflicting rotation-range guess
      ['YG 457 Rays 1st Inning o0.5 +127 = 15.0', 'Baseball', 'grammar'],
      ['IW 507 LAA TT o3.5 runs', 'Baseball', 'grammar'],
      // An inning period is baseball grammar on every contract type
      ['IW LAA 1st Inning TT o0.5', 'Baseball', 'grammar'],
      ['IW Rays 1st Inning +0', 'Baseball', 'grammar'],
      ['IW 457 CIN 1st inning first team to score', 'Baseball', 'grammar'],
      ['IW 457 B. Falter 1st inning hits o0.5', 'Baseball', 'grammar'],
      ['IW LAA TT o3.5 runs', 'Baseball', 'grammar'],
      ['IW 872 Athletics @ +145', 'Baseball', 'rotation'],
      ['IW 872 Baseball Athletics @ +145', 'Baseball', 'explicit'],
      ['IW 507 Basketball Lakers @ +120', 'Basketball', 'explicit'],
      // A named sport outranks a conflicting rotation-range guess
      ['IW 872 Football Dolphins @ +145', 'Football', 'explicit'],
      ['IW 457 Baseball Yankees @ -120', 'Baseball', 'explicit'],
      ['YGW league:MLB 2025-05-14 Cardinals win @ +150 = 1.0', 'Baseball', 'league'],
    ])('%s -> %s from %s', (input, sport, source) => {
      const contract = straightContract(input);
      expect(contract.Sport).toBe(sport);
      expect(contract).toHaveProperty('SportSource', source);
    });

    test('a yes/no prop keeps its inning period', () => {
      const contract = straightContract('IW CIN 1st inning first team to score');
      if (!('Period' in contract)) throw new Error('expected a period');
      expect(contract.Period).toEqual({ PeriodTypeCode: 'I', PeriodNumber: 1 });
    });

    test('an over/under prop takes its period out of the contestant', () => {
      const contract = straightContract('IW B. Falter 1st inning hits o0.5');
      if (!('Period' in contract)) throw new Error('expected a period');
      expect(contract.Period).toEqual({ PeriodTypeCode: 'I', PeriodNumber: 1 });
      expect(contract.Match.Player).toBe('B. Falter');
    });

    test.each(['IW Athletics @ +145', 'YG 913 Rays ml +100 = 1'])(
      '%s has no sport and no SportSource',
      input => {
        const contract = straightContract(input);
        expect(contract.Sport).toBeUndefined();
        expect(contract).not.toHaveProperty('SportSource');
      }
    );
  });

  // A bare moneyline marker is not a contestant: "YG 913 ml +100 = 1" used to
  // book a moneyline on a team named "ml".
  describe('A moneyline marker with no team throws', () => {
    test.each([
      'YG 913 ml +100 = 1',
      'YG 913 ML = 1',
      'YG ml +100 = 1',
      'IW ml',
      'YG 913 F5 ml +100 = 1',
      'YG 913 G1 ml = 1',
    ])('%s', input => {
      expect(() => parseChat(input)).toThrow(InvalidContractTypeError);
    });

    test('a named team with a trailing ML still parses', () => {
      const result = parseChat('YG 913 Rays ml +100 = 1');
      if (result.betType !== 'straight' || isWritein(result.contract)) {
        throw new Error('expected a straight match contract');
      }
      expect(result.contractType).toBe('HandicapContestantML');
      expect(result.contract.Match.Team1).toBe('Rays');
      expect(result.contract.RotationNumber).toBe(913);
    });
  });

  // Spreads
  describe('Spreads', () => {
    test.each(spreadsTestCases)('$description', validateTestCase);
  });

  // Team Totals
  describe('Team Totals', () => {
    test.each(teamTotalsTestCases)('$description', validateTestCase);
  });

  // Writein
  describe('Implied Prefix', () => {
    test.each(impliedPrefixTestCases)('$description', validateTestCase);

    test('unprefixed message without impliedPrefix still throws (default unchanged)', () => {
      expect(() => parseChat('Over 4 first five -105 Red Sox')).toThrow(ChatBetParseError);
    });

    test('chatter under implied IW throws, never silently parses', () => {
      expect(() => parseChat('will lyk when im ready', { impliedPrefix: 'IW' })).toThrow(
        ChatBetParseError
      );
    });

    test('date-like chatter (mid-token hyphen) under implied IW throws', () => {
      expect(() => parseChat('available 8-20', { impliedPrefix: 'IW' })).toThrow(ChatBetParseError);
    });

    test('range-like chatter under implied IW throws', () => {
      expect(() => parseChat('back around 3-4pm i think', { impliedPrefix: 'IW' })).toThrow(
        ChatBetParseError
      );
    });

    // Side-first full-game total, price before team (live 2026-09-17T00:02Z
    // counterparty order "Under 8 -110 Red Sox"). The rewrite is narrow:
    // side → unsigned line → signed American price (|price| >= 100) → a
    // validated team name, and nothing else.
    describe('side-first full-game total, price before team', () => {
      const opts = { impliedPrefix: 'IW' as const, referenceDate: new Date('2026-09-17T00:02Z') };

      test.each([
        ['Under 8 -110 Red Sox', 'Red Sox', 8, false, -110],
        ['Over 8 -110 Red Sox', 'Red Sox', 8, true, -110],
        ['u8.5 +105 Red Sox', 'Red Sox', 8.5, false, 105],
        ['O 8.5 -115 Red Sox', 'Red Sox', 8.5, true, -115],
        ['Under 220.5 -110 76ers', '76ers', 220.5, false, -110],
      ])('%s parses as a full-game single-team total with nothing left over', (input, team, line, isOver, price) => {
        const detailed = parseChatDetailed(input, opts);
        expect(detailed.result.chatType).toBe('order');
        expect(detailed.result.betType).toBe('straight');
        expect(detailed.result.contractType).toBe('TotalPoints');
        expect(detailed.result.bet.Price).toBe(price);
        expect(detailed.result.contract).toMatchObject({
          HasContestant: false,
          HasLine: true,
          Line: line,
          IsOver: isOver,
          Period: { PeriodTypeCode: 'M', PeriodNumber: 0 },
          Match: { Team1: team },
        });
        expect(isWritein(detailed.result.contract)).toBe(false);
        if (!isWritein(detailed.result.contract)) {
          expect(detailed.result.contract.Match.Team2).toBeUndefined();
        }
        expect(detailed.diagnostics.unconsumedText).toBe('');
      });

      test('a bare numeric tail is not a team', () => {
        expect(() => parseChat('Under 8 -110 76', opts)).toThrow(InvalidContractTypeError);
      });

      test('a rotation-prefixed tail is not a team', () => {
        expect(() => parseChat('Under 8 -110 872 Red Sox', opts)).toThrow(InvalidContractTypeError);
      });

      test('a signed number under 100 is not a price', () => {
        expect(() => parseChat('Under 8 -1.5 Red Sox', opts)).toThrow(InvalidContractTypeError);
      });

      test('an extra market marker after the team is rejected, never swallowed', () => {
        expect(() => parseChat('Under 8 -110 Red Sox ML', opts)).toThrow(InvalidContractTypeError);
      });

      test('half-point validation still applies to the rewritten line', () => {
        expect(() => parseChat('Under 8.3 -110 Red Sox', opts)).toThrow(InvalidLineValueError);
      });

      test('side-first forms stay implied-IW only', () => {
        expect(() => parseChat('Under 8 -110 Red Sox')).toThrow(ChatBetParseError);
        expect(() => parseChat('Under 8 -110 Red Sox', { impliedPrefix: 'YG' })).toThrow(
          ChatBetParseError
        );
      });
    });

    test('implied YG without size throws MissingSizeForFillError semantics', () => {
      expect(() => parseChat('872 Athletics @ +145', { impliedPrefix: 'YG' })).toThrow(
        ChatBetParseError
      );
    });

    // BET_CANDIDATE_SIGNAL is exported so downstream pre-parse gates can
    // mirror the implied-prefix bet signal from ONE definition (consumers
    // pin their local copy to this regex's source in a parity test).
    test('BET_CANDIDATE_SIGNAL accepts token-boundary and letter-glued signed numbers', () => {
      for (const text of ['Red Sox -1.5 -110', 'First 5 gurdians-128 ml', 'Angels+1.5']) {
        expect(BET_CANDIDATE_SIGNAL.test(text)).toBe(true);
      }
    });

    test('BET_CANDIDATE_SIGNAL rejects digit-glued ranges and plain chatter', () => {
      for (const text of [
        'available 8-20',
        'back around 3-4pm i think',
        'will lyk when im ready',
      ]) {
        expect(BET_CANDIDATE_SIGNAL.test(text)).toBe(false);
      }
    });
  });

  describe('Writein', () => {
    test.each(writeinTestCases)('$description', validateTestCase);
  });

  // Error Cases
  describe('Error Cases', () => {
    test.each(errorTestCases)('$description', validateErrorTestCase);
  });

  // Event Date Error Cases
  describe('Event Date Error Cases', () => {
    test.each(eventDateErrorTestCases)('$description', validateErrorTestCase);
  });

  // Writein Error Cases
  describe('Writein Error Cases', () => {
    test.each(writeinErrorTestCases)('$description', validateErrorTestCase);
  });

  // Parlays (Stage 2)
  describe('Parlays', () => {
    test.each(parlayTestCases)('$description', validateParlayTestCase);
  });

  // Parlay Error Cases (Stage 2)
  describe('Parlay Errors', () => {
    test.each(parlayErrorTestCases)('$description', validateErrorTestCase);
  });

  /**
   * Free-form parlays (live sample 2026-08-26, calchas order-triage chat):
   * "yg Parlay Cubs ml and over 8.5 @ +265 = $3500". Before this grammar
   * existed the straight path silently swallowed the whole text as a
   * moneyline contestant ("Parlay Cubs ml and") at the default -110 — a
   * wrong-contract fill. Shape: `Parlay <leg> and|& <leg> [...] @ <combined
   * price> [= size]`; legs carry NO per-leg prices (that is YGP/IWP's
   * shape), the single @ price prices the whole parlay.
   */
  describe('Free-form Parlays', () => {
    test('live sample: yg Parlay ... @ +265 = $3500 parses as a 2-leg parlay fill', () => {
      const result = parseChat('yg Parlay Cubs ml and over 8.5 @ +265 = $3500');
      expect(isParlay(result)).toBe(true);
      if (!isParlay(result)) return;
      expect(result.chatType).toBe('fill');
      expect(result.legs).toHaveLength(2);
      expect(result.legs[0].contract).toMatchObject({ HasContestant: true });
      // A team-less total leg inherits the nearest prior leg's game — the
      // human reading of "Cubs ml and over 8.5" is the Cubs game's total.
      // Without inheritance the straight grammar contestant-swallows
      // "over 8.5" into a moneyline on that literal string, and a no-name
      // leg can never be entity-matched downstream.
      expect(result.legs[1].contractType).toBe('TotalPoints');
      expect(result.legs[1].contract).toMatchObject({
        Match: { Team1: 'Cubs' },
        Line: 8.5,
        IsOver: true,
      });
      // Legs carry no individual prices — the combined price governs.
      expect(result.legs[0].bet.Price).toBeUndefined();
      expect(result.legs[1].bet.Price).toBeUndefined();
      expect(result.bet.Risk).toBe(3500);
      expect(result.bet.ToWin).toBe(9275); // 3500 × 2.65 from +265
      expect(result.useFair).toBe(true);
    });

    test('"and" is the ONLY separator — & stays team-name text and fails loudly', () => {
      // '&' is legal INSIDE team names (Texas A&M, William & Mary), so
      // treating it as a separator silently corrupts those into fake legs —
      // the same wrong-grading class this grammar exists to kill. An
      // &-separated message therefore keeps '&' in the leg text and dies on
      // the 2-leg minimum (loud, alert lane) instead of mis-booking.
      expect(() => parseChat('YG Parlay Cubs ml & over 8.5 @ +265 = $3500')).toThrow(
        /at least 2 legs/
      );
    });

    test('ampersand team names survive intact', () => {
      const result = parseChat('YG Parlay Texas A&M ml and over 48.5 @ +265 = $100');
      expect(isParlay(result)).toBe(true);
      if (!isParlay(result)) return;
      expect(result.legs).toHaveLength(2);
      expect(result.legs[0].contract).toMatchObject({ Match: { Team1: 'Texas A&M' } });
      const spaced = parseChat('YG Parlay William & Mary ml and over 120.5 @ +265 = $100');
      if (!isParlay(spaced)) throw new Error('expected parlay');
      expect(spaced.legs).toHaveLength(2);
      expect(spaced.legs[0].contract).toMatchObject({ Match: { Team1: 'William & Mary' } });
    });

    test('"N and a half" is a spoken line, not a leg boundary', () => {
      const result = parseChat('YG Parlay Cubs ml and over 8 and a half @ +265 = $3500');
      expect(isParlay(result)).toBe(true);
      if (!isParlay(result)) return;
      expect(result.legs).toHaveLength(2);
      expect(result.legs[1].contractType).toBe('TotalPoints');
      expect(result.legs[1].contract).toMatchObject({ Line: 8.5, IsOver: true });
    });

    test('combo prop phrases containing "and" are never severed into legs', () => {
      // Whatever the leg grammar makes of the prop text, the splitter must
      // yield exactly 2 legs — severing 'points and assists' silently mints
      // a phantom third leg, which is the corruption class under test.
      try {
        const result = parseChat(
          'YG Parlay Lebron points and assists over 40.5 and Cubs ml @ +500 = $100'
        );
        if (!isParlay(result)) throw new Error('expected parlay');
        expect(result.legs).toHaveLength(2);
      } catch (e) {
        // A leg-grammar rejection is acceptable (loud) — but it must be
        // about leg 1's prop text, never a phantom leg beyond 2.
        expect((e as Error).message).toMatch(/Leg [12]/);
      }
    });

    test('duplicate separators collapse instead of minting empty legs', () => {
      const result = parseChat('YG Parlay Cubs ml and and over 8.5 @ +265 = $3500');
      expect(isParlay(result)).toBe(true);
      if (!isParlay(result)) return;
      expect(result.legs).toHaveLength(2);
    });

    test('leading parlay-level keywords apply (freebet/tieslose)', () => {
      const free = parseChat('YG Parlay freebet:true Cubs ml and over 8.5 @ +265 = $3500');
      if (!isParlay(free)) throw new Error('expected parlay');
      expect(free.bet.IsFreeBet).toBe(true);
      const ties = parseChat('YG Parlay tieslose:true Cubs ml and over 8.5 @ +265 = $3500');
      if (!isParlay(ties)) throw new Error('expected parlay');
      expect(ties.pushesLose).toBe(true);
    });

    test('non-leading keyword-looking tokens throw instead of vanishing into a leg', () => {
      expect(() =>
        parseChat('YG Parlay Cubs ml and freebet:true over 8.5 @ +265 = $3500')
      ).toThrow(ChatBetParseError);
    });

    test('three legs split on and', () => {
      const result = parseChat('YG Parlay Cubs ml and Yankees ml and over 8.5 @ +600 = $1000');
      expect(isParlay(result)).toBe(true);
      if (!isParlay(result)) return;
      expect(result.legs).toHaveLength(3);
      expect(result.bet.ToWin).toBe(6000);
    });

    test('explicit to-win overrides the combined-price fair calculation', () => {
      const result = parseChat('YG Parlay Cubs ml and over 8.5 @ +265 = $3500 tw $9000');
      expect(isParlay(result)).toBe(true);
      if (!isParlay(result)) return;
      expect(result.bet.Risk).toBe(3500);
      expect(result.bet.ToWin).toBe(9000);
      expect(result.useFair).toBe(false);
    });

    test('fill without @ price parses when to-win is explicit', () => {
      const result = parseChat('YG Parlay Cubs ml and over 8.5 = $3500 tw $9000');
      expect(isParlay(result)).toBe(true);
      if (!isParlay(result)) return;
      expect(result.bet.Risk).toBe(3500);
      expect(result.bet.ToWin).toBe(9000);
    });

    test('IW order form carries the combined price, no size', () => {
      const result = parseChat('IW Parlay Cubs ml and over 8.5 @ +265');
      expect(isParlay(result)).toBe(true);
      if (!isParlay(result)) return;
      expect(result.chatType).toBe('order');
      expect(result.legs).toHaveLength(2);
      expect(result.bet.Price).toBe(265);
      expect(result.bet.Risk).toBeUndefined();
    });

    test('implied IW routes a leading Parlay token to the free-form grammar', () => {
      const result = parseChat('Parlay Cubs ml and over 8.5 @ +265', { impliedPrefix: 'IW' });
      expect(isParlay(result)).toBe(true);
      if (!isParlay(result)) return;
      expect(result.chatType).toBe('order');
      expect(result.bet.Price).toBe(265);
    });

    test('implied YG routes to the free-form fill grammar', () => {
      const result = parseChat('parlay Cubs ml and over 8.5 @ +265 = $3500', {
        impliedPrefix: 'YG',
      });
      expect(isParlay(result)).toBe(true);
      if (!isParlay(result)) return;
      expect(result.chatType).toBe('fill');
      expect(result.bet.Risk).toBe(3500);
    });

    test('direct straight-path calls throw loudly instead of contestant-swallowing', () => {
      expect(() => parseChatFill('YG Parlay Cubs ml and over 8.5 @ +265 = $3500')).toThrow(
        ChatBetParseError
      );
      expect(() => parseChatOrder('IW Parlay Cubs ml and over 8.5 @ +265')).toThrow(
        ChatBetParseError
      );
    });

    test('unprefixed Parlay text without impliedPrefix still throws (default unchanged)', () => {
      expect(() => parseChat('Parlay Cubs ml and over 8.5 @ +265')).toThrow(ChatBetParseError);
    });

    test('single leg throws: a parlay needs 2+ legs', () => {
      expect(() => parseChat('YG Parlay Cubs ml @ +265 = $3500')).toThrow(/at least 2 legs/);
    });

    test('per-leg @ prices throw and point to YGP/IWP', () => {
      expect(() =>
        parseChat('YG Parlay Cubs ml @ -115 and over 8.5 @ +265 = $3500')
      ).toThrow(/YGP|IWP|per-leg/i);
    });

    test('price-shaped signed integers inside a leg throw instead of reinterpreting', () => {
      expect(() => parseChat('YG Parlay gurdians-128 and over 8.5 @ +265 = $3500')).toThrow(
        ChatBetParseError
      );
    });

    test('spread lines inside legs are NOT price-shaped and parse fine', () => {
      const result = parseChat('YG Parlay Cubs +1.5 and over 8.5 @ +265 = $3500');
      expect(isParlay(result)).toBe(true);
      if (!isParlay(result)) return;
      expect(result.legs[0].contract).toMatchObject({ Line: 1.5 });
    });

    test('fill without size throws', () => {
      expect(() => parseChat('YG Parlay Cubs ml and over 8.5 @ +265')).toThrow(ChatBetParseError);
    });

    test('fill with size but neither price nor to-win throws', () => {
      expect(() => parseChat('YG Parlay Cubs ml and over 8.5 = $3500')).toThrow(ChatBetParseError);
    });

    test('order with a size section throws (orders are priced, not sized)', () => {
      expect(() => parseChat('IW Parlay Cubs ml and over 8.5 @ +265 = $3500')).toThrow(
        ChatBetParseError
      );
    });

    test('a leading team-less total leg throws — no game to inherit', () => {
      expect(() => parseChat('YG Parlay over 8.5 and Cubs ml @ +265 = $3500')).toThrow(
        ChatBetParseError
      );
    });

    test('implied fill with explicit tw and no @ parses (Parlay keyword is the bet signal)', () => {
      const result = parseChat('Parlay Cubs ml and over 8.5 = $3500 tw $9000', {
        impliedPrefix: 'YG',
      });
      expect(isParlay(result)).toBe(true);
      if (!isParlay(result)) return;
      expect(result.bet.ToWin).toBe(9000);
    });

    test('punctuated Parlay keyword still routes to the free-form grammar, never straight', () => {
      // The signal admits '^\s*parlay\b', so the router and straight-path
      // guards must recognize the same boundary — a mismatch lets
      // 'Parlay.' forms fall through to straight parsing where '.' is
      // legal team text and the missing price defaults to -110.
      const result = parseChat('Parlay. Cubs ml and over 8.5 @ +265', { impliedPrefix: 'IW' });
      expect(isParlay(result)).toBe(true);
      expect(() => parseChat('IW Parlay. @ -110')).toThrow(ChatBetParseError);
      expect(() => parseChat('YG Parlay. = $100')).toThrow(ChatBetParseError);
      expect(() => parseChat('Parlay...', { impliedPrefix: 'IW' })).toThrow(ChatBetParseError);
      expect(() => parseChatOrder('IW Parlay. Cubs ml @ -110')).toThrow(ChatBetParseError);
      // A team merely STARTING with the letters stays a normal straight bet.
      const team = parseChat('IW Parlayers ml @ -110');
      expect(team.betType).toBe('straight');
    });

    test('keyword-adjacent punctuation never dirties the first leg team', () => {
      // '&' and apostrophes are legal team characters, so junk left behind
      // by a too-narrow keyword strip silently parses as "& Cubs" — the
      // strip must consume at least everything the router boundary admits.
      for (const raw of [
        "Parlay& Cubs ml and over 8.5 @ +265",
        "Parlay' Cubs ml and over 8.5 @ +265",
        'Parlay: Cubs ml and over 8.5 @ +265',
      ]) {
        const result = parseChat(raw, { impliedPrefix: 'IW' });
        if (!isParlay(result)) throw new Error('expected parlay');
        expect(result.legs[0].contract).toMatchObject({ Match: { Team1: 'Cubs' } });
      }
    });

    test('priceless implied parlay order fails LOUDLY, never silently (live MSG#2749 shape)', () => {
      // "Parlay Cubs ml and over 8.5" with the price in a later message —
      // under the old grammar this contestant-swallowed into a phantom
      // straight order; now the keyword admits it and the parse fails loud
      // (operator alert lane), never silent, never a phantom.
      expect(() =>
        parseChat('Parlay Cubs ml and over 8.5', { impliedPrefix: 'IW' })
      ).toThrow(/combined @ price/);
    });
  });

  // nCr Notation Parsing (Unit Tests - Stage 3)
  describe('nCr Notation Parsing', () => {
    test.each(ncrNotationTestCases)('$description', validateNcrTestCase);
  });

  // nCr Notation Errors (Unit Tests - Stage 3)
  describe('nCr Notation Errors', () => {
    test.each(ncrNotationErrorTestCases)('$description', validateNcrErrorTestCase);
  });

  // Round Robins (Stage 3)
  describe('Round Robins', () => {
    test.each(roundRobinTestCases)('$description', validateRoundRobinTestCase);
  });

  // Round Robin Error Cases (Stage 3)
  describe('Round Robin Errors', () => {
    test.each(roundRobinErrorTestCases)('$description', validateErrorTestCase);
  });

  // Additional specific parser tests
  describe('Specific Parser Functions', () => {
    test('parseChatOrder should reject YG message', () => {
      expect(() => parseChatOrder('YG Padres/Pirates u0.5 @ +100 = 1.0')).toThrow(
        'Expected order (IW) message'
      );
    });

    test('parseChatFill should reject IW message', () => {
      expect(() => parseChatFill('IW Padres/Pirates u0.5 @ +100')).toThrow(
        'Expected fill (YG) message'
      );
    });

    test('parseTeams splits "A vs B" like "A/B" and leaves "vs" inside a word alone', () => {
      expect(parseTeams('Cavs vs Celtics', 'x')).toEqual({ team1: 'Cavs', team2: 'Celtics' });
      expect(parseTeams('Cavs Vs. Celtics', 'x')).toEqual({ team1: 'Cavs', team2: 'Celtics' });
      expect(parseTeams('Cavs/Celtics', 'x')).toEqual({ team1: 'Cavs', team2: 'Celtics' });
      expect(parseTeams('Cavs', 'x')).toEqual({ team1: 'Cavs' });
    });

    test('parseTeams stays linear over a long whitespace run (no separator backtracking)', () => {
      const input = `A${' '.repeat(100000)}B`;
      const start = Date.now();
      expect(() => parseTeams(input, input)).toThrow('Team name too long');
      expect(Date.now() - start).toBeLessThan(1000);
    });
  });
});

describe('Leading whitespace before prefixed messages', () => {
  const { parseChat } = require('../../src/index');

  // ExecutionDtm is stamped with new Date() at parse time, so it (like
  // rawInput) is normalized out of the equality check.
  const scrub = (r: any) => ({
    ...r,
    rawInput: undefined,
    bet: r.bet ? { ...r.bet, ExecutionDtm: undefined } : r.bet,
  });

  it.each([
    ['  YGP 872 Cardinals/Cubs o8.5 @ -110 & 701 Lakers @ +120 = $100', 'fill'],
    ['\nIWP Lakers @ +120 & Warriors @ -110', 'order'],
    ['  IWRR 4c2 Lakers @ +120 & Warriors @ -110 & Celtics @ +105 & Nets @ +115', 'order'],
    ['  YGRR 3c2 Lakers @ +120 & Warriors @ -110 & Celtics @ +105 = $100 per', 'fill'],
    ['\n  IW Yankees @ -110', 'order'],
    ['  YG Yankees @ -110 = $100', 'fill'],
    ['  IWW 12/25 NBA Lakers score 120+ points @ +200', 'order'],
  ])('parses %s identically to its trimmed form', (padded, chatType) => {
    const result = parseChat(padded);
    expect(result.chatType).toBe(chatType);
    expect(scrub(result)).toEqual(scrub(parseChat(padded.trim())));
  });
});

describe('Period word-phrases in totals (live 🙈 2026-08-28: "first 5 under 4-105")', () => {
  // Root causes fixed together because either alone leaves the live message
  // wrong: (1) detectContractType's totals branches only knew compact period
  // codes, so "first 5" routed to contestant-ML with the tail swallowed as a
  // contestant name; (2) the attached-price extractor only knew [ou]
  // shorthand, so a price glued to a word-form total ("under 4-105") stayed
  // in the text and the -110 default applied — booking risk 4400 on a -105
  // ticket.
  const asTotal = (input: string, line: number, isOver: boolean, price: number) => {
    const r = parseChat(input);
    expect(r.contractType).toBe('TotalPoints');
    expect((r.contract as any).Line).toBe(line);
    expect((r.contract as any).IsOver).toBe(isOver);
    expect((r.contract as any).Period).toEqual({ PeriodTypeCode: 'H', PeriodNumber: 1 });
    expect(r.bet!.Price).toBe(price);
    return r;
  };

  it('parses the live message verbatim (glued integer line-price)', () => {
    const r = asTotal('yg Astros first 5 under 4-105 = $4k', 4, false, -105);
    expect(r.bet!.Risk).toBe(4200);
    expect(r.bet!.ToWin).toBe(4000);
  });

  it.each([
    ['yg Astros first 5 under 4 -105 = $4k', 4, false, -105],
    ['yg Astros first 5 u4 -105 = $4k', 4, false, -105],
    ['yg Astros 1st 5 under 4.5 -105 = $4k', 4.5, false, -105],
    ['yg Astros first five over 8.5 +102 = $4k', 8.5, true, 102],
    ['yg Astros 1st half under 4 -105 = $4k', 4, false, -105],
    ['yg Astros first half over 8.5 -110 = $4k', 8.5, true, -110],
  ])('parses %s as an F5/H1 total', (input, line, isOver, price) => {
    asTotal(input as string, line as number, isOver as boolean, price as number);
  });

  it('extracts a price glued to a word-form total even with a compact period', () => {
    asTotal('yg Astros F5 under 4-105 = $4k', 4, false, -105);
  });

  it('extracts a glued price on a full-game word-form total', () => {
    const r = parseChat('yg Astros under 8.5-105 = $4k');
    expect(r.contractType).toBe('TotalPoints');
    expect((r.contract as any).Line).toBe(8.5);
    expect(r.bet!.Price).toBe(-105);
  });

  it('normalizes second-half phrases too', () => {
    const r = parseChat('yg Vanderbilt second half under 24.5 -105 = $1k');
    expect(r.contractType).toBe('TotalPoints');
    expect((r.contract as any).Period).toEqual({ PeriodTypeCode: 'H', PeriodNumber: 2 });
    expect(r.bet!.Price).toBe(-105);
  });

  it('leaves [ou] shorthand attached-price behavior byte-identical', () => {
    const r = parseChat('yg Astros F5 u4.5-105 = $4k');
    expect(r.contractType).toBe('TotalPoints');
    expect((r.contract as any).Line).toBe(4.5);
    expect(r.bet!.Price).toBe(-105);
  });

  it('word phrases join the same reserved-vocabulary class as the compact codes', () => {
    // A contestant consisting solely of a period phrase fails loudly with
    // the SAME empty-team error the compact code always produced — the word
    // forms become reserved words exactly like F5/H1/H2 already were, never
    // a silent reinterpretation. (Codex review 2026-08-29: pinned as a
    // deliberate equivalence, not a regression.)
    expect(() => parseChat('YG First Five @ -105 = $100')).toThrow('Team name cannot be empty');
    expect(() => parseChat('YG F5 @ -105 = $100')).toThrow('Team name cannot be empty');
  });

  it('leaves prop phrases containing "first" untouched', () => {
    const scorer = parseChat('IW Chiefs first td scorer Kelce @ +200');
    expect(scorer.contractType).toBe('PropYN');
    expect((scorer.contract as any).Contestant).toBe('Chiefs first td scorer Kelce');
    const firstToScore = parseChat('YG first team to score Chiefs @ -110 = $100');
    expect(firstToScore.contractType).toBe('PropYN');
    expect((firstToScore.contract as any).Contestant).toBe('first team to score Chiefs');
  });

  it('parses the "first 5 innings" suffix form as a total', () => {
    const r = parseChat('yg Astros first 5 innings under 4 -105 = $4k');
    expect(r.contractType).toBe('TotalPoints');
    expect((r.contract as any).Period).toEqual({ PeriodTypeCode: 'H', PeriodNumber: 1 });
    expect(r.bet!.Price).toBe(-105);
  });

  it('still routes word-period moneylines to contestant-ML', () => {
    const r = parseChat('yg Astros first 5 -105 = $4k');
    expect(r.contractType).toBe('HandicapContestantML');
    expect((r.contract as any).Period).toEqual({ PeriodTypeCode: 'H', PeriodNumber: 1 });
    expect(r.bet!.Price).toBe(-105);
  });
});
