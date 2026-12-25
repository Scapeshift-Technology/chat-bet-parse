/**
 * Test fixtures for error cases
 * Tests various invalid inputs and expected error types
 */

import { ErrorTestCase } from './types';

export const errorTestCases: ErrorTestCase[] = [
  // Invalid prefixes
  {
    description: 'Invalid chat prefix',
    input: 'XX Padres/Pirates u0.5 @ +100',
    expectedErrorType: 'UnrecognizedChatPrefixError',
    expectedErrorMessage: 'Unrecognized chat prefix: "XX"'
  },

  // Missing size for fills
  {
    description: 'Missing size for YG bet',
    input: 'YG Padres/Pirates u0.5 @ +100',
    expectedErrorType: 'MissingSizeForFillError',
    expectedErrorMessage: 'Fill (YG/YGP/YGRR) messages require a size'
  },

  // Invalid prices
  {
    description: 'Invalid price format',
    input: 'IW LAA TT o3.5 @ invalid',
    expectedErrorType: 'InvalidPriceFormatError',
    expectedErrorMessage: 'Invalid USA price format: "invalid"'
  },
  {
    description: 'Empty price',
    input: 'IW LAA TT o3.5 @ ',
    expectedErrorType: 'InvalidChatFormatError',
    expectedErrorMessage: 'No contract details found'
  },

  // Invalid sizes
  {
    description: 'Invalid size format for order',
    input: 'IW LAA TT o3.5 @ -110 = invalid',
    expectedErrorType: 'InvalidSizeFormatError',
    expectedErrorMessage: 'Invalid size format: "= invalid"'
  },
  {
    description: 'Negative size',
    input: 'YG LAA TT o3.5 @ -110 = -1.0',
    expectedErrorType: 'InvalidSizeFormatError',
    expectedErrorMessage: 'Invalid size format: "= -1.0"'
  },
  {
    description: 'Invalid comma placement - comma after two digits (20,30)',
    input: 'YG LAA TT o3.5 @ -110 = 20,30',
    expectedErrorType: 'InvalidSizeFormatError',
    expectedErrorMessage: 'Invalid comma placement in number: "20,30"'
  },
  {
    description: 'Invalid comma placement - comma after one digit (1,2345)',
    input: 'YG LAA TT o3.5 @ -110 = 1,2345',
    expectedErrorType: 'InvalidSizeFormatError',
    expectedErrorMessage: 'Invalid comma placement in number: "1,2345"'
  },
  {
    description: 'Invalid comma placement - comma before last two digits (123,45)',
    input: 'YG LAA TT o3.5 @ -110 = 123,45',
    expectedErrorType: 'InvalidSizeFormatError',
    expectedErrorMessage: 'Invalid comma placement in number: "123,45"'
  },
  {
    description: 'Invalid comma placement with dollar sign ($1,23)',
    input: 'YG LAA TT o3.5 @ -110 = $1,23',
    expectedErrorType: 'InvalidSizeFormatError',
    expectedErrorMessage: 'Invalid comma placement in number: "$1,23"'
  },
  {
    description: 'Multiple commas with invalid spacing (1,23,456)',
    input: 'YG LAA TT o3.5 @ -110 = 1,23,456',
    expectedErrorType: 'InvalidSizeFormatError',
    expectedErrorMessage: 'Invalid comma placement in number: "1,23,456"'
  },

  // Invalid lines
  {
    description: 'Line not divisible by 0.5',
    input: 'IW LAA TT o3.3 @ -110',
    expectedErrorType: 'InvalidLineValueError',
    expectedErrorMessage: 'Invalid line value: 3.3. Line must be divisible by 0.5'
  },

  // Invalid rotation numbers
  {
    description: 'Invalid rotation number',
    input: 'YG abc Athletics @ 4k',
    expectedErrorType: 'InvalidRotationNumberError',
    expectedErrorMessage: 'Invalid rotation number: "abc"'
  },
  {
    description: 'Rotation number too large',
    input: 'YG 99999 Athletics @ 4k',
    expectedErrorType: 'InvalidRotationNumberError',
    expectedErrorMessage: 'Invalid rotation number: "99999"'
  },

  // Invalid periods
  {
    description: 'Invalid period format',
    input: 'IW Padres/Pirates 99th inning u0.5 @ +100',
    expectedErrorType: 'InvalidPeriodFormatError',
    expectedErrorMessage: 'Invalid period format: "99th inning"'
  },

  // Invalid game numbers - removed since we now only extract valid patterns
  // 'Gx' is no longer treated as an invalid game number, just part of the team name

  // Invalid teams
  {
    description: 'Empty team name',
    input: 'IW  TT o3.5 @ -110',
    expectedErrorType: 'InvalidTeamFormatError',
    expectedErrorMessage: 'Team name cannot be empty'
  },
  {
    description: 'Duplicate teams in Team1/Team2 format',
    input: 'YG MIN/MIN 1st inning o0.5 @ +130 = 3.75',
    expectedErrorType: 'InvalidTeamFormatError',
    expectedErrorMessage: 'Team1 and Team2 cannot be the same: "MIN"'
  },
  {
    description: 'Series bet with a glued-junk team prefix is not skipped to an empty team (issue #9)',
    input: 'YG Yankees+105 series @ -120 = 1k',
    expectedErrorType: 'InvalidTeamFormatError',
    expectedErrorMessage: 'Invalid team format: "Yankees+105"'
  },
  {
    description: 'Series bet with no team at all',
    input: 'YG series @ -120 = 1k',
    expectedErrorType: 'InvalidTeamFormatError',
    expectedErrorMessage: 'Team name cannot be empty'
  },

  // Message too short
  {
    description: 'Message too short',
    input: 'IW',
    expectedErrorType: 'InvalidChatFormatError',
    expectedErrorMessage: 'Message too short'
  },

  // Prop validation errors
  {
    description: 'PropOU without line (passing yards)',
    input: 'IW Player123 passing yards @ -115',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'PassingYards props require an over/under line'
  },
  {
    description: 'PropYN with line (first to score)',
    input: 'IW CIN first team to score o1.5 @ -115',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'FirstToScore props cannot have a line - they are yes/no bets only'
  },
  {
    description: 'Unsupported prop type',
    input: 'IW Player123 some unknown prop @ -115',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unsupported prop type'
  },

  // Format error cases with helpful messages
  {
    description: 'Invalid fill format with double @ symbol',
    input: 'YG Pirates F5 u4.5 @ -115 @ 3.5k',
    expectedErrorType: 'InvalidChatFormatError',
    expectedErrorMessage: 'Expected format for fills is: "YG" [rotation_number] contract ["@" usa_price] "=" fill_size'
  },
  {
    description: 'Invalid order format with double @ symbol',
    input: 'IW Pirates F5 u4.5 @ -115 @ 3.5k',
    expectedErrorType: 'InvalidChatFormatError',
    expectedErrorMessage: 'Expected format for orders is: "IW" [rotation_number] contract ["@" usa_price] ["=" unit_size]'
  },
  {
    description: 'Invalid chat prefix - neither IW nor YG',
    input: 'XX Pirates F5 u4.5 @ -115 = 3.5k',
    expectedErrorType: 'UnrecognizedChatPrefixError',
    expectedErrorMessage: 'Chat must be either a chat order (start with "IW" for "i want") or a chat fill (start with "YG", for "you got")'
  }
];

