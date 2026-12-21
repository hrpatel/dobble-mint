const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./load');

const get = load('math.js', 'bluff.js');
const SpotItMath = get('SpotItMath');
const SpotItBluff = get('SpotItBluff');

const deckCards = order => plain(SpotItMath.buildDeck(order).cards);
const newGame = (order = 3, seed = 1) =>
  SpotItBluff.create(deckCards(order), SpotItMath.makePRNG(seed));

/** A card in `player`'s hand and its unique true claim against the reference. */
function truthfulPick(game, player = game.turn) {
  const card = game.hands[player][0];
  const symbol = SpotItBluff.sharedSymbol(game.cards[game.reference], game.cards[card]);
  return { card, symbol };
}

/** A claim that is false: a reference symbol not on the played card. */
function falsePick(game, player = game.turn) {
  const card = game.hands[player][0];
  const symbol = SpotItBluff.referenceSymbols(game).find(s => !game.cards[card].includes(s));
  return { card, symbol };
}

test('deal splits every card evenly around one reference card, for every order', () => {
  for (const order of SpotItMath.SUPPORTED_ORDERS) {
    const game = newGame(order);
    const total = order * order + order + 1;
    assert.equal(game.hands[0].length, (total - 1) / 2, `order ${order}`);
    assert.equal(game.hands[1].length, (total - 1) / 2, `order ${order}`);
    const dealt = [game.reference, ...game.hands[0], ...game.hands[1]];
    assert.equal(dealt.length, total);
    assert.equal(new Set(dealt).size, total);
    assert.equal(SpotItBluff.referenceSymbols(game).length, order + 1);
  }
});

test('deal is deterministic per seed and differs across seeds', () => {
  const deal = seed => {
    const g = newGame(7, seed);
    return plain({ ref: g.reference, hands: g.hands, turn: g.turn });
  };
  assert.deepEqual(deal(42), deal(42));
  assert.notDeepEqual(deal(42), deal(43));
});

test('each hand card has exactly one true claim against the reference', () => {
  const game = newGame(5);
  for (const hand of game.hands) {
    for (const card of hand) {
      const truths = SpotItBluff.referenceSymbols(game).filter(s => SpotItBluff.isTruthful(game, card, s));
      assert.equal(truths.length, 1);
    }
  }
});

test('announce moves the card out of hand and requires the reference symbols', () => {
  const game = newGame();
  const player = game.turn;
  const { card, symbol } = truthfulPick(game, player);
  const offRef = [...new Set(game.cards.flat())].find(s => !game.cards[game.reference].includes(s));

  assert.throws(() => SpotItBluff.announce(game, 1 - player, card, symbol), /not player/);
  assert.throws(() => SpotItBluff.announce(game, player, card, offRef), /reference card/);
  const otherCard = game.hands[1 - player][0];
  assert.throws(() => SpotItBluff.announce(game, player, otherCard, symbol), /not in player/);

  const pending = SpotItBluff.announce(game, player, card, symbol);
  assert.deepEqual(plain(pending), { player, card, symbol });
  assert.ok(!game.hands[player].includes(card));
  assert.equal(SpotItBluff.summary(game).pileCount, 1);
  assert.throws(() => SpotItBluff.announce(game, 1 - player, otherCard, symbol), /Waiting/);
});

test('accept keeps the card face down, advances the turn, and tracks unverified bluffs', () => {
  const game = newGame();
  const p = game.turn;
  const honest = truthfulPick(game, p);
  SpotItBluff.announce(game, p, honest.card, honest.symbol);
  let res = SpotItBluff.resolve(game, 1 - p, 'accept');
  assert.equal(res.result, 'accepted');
  assert.equal(res.truth, true);
  assert.equal(game.turn, 1 - p);
  assert.deepEqual(plain(game.pile), [honest.card]);
  assert.equal(SpotItBluff.summary(game).bluffsThrough, 0);

  const liar = falsePick(game, game.turn);
  const announcer = game.turn;
  SpotItBluff.announce(game, announcer, liar.card, liar.symbol);
  res = SpotItBluff.resolve(game, 1 - announcer, 'accept');
  assert.equal(res.truth, false);
  assert.equal(game.turn, 1 - announcer);
  assert.equal(game.pile.length, 2);
  assert.equal(SpotItBluff.summary(game).bluffsThrough, 1);
  assert.equal(SpotItBluff.summary(game).turns, 2);
});

