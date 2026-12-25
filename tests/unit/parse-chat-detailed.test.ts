import {
  ChatBetParseError,
  InvalidContractTypeError,
  parseChat,
  parseChatDetailed,
  type OrderShapeAssessment,
  type ParseDiagnostics,
} from '../../src/index';

function expectDiagnostics(actual: ParseDiagnostics, expected: Partial<ParseDiagnostics>): void {
  expect(actual).toMatchObject(expected);
}

function expectOrderShape(actual: OrderShapeAssessment, expected: OrderShapeAssessment): void {
  expect(actual).toEqual(expected);
}

describe('parseChatDetailed', () => {
  it('returns the exact parseChat result plus diagnostics for implied-prefix bare chatter shape', () => {
    const detailed = parseChatDetailed('Ok -107 ok too', { impliedPrefix: 'IW' });
    const regular = parseChat('Ok -107 ok too', { impliedPrefix: 'IW' });

    expect(detailed.result).toEqual(regular);
    expect(detailed.result.contractType).toBe('HandicapContestantML');
    expect(detailed.result.contract).toMatchObject({ Contestant: 'Ok' });
    expect(detailed.result.bet.Price).toBe(-107);
    expectDiagnostics(detailed.diagnostics, {
      rawInput: 'Ok -107 ok too',
      contractText: 'Ok',
      unconsumedText: 'ok too',
      unconsumedTokens: ['ok', 'too'],
      priceSource: 'standaloneToken',
    });
    expectOrderShape(detailed.orderShape, {
      kind: 'bareMoneyline',
      confidence: 'weak',
      reasons: ['bare free-form contestant with standalone price'],
    });
  });

  it('reports trailing unconsumed text for a second bare implied-prefix moneyline', () => {
    const detailed = parseChatDetailed('yes -110 fine', { impliedPrefix: 'IW' });

    expect(detailed.result.contractType).toBe('HandicapContestantML');
    expect(detailed.result.contract).toMatchObject({ Contestant: 'yes' });
    expect(detailed.result.bet.Price).toBe(-110);
    expectDiagnostics(detailed.diagnostics, {
      rawInput: 'yes -110 fine',
      contractText: 'yes',
      unconsumedText: 'fine',
      unconsumedTokens: ['fine'],
      priceSource: 'standaloneToken',
    });
    expect(detailed.orderShape.kind).toBe('bareMoneyline');
    expect(detailed.orderShape.confidence).toBe('weak');
  });

  it('classifies a complete bare implied-prefix moneyline as weak', () => {
    const detailed = parseChatDetailed('Yankees -120', { impliedPrefix: 'IW' });

    expect(detailed.result.contractType).toBe('HandicapContestantML');
    expect(detailed.result.contract).toMatchObject({ Contestant: 'Yankees' });
    expect(detailed.result.bet.Price).toBe(-120);
    expectDiagnostics(detailed.diagnostics, {
      rawInput: 'Yankees -120',
      contractText: 'Yankees',
      unconsumedText: '',
      unconsumedTokens: [],
      priceSource: 'standaloneToken',
    });
    expect(detailed.orderShape.kind).toBe('bareMoneyline');
    expect(detailed.orderShape.confidence).toBe('weak');
  });

  it('classifies spreads as strong and preserves trailing dropped text', () => {
    const complete = parseChatDetailed('Rockies +1.5 -105', { impliedPrefix: 'IW' });
    const trailing = parseChatDetailed('Rockies +1.5 -105 thanks', { impliedPrefix: 'IW' });

    expect(complete.result.contractType).toBe('HandicapContestantLine');
    expectDiagnostics(complete.diagnostics, {
      contractText: 'Rockies +1.5',
      unconsumedText: '',
      unconsumedTokens: [],
      priceSource: 'standaloneToken',
    });
    expectOrderShape(complete.orderShape, {
      kind: 'structured',
      confidence: 'strong',
      reasons: ['has spread line'],
    });

    expect(trailing.result.contractType).toBe('HandicapContestantLine');
    expectDiagnostics(trailing.diagnostics, {
      contractText: 'Rockies +1.5',
      unconsumedText: 'thanks',
      unconsumedTokens: ['thanks'],
      priceSource: 'standaloneToken',
    });
    expect(trailing.orderShape.kind).toBe('structured');
    expect(trailing.orderShape.confidence).toBe('strong');
  });

  it('classifies period totals as strong', () => {
    const detailed = parseChatDetailed('orioles first 5 under 5.5 -105', {
      impliedPrefix: 'IW',
    });

    expect(detailed.result.contractType).toBe('TotalPoints');
    expect(detailed.result.contract).toMatchObject({
      Period: { PeriodTypeCode: 'H', PeriodNumber: 1 },
      Line: 5.5,
      IsOver: false,
    });
    expect(detailed.diagnostics.unconsumedText).toBe('');
    expect(detailed.orderShape.kind).toBe('structured');
    expect(detailed.orderShape.confidence).toBe('strong');
    expect(detailed.orderShape.reasons).toContain('has total');
  });

  it('keeps explicitly prefixed orders and fills identical to parseChat', () => {
    const order = parseChatDetailed('IW Yankees -120 thanks');
    const fill = parseChatDetailed('YG Yankees -120 = 0.5');

    expect(order.result).toEqual(parseChat('IW Yankees -120 thanks'));
    expect(order.diagnostics.unconsumedText).toBe('thanks');
    expect(order.orderShape.kind).toBe('bareMoneyline');

    expect(fill.result.chatType).toBe('fill');
    expect(fill.result.contractType).toBe('HandicapContestantML');
    expect(fill.result.bet.Price).toBe(-120);
    expect(fill.diagnostics.unconsumedText).toBe('');
    expect(fill.orderShape.kind).toBe('bareMoneyline');
  });

  it('applies trailing period phrases after a standalone price', () => {
    const detailed = parseChatDetailed('Jays +0.5 -119 first five', { impliedPrefix: 'IW' });

    expect(detailed.result.contractType).toBe('HandicapContestantLine');
    expect(detailed.result.contract).toMatchObject({
      Period: { PeriodTypeCode: 'H', PeriodNumber: 1 },
      Line: 0.5,
    });
    expectDiagnostics(detailed.diagnostics, {
      contractText: 'Jays +0.5 F5',
      unconsumedText: '',
      unconsumedTokens: [],
      priceSource: 'standaloneToken',
    });
  });

  it('applies trailing game markers after a standalone price', () => {
    const detailed = parseChatDetailed('YG 913 Tigers o0.5 1st inning +112 Game 1 = 5.36');

    expect(detailed.result.contractType).toBe('TotalPoints');
    expect(detailed.result.contract).toMatchObject({
      Match: { Team1: 'Tigers', DaySequence: 1 },
      Period: { PeriodTypeCode: 'I', PeriodNumber: 1 },
      Line: 0.5,
    });
    expectDiagnostics(detailed.diagnostics, {
      contractText: 'Tigers o0.5 1st inning Game 1',
      unconsumedText: '',
      unconsumedTokens: [],
      priceSource: 'standaloneToken',
    });
  });

  it('leaves unrelated chatter after a standalone price unconsumed', () => {
    const detailed = parseChatDetailed('Rockies +1.5 -105 thanks', { impliedPrefix: 'IW' });

    expect(detailed.result.contractType).toBe('HandicapContestantLine');
    expectDiagnostics(detailed.diagnostics, {
      contractText: 'Rockies +1.5',
      unconsumedText: 'thanks',
      unconsumedTokens: ['thanks'],
      priceSource: 'standaloneToken',
    });
  });

  it('throws when a trailing period conflicts with the contract period', () => {
    expect(() => parseChat('Jays F5 +0.5 -119 2H', { impliedPrefix: 'IW' })).toThrow(
      'Invalid period format'
    );
  });

  it('classifies parlay and round robin orders as strong', () => {
    const parlay = parseChatDetailed('IWP Lakers @ +120 & Warriors @ -110');
    const roundRobin = parseChatDetailed(
      'IWRR 4c2 Lakers @ +120 & Warriors @ -110 & Celtics @ +105 & Nets @ +115'
    );

    expect(parlay.result.betType).toBe('parlay');
    expect(parlay.orderShape).toEqual({
      kind: 'structured',
      confidence: 'strong',
      reasons: ['has parlay structure'],
    });
    expect(roundRobin.result.betType).toBe('roundRobin');
    expect(roundRobin.orderShape).toEqual({
      kind: 'structured',
      confidence: 'strong',
      reasons: ['has round robin structure'],
    });
  });

  it('classifies writeins as strong', () => {
    const detailed = parseChatDetailed('IW writein 2024/11/5 Trump to win presidency @ +150');

    expect(detailed.result.contractType).toBe('Writein');
    expect(detailed.diagnostics.contractText).toBe('writein 2024/11/5 Trump to win presidency');
    expect(detailed.diagnostics.priceSource).toBe('explicitAt');
    expect(detailed.orderShape).toEqual({
      kind: 'structured',
      confidence: 'strong',
      reasons: ['has writein contract'],
    });
  });

  it('classifies moneylines with structural evidence as strong', () => {
    const rotation = parseChatDetailed('IW 701 Lakers @ +120');
    const mlToken = parseChatDetailed('IW Lakers ml @ +120');
    const period = parseChatDetailed('IW Lakers F5 @ +120');
    const teamGlued = parseChatDetailed('IW gurdians-128');

    expect(rotation.result.contractType).toBe('HandicapContestantML');
    expect(rotation.orderShape).toEqual({
      kind: 'structured',
      confidence: 'strong',
      reasons: ['has rotation number'],
    });

    expect(mlToken.result.contractType).toBe('HandicapContestantML');
    expect(mlToken.orderShape).toEqual({
      kind: 'structured',
      confidence: 'strong',
      reasons: ['has explicit ml token'],
    });

    expect(period.result.contractType).toBe('HandicapContestantML');
    expect(period.orderShape).toEqual({
      kind: 'structured',
      confidence: 'strong',
      reasons: ['has explicit period marker'],
    });

    expect(teamGlued.result.contractType).toBe('HandicapContestantML');
    expect(teamGlued.diagnostics.priceSource).toBe('teamGlued');
    expect(teamGlued.orderShape).toEqual({
      kind: 'structured',
      confidence: 'strong',
      reasons: ['has team-glued price'],
    });
  });

  it('reports explicit at-sign prices as explicitAt', () => {
    const detailed = parseChatDetailed('IW Yankees @ -120');

    expect(detailed.result).toEqual(parseChat('IW Yankees @ -120'));
    expectDiagnostics(detailed.diagnostics, {
      rawInput: 'IW Yankees @ -120',
      contractText: 'Yankees',
      unconsumedText: '',
      unconsumedTokens: [],
      priceSource: 'explicitAt',
    });
    expect(detailed.orderShape.kind).toBe('bareMoneyline');
    expect(detailed.orderShape.confidence).toBe('weak');
  });

  it('throws the same error class as parseChat for chatter with no price', () => {
    const message = 'will lyk when im ready';
    let parseChatError: unknown;
    let parseChatDetailedError: unknown;

    try {
      parseChat(message, { impliedPrefix: 'IW' });
    } catch (error) {
      parseChatError = error;
    }

    try {
      parseChatDetailed(message, { impliedPrefix: 'IW' });
    } catch (error) {
      parseChatDetailedError = error;
    }

    expect(parseChatError).toBeInstanceOf(ChatBetParseError);
    expect(parseChatDetailedError).toBeInstanceOf(ChatBetParseError);
    expect(parseChatDetailedError).toBeInstanceOf(
      (parseChatError as ChatBetParseError).constructor
    );
    expect((parseChatDetailedError as ChatBetParseError).name).toBe(
      (parseChatError as ChatBetParseError).name
    );
  });
});