export const writeinErrorTestCases: ErrorTestCase[] = [
  // Invalid writein format
  {
    description: 'No space between writein and date',
    input: 'YG writein2024/11/5 Trump to win presidency @ +150 = 3.0',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unable to determine contract type'
  },
  {
    description: 'Missing date in writein',
    input: 'IW writein Trump to win presidency @ +150',
    expectedErrorType: 'InvalidWriteinDateError',
    expectedErrorMessage: 'Unable to parse date'
  },
  {
    description: 'Missing description in writein',
    input: 'IW writein 2024/11/5 @ +150',
    expectedErrorType: 'InvalidWriteinFormatError',
    expectedErrorMessage: 'Writein contracts must include a description'
  },

  // Invalid dates
  {
    description: 'Invalid date format',
    input: 'IW writein invalid-date Trump to win presidency @ +150',
    expectedErrorType: 'InvalidWriteinDateError',
    expectedErrorMessage: 'Unable to parse date'
  },
  {
    description: 'Invalid calendar date (Feb 30)',
    input: 'IW writein 02/30/2024 Invalid date test @ +150',
    expectedErrorType: 'InvalidWriteinDateError',
    expectedErrorMessage: 'Invalid calendar date'
  },
  {
    description: 'Empty date',
    input: 'IW writein  Trump to win presidency @ +150',
    expectedErrorType: 'InvalidWriteinDateError',
    expectedErrorMessage: 'Unable to parse date'
  },

  // Invalid descriptions
  {
    description: 'Description too short (less than 10 characters)',
    input: 'IW writein 2024/11/5 Short @ +150',
    expectedErrorType: 'InvalidWriteinDescriptionError',
    expectedErrorMessage: 'Description must be at least 10 characters long'
  },
  {
    description: 'Description too long (over 255 characters)',
    input: `IW writein 2024/11/5 ${'A'.repeat(260)} @ +150`,
    expectedErrorType: 'InvalidWriteinDescriptionError',
    expectedErrorMessage: 'Description cannot exceed 255 characters'
  },
  {
    description: 'Empty description after trimming',
    input: 'IW writein 2024/11/5    @ +150',
    expectedErrorType: 'InvalidWriteinFormatError',
    expectedErrorMessage: 'Writein contracts must include a description'
  },

  // Missing size for fills
  {
    description: 'Missing size for YG writein bet',
    input: 'YG writein 2024/11/5 Trump to win presidency @ +150',
    expectedErrorType: 'MissingSizeForFillError',
    expectedErrorMessage: 'Fill (YG/YGP/YGRR) messages require a size'
  }  ,
  {
    description: 'explicit @ price with a contradictory team-glued price stays an error (explicit price wins; glued token left in the team, which fails validation)',
    input: 'IW Yankees+105 @ -120',
    expectedErrorType: 'InvalidTeamFormatError',
    expectedErrorMessage: 'Invalid team format: "Yankees+105"'
  }
  ,
  // "A vs B" with no side and no line is as undecidable as "A/B": same error,
  // no guessed contestant.
  {
    description: 'slash matchup with no side or line is not a contract (baseline for the vs form)',
    input: 'YG Yankees/Red Sox @ -110 = 1.0',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unable to determine contract type from: "Yankees/Red Sox"'
  },
  {
    description: '"A vs B" matchup with no side or line fails like the slash form instead of minting a moneyline on "A vs B"',
    input: 'YG Yankees vs Red Sox @ -110 = 1.0',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unable to determine contract type from: "Yankees vs Red Sox"'
  }
  ,
  // De-fusion is narrow: 2-3 UPPERCASE letters glued to IW/YG. Anything else
  // in the first token is still an unknown prefix, not a bet.
  {
    description: 'genuinely unknown prefix still throws (one glued letter is not a team abbreviation)',
    input: 'YGX Mets vs Miami Marlins O0.5 1st inning +108 = 5.0',
    expectedErrorType: 'UnrecognizedChatPrefixError',
    expectedErrorMessage: 'Unrecognized chat prefix: "YGX"'
  },
  {
    description: 'lowercase letters glued to a prefix are a word, not a fused abbreviation',
    input: 'YGny Mets vs Miami Marlins O0.5 1st inning +108 = 5.0',
    expectedErrorType: 'UnrecognizedChatPrefixError',
    expectedErrorMessage: 'Unrecognized chat prefix: "YGNY"'
  },
  {
    description: 'four or more letters glued to a prefix are a word, not a fused abbreviation',
    input: 'IWANTED to go @ -110',
    expectedErrorType: 'UnrecognizedChatPrefixError',
    expectedErrorMessage: 'Unrecognized chat prefix: "IWANTED"'
  }
  ,
  // Fail-closed moneylines: a contestant name is letters (plus the digit-led
  // names on the allowlist — 49ers, 76ers). Text that reaches the moneyline
  // paths with any other digits is not a bet the grammar knows; it throws
  // instead of minting a moneyline on a name like "mil un 4".
  {
    description: 'moneyline marker after a numbered side is not a contract (no moneyline on "mil under 4")',
    input: 'IW mil un 4 ML @ -120',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unable to determine contract type from: "mil u4 ML"'
  },
  {
    description: '+0 moneyline marker after a numbered side is not a contract',
    input: 'IW mil un 4 +0 @ -120',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unable to determine contract type from: "mil u4 +0"'
  },
  {
    description: '+0 after a matchup total is not a contract (the second team is not "Pirates u8.5")',
    input: 'IW Padres/Pirates u8.5 +0',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unable to determine contract type from: "Padres/Pirates u8.5 +0"'
  },
  // A moneyline marker beside any line, total or prop is the same
  // contradiction, whichever side of it the marker stands: these used to
  // book the bet on a contestant named "LAA ML" or "Pelicans ML", or to drop
  // the marker without a trace.
  {
    description: 'moneyline marker after a team total is not a contract (the team is not "LAA ML")',
    input: 'IW LAA TT o3.5 ML @ -115',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unable to determine contract type from: "LAA TT o3.5 ML"'
  },
  {
    description: 'moneyline marker before a spread line is not a contract (the team is not "Pelicans ML")',
    input: 'IW Pelicans ML -3 @ -110',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unable to determine contract type from: "Pelicans ML -3"'
  },
  {
    description: 'moneyline marker after an over/under prop is not a contract',
    input: 'IW LeBron points o25.5 ML @ -115',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unable to determine contract type from: "LeBron points o25.5 ML"'
  },
  {
    description: '+0 moneyline marker after an over/under prop is not a contract',
    input: 'IW LeBron points o25.5 +0 @ -115',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unable to determine contract type from: "LeBron points o25.5 +0"'
  },
  {
    description: 'moneyline marker glued to a team total line is not a contract (the team is not "LAA ML")',
    input: 'IW LAA TT o3.5ML @ -115',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unable to determine contract type from: "LAA TT o3.5ML"'
  },
  {
    description: 'moneyline marker glued to a game total line is still not a contract',
    input: 'IW Padres/Pirates u8.5ML @ -115',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unable to determine contract type from: "Padres/Pirates u8.5ML"'
  },
  // The marker is the same marker glued to what stands beside it, or spelled
  // as the zero line "-0.0".
  {
    description: 'moneyline marker glued to the spread line after it is not a contract (the team is not "Pelicans ML")',
    input: 'IW Pelicans ML-3',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unable to determine contract type from: "Pelicans ML-3"'
  },
  {
    description: 'moneyline marker glued to a plus line after it is not a contract',
    input: 'IW Pelicans ML+3.5 @ -110',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unable to determine contract type from: "Pelicans ML+3.5"'
  },
  {
    description: 'moneyline marker glued after the unit word of a team total is not a contract (the team is not "LAA ML")',
    input: 'IW LAA TT o3.5 runsML',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unable to determine contract type from: "LAA TT o3.5 runsML"'
  },
  {
    description: 'the zero line spelled -0.0 after a team total is not a contract (the team is not "LAA -0.0")',
    input: 'IW LAA TT o3.5 -0.0 @ -115',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unable to determine contract type from: "LAA TT o3.5 -0.0"'
  },
  {
    description: 'the zero line spelled -0.0 after a game total is not a contract',
    input: 'IW Padres/Pirates u8.5 -0.0 @ -115',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unable to determine contract type from: "Padres/Pirates u8.5 -0.0"'
  },
  {
    description: 'the zero line spelled -0.0 after a yes/no prop is not a contract',
    input: 'IW DET first team to score -0.0 @ -170',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unable to determine contract type from: "DET first team to score -0.0"'
  },
  {
    description: 'moneyline marker after a yes/no prop is not a contract (the contestant is not "DET first team to score ML")',
    input: 'IW DET first team to score ML @ -170',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unable to determine contract type from: "DET first team to score ML"'
  },
  {
    description: 'explicit @ price wins over a team-glued number — the glued digits then fail the moneyline contestant rule',
    input: 'YG Guardians-128 @ -115 = 2k',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unable to determine contract type from: "Guardians-128"'
  },
  {
    description: 'a bare number after a team is not a moneyline contestant',
    input: 'IW Yankees 7 @ -120',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unable to determine contract type from: "Yankees 7"'
  }
  ,
  // Period-first spelling of the same contradiction: the reordering used to
  // drop everything after the total, hiding the marker.
  {
    description: 'period-first total with a trailing ML marker is not a contract',
    input: 'IW h1 mil un 4 ML @ -120',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unable to determine contract type from: "h1 mil u4 ML"'
  },
  {
    description: 'period-first total with a trailing +0 marker is not a contract',
    input: 'IW h1 mil un 4 +0 @ -120',
    expectedErrorType: 'InvalidContractTypeError',
    expectedErrorMessage: 'Unable to determine contract type from: "h1 mil u4 +0"'
  }
  ,
  // A trailing token after a period-first total is a price or nothing: an
  // unknown word fails loud instead of vanishing into a -110 default.
  {
    description: 'unknown trailing word after a period-first total is not silently dropped',
    input: 'yg h1 phillies under 4.5 evens2 = 4k',
    expectedErrorType: 'InvalidPriceFormatError',
    expectedErrorMessage: 'Invalid USA price format: "evens2"'
  },
  {
    description: 'unknown word after @ is still an invalid price',
    input: 'IW Phillies u4.5 @ evens',
    expectedErrorType: 'InvalidPriceFormatError',
    expectedErrorMessage: 'Invalid USA price format: "evens"'
  }
];
