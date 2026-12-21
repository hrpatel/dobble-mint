const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./load');

const get = load('math.js', 'solitaire.js');
const SpotItMath = get('SpotItMath');
const SpotItSolitaire = get('SpotItSolitaire');

const deckCards = order => plain(SpotItMath.buildDeck(order).cards);
const newGame = (order = 7, seed = 1) =>
  SpotItSolitaire.create(deckCards(order), SpotItMath.makePRNG(seed), 0);

/** Clear the whole pyramid with correct claims. */
function clearAll(game) {
  while (!SpotItSolitaire.summary(game, 0).over) {
    const card = SpotItSolitaire.openCards(game)[0];
    const symbol = SpotItSolitaire.targetSymbol(game, card);
    SpotItSolitaire.claim(game, card, symbol, 1000);
  }
}

test('every order deals a triangular pyramid sized for legibility', () => {
  const expected = { 2: 6, 3: 10, 5: 15, 7: 15, 11: 10 };
  for (const order of SpotItMath.SUPPORTED_ORDERS) {
    const game = newGame(order);
    const count = SpotItSolitaire.pyramidCount(
      SpotItMath.buildDeck(order).numCards - 1,
      SpotItSolitaire.maxRowsForOrder(order));
    assert.equal(count, expected[order], `order ${order}`);
    const dealt = game.rows.flat();
    assert.equal(dealt.length, count);
    assert.equal(new Set(dealt).size, count);
    game.rows.forEach((row, r) => assert.equal(row.length, r + 1, `row ${r}`));
    assert.ok(!dealt.includes(game.target), 'target is set aside');
    assert.equal(new Set([game.target, ...dealt]).size, count + 1);
  }
});

test('higher orders use shallower pyramids', () => {
  assert.equal(SpotItSolitaire.maxRowsForOrder(2), 7);
  assert.equal(SpotItSolitaire.maxRowsForOrder(3), 7);
  assert.equal(SpotItSolitaire.maxRowsForOrder(5), 5);
  assert.equal(SpotItSolitaire.maxRowsForOrder(7), 5);
  assert.equal(SpotItSolitaire.maxRowsForOrder(11), 4);
});

test('deal is deterministic per seed and differs across seeds', () => {
  const deal = seed => {
    const g = SpotItSolitaire.create(deckCards(5), SpotItMath.makePRNG(seed), 0);
    return plain({ target: g.target, rows: g.rows });
  };
  assert.deepEqual(deal(42), deal(42));
  assert.notDeepEqual(deal(42), deal(43));
});

test('only the apex is open at the start; covered cards reject claims', () => {
  const game = newGame(7);
  const open = SpotItSolitaire.openCards(game);
  assert.deepEqual(plain(open), [game.rows[0][0]]);
  const covered = game.rows[1][0];
  const res = SpotItSolitaire.claim(
    game, covered, SpotItSolitaire.targetSymbol(game, covered), 10);
  assert.equal(res.result, 'blocked');
  assert.equal(game.mistakes, 0);
  assert.equal(game.removed.size, 0);
});

test('every pyramid card shares exactly one symbol with the target', () => {
  for (const order of [2, 3, 5, 7]) {
    const game = newGame(order);
    for (const card of game.pyramidCards) {
      const shared = game.cards[game.target].filter(s => game.cards[card].includes(s));
      assert.equal(shared.length, 1, `order ${order}, card ${card}`);
      assert.equal(SpotItSolitaire.targetSymbol(game, card), shared[0]);
    }
  }
});

test('clearing the apex opens both cards in the next row', () => {
  const game = newGame(5);
  const apex = game.rows[0][0];
  const symbol = SpotItSolitaire.targetSymbol(game, apex);
  const res = SpotItSolitaire.claim(game, apex, symbol, 500);
  assert.equal(res.result, 'match');
  assert.equal(res.over, false);
  assert.deepEqual(plain(SpotItSolitaire.openCards(game)), plain(game.rows[1]));
});

test('wrong tap costs a penalty and leaves the card in place', () => {
  const game = newGame(3);
  const card = game.rows[0][0];
  const wanted = SpotItSolitaire.targetSymbol(game, card);
  const wrong = game.cards[card].find(s => s !== wanted);
  const res = SpotItSolitaire.claim(game, card, wrong, 400);
  assert.equal(res.result, 'wrong');
  assert.equal(res.target, wanted);
  assert.equal(game.mistakes, 1);
  assert.equal(game.penaltyMs, SpotItSolitaire.PENALTY_MS);
  assert.equal(game.removed.size, 0);
  assert.equal(SpotItSolitaire.isOpen(game, card), true);
  const s = SpotItSolitaire.summary(game, 1400);
  assert.equal(s.totalMs, 1400 + SpotItSolitaire.PENALTY_MS);
});

test('pause stops the clock and rejects claims', () => {
  const game = newGame(5);
  const apex = game.rows[0][0];
  SpotItSolitaire.pause(game, 100);
  assert.equal(SpotItSolitaire.claim(game, apex, SpotItSolitaire.targetSymbol(game, apex), 500).result, 'paused');
  SpotItSolitaire.resume(game, 600);
  assert.equal(SpotItSolitaire.summary(game, 1600).elapsedMs, 1100);
  const res = SpotItSolitaire.claim(game, apex, SpotItSolitaire.targetSymbol(game, apex), 1600);
  assert.equal(res.result, 'match');
});

test('stats time each cleared card, including wrong-tap penalty', () => {
  const game = newGame(2);
  const first = game.rows[0][0];
  const wanted = SpotItSolitaire.targetSymbol(game, first);
  const wrong = game.cards[first].find(s => s !== wanted);
  SpotItSolitaire.claim(game, first, wrong, 100);
  SpotItSolitaire.claim(game, first, wanted, 3000);
  const second = SpotItSolitaire.openCards(game)[0];
  SpotItSolitaire.claim(game, second, SpotItSolitaire.targetSymbol(game, second), 3500);
  const { stats } = SpotItSolitaire.summary(game, 3500);
  assert.deepEqual(plain(stats.cards.map(c => c.ms)), [5000, 500]);
  assert.deepEqual(plain(stats.cards.map(c => c.wrong)), [1, 0]);
  assert.equal(stats.wrongTaps, 1);
  assert.equal(stats.fastest.ms, 500);
  assert.equal(stats.slowest.ms, 5000);
  assert.equal(stats.averageMs, 2750);
});

test('clearing every open card empties the pyramid and ends the game', () => {
  const game = newGame(2);
  assert.equal(game.pyramidCards.length, 6);
  clearAll(game);
  const s = SpotItSolitaire.summary(game, 5000);
  assert.equal(s.over, true);
  assert.equal(s.left, 0);
  assert.equal(s.cleared, 6);
  assert.equal(SpotItSolitaire.claim(game, game.rows[0][0], 0, 6000).result, 'over');
});