test('truthful call hands the whole pile to the challenger and reveals only that card', () => {
  const game = newGame();
  const p = game.turn;
  const honest = truthfulPick(game, p);
  SpotItBluff.announce(game, p, honest.card, honest.symbol);
  SpotItBluff.resolve(game, 1 - p, 'accept');
  const firstCard = game.pile[0];

  const q = game.turn;
  const qHonest = truthfulPick(game, q);
  SpotItBluff.announce(game, q, qHonest.card, qHonest.symbol);
  const before0 = game.hands[0].length;
  const before1 = game.hands[1].length;
  const res = SpotItBluff.resolve(game, 1 - q, 'call');

  assert.equal(res.result, 'called');
  assert.equal(res.truth, true);
  assert.equal(res.taker, 1 - q);
  assert.equal(game.turn, 1 - q);
  assert.equal(game.pile.length, 0);
  assert.equal(game.hands[1 - q].length, (1 - q === 0 ? before0 : before1) + 2);
  assert.ok(game.hands[1 - q].includes(firstCard));
  assert.ok(game.hands[1 - q].includes(qHonest.card));
  const s = SpotItBluff.summary(game);
  assert.equal(s.calls, 1);
  assert.equal(s.truthfulCalls, 1);
  assert.equal(s.bluffsCaught, 0);
});

test('false call hands the whole pile to the liar and counts a caught bluff', () => {
  const game = newGame();
  const p = game.turn;
  const lie = falsePick(game, p);
  SpotItBluff.announce(game, p, lie.card, lie.symbol);
  const before = game.hands[p].length;
  const res = SpotItBluff.resolve(game, 1 - p, 'call');
  assert.equal(res.truth, false);
  assert.equal(res.taker, p);
  assert.equal(game.hands[p].length, before + 1);
  assert.equal(game.pile.length, 0);
  assert.equal(game.turn, 1 - p);
  const s = SpotItBluff.summary(game);
  assert.equal(s.bluffsCaught, 1);
  assert.equal(s.truthfulCalls, 0);
});

/** Controlled endgame: player 0 holds one card, player 1 holds two, player 0 to play. */
function endgame() {
  const game = newGame(2);
  const cards = [game.reference, ...game.hands[0], ...game.hands[1]];
  const [last, other1, other2] = cards.filter(c => c !== game.reference);
  game.hands = [[last], [other1, other2]];
  game.pile = [];
  game.turn = 0;
  return { game, last, other1, other2 };
}

test('playing the last card and being accepted wins the game', () => {
  const { game, last } = endgame();
  const symbol = SpotItBluff.sharedSymbol(game.cards[game.reference], game.cards[last]);
  SpotItBluff.announce(game, 0, last, symbol);
  const res = SpotItBluff.resolve(game, 1, 'accept');
  assert.equal(res.over, true);
  assert.equal(res.winner, 0);
  assert.equal(game.status, 'over');
  assert.throws(() => SpotItBluff.announce(game, 0, last, symbol), /Game is over/);
});

test('truthful call on the last card still wins for the announcer', () => {
  const { game, last } = endgame();
  const symbol = SpotItBluff.sharedSymbol(game.cards[game.reference], game.cards[last]);
  SpotItBluff.announce(game, 0, last, symbol);
  const res = SpotItBluff.resolve(game, 1, 'call');
  assert.equal(res.truth, true);
  assert.equal(res.over, true);
  assert.equal(res.winner, 0);
  assert.equal(res.taker, 1);
  assert.equal(game.hands[0].length, 0);
});

test('false call on the last card returns the pile and play continues', () => {
  const { game, last } = endgame();
  const symbol = SpotItBluff.referenceSymbols(game).find(s => !game.cards[last].includes(s));
  game.pile = [game.hands[1].pop()];
  SpotItBluff.announce(game, 0, last, symbol);
  const res = SpotItBluff.resolve(game, 1, 'call');
  assert.equal(res.truth, false);
  assert.equal(res.over, false);
  assert.equal(game.status, 'playing');
  assert.equal(game.hands[0].length, 2); // the pile plus the played card
  assert.equal(game.turn, 1);
});

test('stats count claims and calls by player', () => {
  const game = newGame();
  const first = game.turn;
  const honest = truthfulPick(game, first);
  SpotItBluff.announce(game, first, honest.card, honest.symbol);
  SpotItBluff.resolve(game, 1 - first, 'accept');
  const second = game.turn;
  const lie = falsePick(game, second);
  SpotItBluff.announce(game, second, lie.card, lie.symbol);
  SpotItBluff.resolve(game, first, 'call');
  const { stats } = SpotItBluff.summary(game);
  assert.deepEqual(plain(stats.facts), [
    ['Claims', '2'],
    ['Bluffs told', '1'],
    ['Bluffs caught', '1'],
    ['Bluffs through', '0'],
    ['Truthful calls', '0'],
  ]);
  const claims = [0, 0];
  claims[first] = 1;
  claims[second] = 1;
  const calls = [0, 0];
  calls[1 - second] = 1;
  assert.deepEqual(plain(stats.charts.map(c => c.values)), [claims, calls]);
});

test('invalid actions fail fast', () => {
  const game = newGame();
  const p = game.turn;
  const pick = truthfulPick(game, p);
  assert.throws(() => SpotItBluff.resolve(game, 1 - p, 'accept'), /no claim/);
  SpotItBluff.announce(game, p, pick.card, pick.symbol);
  assert.throws(() => SpotItBluff.resolve(game, p, 'accept'), /opponent/);
  assert.throws(() => SpotItBluff.resolve(game, 1 - p, 'fold'), /Unknown action/);
});