// A straight's price source and money source (calchas ADR-227 amendment
// 2026-12-07): a fill that states no price is sized at the default -110,
// and the caller must be able to tell a stated price from the default and
// money worked out from the price from money the message states.
describe('parseChatDetailed price and money sources on a straight', () => {
  it.each([
    ['an "@" followed by the size', 'YG Lakers @ 2.2k'],
    ['a spread whose "@" is followed by the size', 'YG Lakers -3 @ 1k'],
    ['a writein whose "@" is followed by the size', 'YG writein 2024-11-05 Stock market to close above 40000 @ 2k'],
    ['no "@" at all', 'YG NBA LAL -5.5 = $500'],
  ])('reports the default price for %s', (_label, message) => {
    const { result, diagnostics } = parseChatDetailed(message);

    expect(result.bet.Price).toBe(-110);
    expect(diagnostics.priceSource).toBe('default');
  });

  it.each([
    ['YG NBA LAL -5.5 @ -120 = $500', -120, 'explicitAt'],
    ['YG writein 2024-11-05 Stock market to close above 40000 @ -120 = 2k', -120, 'explicitAt'],
    ['YG Lakers -3 -115 = 1k', -115, 'standaloneToken'],
  ])('reports a stated price for %s', (message, price, source) => {
    const { result, diagnostics } = parseChatDetailed(message);

    expect(result.bet.Price).toBe(price);
    expect(diagnostics.priceSource).toBe(source);
  });

  it('still reports a parlay\'s one "@ price" as stated', () => {
    const { result, diagnostics } = parseChatDetailed('yg Parlay Cubs ml and over 8.5 @ +265 = $3500');

    expect(result.bet.Price).toBe(265);
    expect(diagnostics.priceSource).toBe('explicitAt');
  });

  it.each([
    ['YG NBA LAL -5.5 = $500', 'price', 550, 500],
    ['YG NBA LAL -5.5 = risk $500', 'price', 500, 454.55],
    ['YG NBA LAL -5.5 = towin $500', 'price', 550, 500],
    ['YG NBA LAL -5.5 = $500 tw $1000', 'stated', 500, 1000],
    ['YG NBA LAL -5.5 = $500 tp $1500', 'stated', 500, 1000],
  ])('reports where the money of %s came from', (message, moneySource, risk, toWin) => {
    const { result, diagnostics } = parseChatDetailed(message);

    expect(result.bet).toMatchObject({ Risk: risk, ToWin: toWin });
    expect(diagnostics.moneySource).toBe(moneySource);
  });

  it('reports no money source for an order with no size or for a combo', () => {
    expect(parseChatDetailed('IW Yankees -120').diagnostics.moneySource).toBeUndefined();
    expect(parseChatDetailed('yg Parlay Cubs ml and over 8.5 @ +265 = $3500').diagnostics.moneySource).toBeUndefined();
  });
});

// A pick'em ("pk", "pick", "pick'em") names the contract: a moneyline. Before,
// the word was always the +100 price: "IW Pelicans 2h PK -105" booked +100 and
// left "-105" unread, and "IW Pelicans 2H PK @ +105" booked +100 and lost the
// "@ +105" without a trace (measured on 0.19.0, 2026-12-24).
//
// THE INVARIANT. In the rule's shape (the standalone word; a signed price of
// 100 or more right after it, bare or in the message's one "@" slot; then
// nothing but the size; judged, as every rule of the tokenizer is, once the
// date and the keywords are read off the message) the tokenizer reads the
// word as the token "ML" and changes nothing else. So a priced pick'em reads
// exactly as the same message with "ML" in the word's place: result,
// diagnostics and order shape, word for word. Two limits. Where the contract
// is not a moneyline the pick'em form throws, whatever the "ML" form does.
// And a parlay's or round robin's detailed contractText is the message body
// as typed, for any spelling, so it carries the word that was typed.
// Outside the shape the word is the +100 price word it was.
describe("parseChatDetailed on a pick'em", () => {
  const options = { referenceDate: new Date('2026-12-24T12:00:00Z') };
  const asMoneylineSpelling = (message: string) =>
    message.replace(/ (?:pk|pick'?em|pick)(?= )/i, ' ML');
  // Everything a detailed parse returns but the fill's clock and the message
  // itself. A parlay's or round robin's contract text is the message body as
  // typed, which a test of its own pins below.
  const comparable = (message: string) => {
    const detailed = parseChatDetailed(message, options);
    const combo = detailed.result.betType !== 'straight';
    return JSON.parse(
      JSON.stringify({
        ...detailed,
        diagnostics: {
          ...detailed.diagnostics,
          rawInput: undefined,
          contractText: combo ? undefined : detailed.diagnostics.contractText,
        },
      }),
      (key, value) => (key === 'ExecutionDtm' ? undefined : value)
    );
  };
  const errorClassOf = (message: string): string => {
    try {
      parseChatDetailed(message, options);
    } catch (error) {
      return (error as Error).constructor.name;
    }
    return 'parsed';
  };
  const moneylineOf = (message: string) => {
    const detailed = parseChatDetailed(message);
    expect(detailed.result.contractType).toBe('HandicapContestantML');
    expect(detailed.result.contract).toMatchObject({ Contestant: 'Pelicans' });
    return detailed;
  };
  const periodOf = (detailed: ReturnType<typeof parseChatDetailed>) =>
    'Period' in detailed.result.contract
      ? `${detailed.result.contract.Period.PeriodTypeCode}${detailed.result.contract.Period.PeriodNumber}`
      : undefined;

  describe('the invariant: in the shape, it reads exactly as "ML" in its place', () => {
    it.each([
      // The four rows measured wrong.
      'IW Pelicans 2h PK -105',
      'IW Pelicans 2h pk +105',
      'IW Pelicans 2H PK @ +105',
      'IW Pelicans 2H pk @ -105',
      // First half, full game, a decimal price, each spelling of the word.
      'IW Pelicans 1h PK -105',
      'IW Pelicans 1H pk @ +105',
      'IW Pelicans PK -105',
      'IW Pelicans pk @ +105',
      'IW Pelicans pk +102.5',
      'IW Pelicans pick -105',
      "IW Pelicans Pick'em @ -105",
      'IW Pelicans pickem +102.5',
      // The period written first; rotation number, league, game number, date.
      'IW 2h Pelicans pk -105',
      'IW 501 Pelicans PK -105',
      'IW 501 Pelicans 2h pk @ +105',
      'IW NBA Pelicans pk -105',
      'IW Pelicans g2 pk -105',
      'IW 12/25 Pelicans pk -105',
      'IW Pelicans/Lakers pk @ -105',
      // A date or a keyword among the tokens is read off before the shape is judged.
      'IW Pelicans pk 12/25 -105',
      'IW Pelicans pk -105 12/25',
      'IW Pelicans pk league:NBA -105',
      // Each way of writing the size.
      'IW Pelicans pk -105 = 2.5',
      'IW Pelicans pk @ -105 = 2.5',
      'YG Pelicans 2h PK -105 = 1k',
      'YG Pelicans 2H PK @ +105 = 1k',
      'YG Pelicans pk -105 = $500',
      'YG Pelicans pk -105 $500',
      'YG Pelicans pk -105 = $500 tw $450',
      'YG 501 Pelicans 2h PK -105 = 1k',
      // A leg of a parlay or a round robin, whose price always follows "@".
      'IWP Pelicans 2h pk @ +105 & Lakers @ -110',
      'YGP Pelicans 2h pk @ +105 & Lakers @ -110 = $100',
      'IWRR 3c2 Pelicans 2h pk @ +105 & Lakers @ -110 & Celtics @ +120',
      'YGRR 3c2 Pelicans 2h pk @ +105 & Lakers @ -110 & Celtics @ +120 = $100 per',
    ])('%s', message => {
      const parsed = comparable(message);

      expect(parsed).toEqual(comparable(asMoneylineSpelling(message)));
      // Not the +100 price word, and nothing left unread.
      expect(JSON.stringify(parsed.result)).toMatch(/"Price":-?10[25]/);
      expect(parsed.diagnostics.unconsumedTokens).toEqual([]);
    });

    // A malformed message in the shape fails as its "ML" spelling does.
    it.each([
      ['a spread line', 'IW Pelicans -1.5 pk -105'],
      ['a spread line and an "@" price', 'IW Pelicans -1.5 pk @ -105'],
      ['a total', 'IW Pelicans/Lakers u210.5 pk -105'],
      ['a total and an "@" price', 'IW Pelicans/Lakers u210.5 pk @ -105'],
      ['a spread line, the period first', 'IW 2h Pelicans -1.5 pk -105'],
      ['a total, the period first', 'IW h1 Pelicans u110.5 pk -105'],
      ['a team total marker with no line', 'IW Pelicans TT pk -105'],
      ['a league and no contestant', 'IW NBA pk -105'],
      ['a sport and no contestant', 'IW Basketball pk @ -105'],
      ['a rotation number and no contestant', 'IW 501 pk -105'],
      ['no contestant at all', 'IW pk -105'],
    ])('throws the same error for %s', (_label, message) => {
      const errorClass = errorClassOf(message);

      expect(errorClass).not.toBe('parsed');
      expect(errorClass).toBe(errorClassOf(asMoneylineSpelling(message)));
    });
  });

  // Beside a line or a total the refusal is one class, wherever the period
  // is written.
  it.each([
    'IW Pelicans -1.5 pk -105',
    'IW 2h Pelicans -1.5 pk -105',
    'IW Pelicans/Lakers u210.5 pk @ -105',
    'IW h1 Pelicans u110.5 pk -105',
    'IW h1 Pelicans/Lakers u110.5 pk -105',
    'IW Pelicans TT o110.5 pk -105',
    'IW 2h Pelicans TT o55.5 pk @ -105',
  ])('throws InvalidContractTypeError for %s', message => {
    expect(() => parseChatDetailed(message)).toThrow(InvalidContractTypeError);
    expect(() => parseChat(message)).toThrow(InvalidContractTypeError);
  });

  it.each([
    ['IWP Pelicans 2h pk @ +105 & Lakers @ -110', 'Pelicans 2h pk @ +105 & Lakers @ -110'],
    ['IWP Pelicans 2h ML @ +105 & Lakers @ -110', 'Pelicans 2h ML @ +105 & Lakers @ -110'],
    [
      'YGRR 3c2 Pelicans pk @ +105 & Lakers @ -110 & Celtics @ +120 = $100 per',
      '3c2 Pelicans pk @ +105 & Lakers @ -110 & Celtics @ +120 = $100 per',
    ],
  ])('reports the body as typed as the contract text of %s', (message, body) => {
    const { diagnostics } = parseChatDetailed(message, options);

    expect(diagnostics.contractText).toBe(body);
    expect(diagnostics.priceSource).toBe('default');
  });

  // THE EXCEPTION. A priced pick'em names a moneyline and nothing else.
  // The "ML" spelling of each of these parses on 0.19.0: a team total and a
  // yes/no prop under a name ending in "ML", an over/under prop with the
  // marker dropped, a series.
  it.each([
    ['a team total', 'IW Pelicans TT o110.5 pk -105'],
    ['a team total and an "@" price', 'IW Pelicans TT o110.5 pk @ -105'],
    ['an over/under prop', 'IW LeBron points o25.5 pk @ -115'],
    ['a yes/no prop', 'IW DET first team to score pk @ -170'],
    ['a series', 'IW Lakers 7-Game Series pk -105'],
  ])('refuses a priced pick\'em beside %s, where the ML spelling parses', (_label, message) => {
    expect(() => parseChatDetailed(message)).toThrow(InvalidContractTypeError);
    expect(() => parseChat(message)).toThrow(InvalidContractTypeError);
    expect(errorClassOf(asMoneylineSpelling(message))).toBe('parsed');
  });

  it.each([
    ['IW Pelicans 2h PK -105', -105, 'standaloneToken', 'H2'],
    ['IW Pelicans 2h pk +105', 105, 'standaloneToken', 'H2'],
    ['IW Pelicans 2H PK @ +105', 105, 'explicitAt', 'H2'],
    ['IW Pelicans 1h PK -105', -105, 'standaloneToken', 'H1'],
    ['IW Pelicans PK -105', -105, 'standaloneToken', 'M0'],
    ['IW 501 Pelicans PK -105', -105, 'standaloneToken', 'M0'],
    ['YG Pelicans 2h PK -105 = 1k', -105, 'standaloneToken', 'H2'],
    ['YG Pelicans 2H PK @ +105 = 1k', 105, 'explicitAt', 'H2'],
  ])('reads the price posted after it: %s', (message, price, priceSource, period) => {
    const detailed = moneylineOf(message);

    expect(detailed.result.bet.Price).toBe(price);
    expect(periodOf(detailed)).toBe(period);
    expectDiagnostics(detailed.diagnostics, { priceSource, unconsumedTokens: [], unconsumedText: '' });
  });

  it('makes a full-game pick\'em with a posted price a strong moneyline, as "ML" is', () => {
    const detailed = parseChatDetailed('IW Pelicans PK -105');

    expect(detailed.diagnostics.contractText).toBe('Pelicans ML');
    expect(detailed.orderShape).toEqual({
      kind: 'structured',
      confidence: 'strong',
      reasons: ['has explicit ml token'],
    });
  });

  it('works a parlay fill\'s to-win out from the posted price, not from +100', () => {
    const posted = parseChat('YGP Pelicans pk @ +105 & Lakers @ -110 = $100');
    const evenMoney = parseChat('YGP Pelicans @ pk & Lakers @ -110 = $100');

    // 2.05 x (1 + 100/110) - 1 = 2.9136 to one.
    expect(posted.bet.ToWin).toBeCloseTo(291.36, 2);
    expect(evenMoney.bet.ToWin).toBeCloseTo(281.82, 2);
  });

  it.each([
    ['IW Pelicans 2H PK', 'standaloneToken', 'H2'],
    ['IW Pelicans 2h pk', 'standaloneToken', 'H2'],
    ['IW Pelicans pk 2h', 'standaloneToken', 'H2'],
    ['IW Pelicans 1h PK', 'standaloneToken', 'H1'],
    ['IW Pelicans PK', 'standaloneToken', 'M0'],
    ['IW 501 Pelicans pk', 'standaloneToken', 'M0'],
    ['IW Pelicans @ pk', 'explicitAt', 'M0'],
    ['YG Pelicans 2H PK = 1k', 'standaloneToken', 'H2'],
    ['YG 501 Pelicans pk = 1k', 'standaloneToken', 'M0'],
  ])('is even money when no price is posted: %s', (message, priceSource, period) => {
    const detailed = moneylineOf(message);

    expect(detailed.result.bet.Price).toBe(100);
    expect(periodOf(detailed)).toBe(period);
    expectDiagnostics(detailed.diagnostics, { priceSource, unconsumedTokens: [] });
    expect(detailed.diagnostics.contractText).not.toMatch(/\bml\b/i);
  });

  it('keeps a bare full-game pick\'em a weak bare moneyline', () => {
    expect(parseChatDetailed('IW Pelicans PK').orderShape).toEqual({
      kind: 'bareMoneyline',
      confidence: 'weak',
      reasons: ['bare free-form contestant with standalone price'],
    });
  });

  it.each([
    ['IW Pelicans 2h ML @ +105', 105, 'explicitAt'],
    ['IW Pelicans 2h ML -105', -105, 'standaloneToken'],
  ])('leaves the ML spelling as it was: %s', (message, price, priceSource) => {
    const detailed = moneylineOf(message);

    expect(detailed.result.bet.Price).toBe(price);
    expect(periodOf(detailed)).toBe('H2');
    expectDiagnostics(detailed.diagnostics, { priceSource, unconsumedTokens: [] });
  });

  // Outside the shape the word is read as it was before.
  it.each([
    ['a line, not a price, after it', 'IW Pelicans PK -3', ['-3']],
    ['a word between it and the price', 'IW Pelicans pk now -105', ['now', '-105']],
    ['an even-money word, which names no contract', 'IW Pelicans even -105', ['-105']],
    ['a line after the price', 'IW Pelicans pk -105 -3', ['-105', '-3']],
    ['a second price after the price', 'IW Pelicans pk -105 -110', ['-105', '-110']],
    ['a word after the price', 'IW Pelicans pk -105 thanks', ['-105', 'thanks']],
    ['a period after the price', 'IW Pelicans pk -105 2h', ['-105', '2h']],
  ])('stays even money and reports what it did not read for %s', (_label, message, unconsumed) => {
    const detailed = moneylineOf(message);

    expect(detailed.result.bet.Price).toBe(100);
    expectDiagnostics(detailed.diagnostics, {
      priceSource: 'standaloneToken',
      unconsumedTokens: unconsumed,
    });
  });

  it.each([
    ['odds below 100 in the "@" slot', 'IW Pelicans pk @ -3'],
    ['zero odds in the "@" slot', 'IW Pelicans pk @ +0'],
    ['a size in the "@" slot', 'IW Pelicans pk @ 2k'],
    ['a second price in the "@" slot', 'IW Pelicans pk -105 @ +120'],
    ['a line after the "@" price', 'IW Pelicans pk @ -105 -3'],
    ['a price followed by a stake and a second "@" price', 'YG Pelicans pk -105 = $100 @ +120 = $500'],
    ['a price, a word and then the size', 'YG Pelicans pk -105 thanks $500'],
  ])('never takes %s as the price', (_label, message) => {
    expect(moneylineOf(message).result.bet.Price).toBe(100);
  });

  it('still reads a pick\'em after a line as that line\'s even-money price', () => {
    const spread = parseChatDetailed('IW Pelicans -1.5 pk');

    expect(spread.result.contractType).toBe('HandicapContestantLine');
    expect(spread.result.bet.Price).toBe(100);
    expectDiagnostics(spread.diagnostics, { priceSource: 'standaloneToken', unconsumedTokens: [] });
  });
});
