const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./load');

const get = load('math.js', 'chain.js');
const SpotItMath = get('SpotItMath');
const SpotItChain = get('SpotItChain');

const deckCards = order => plain(SpotItMath.buildDeck(order).cards);
const newGame = (order = 3, seed = 1) =>
  SpotItChain.create(deckCards(order), SpotItMath.makePRNG(seed));

test('grid contains every card once and is deterministic per seed', () => {
  const game = newGame();
  assert.equal(game.grid.length, game.cards.length);
  assert.equal(new Set(game.grid).size, game.cards.length);
  const a = newGame(5, 42).grid;
  const b = newGame(5, 42).grid;
  const c = newGame(5, 43).grid;
  assert.deepEqual(plain(a), plain(b));
  assert.notDeepEqual(plain(a), plain(c));
});

test('the first pick starts the chain without using a symbol', () => {
  const game = newGame();
  const res = SpotItChain.pick(game, 0);
  assert.equal(res.result, 'start');
  assert.equal(game.current, 0);
  assert.equal(game.usedSymbols.size, 0);
  assert.equal(game.cleared.size, 0);
  assert.equal(SpotItChain.isPlayable(game, 0), false);
});

test('a legal next pick uses the shared symbol and clears the old current card', () => {
  const game = newGame();
  SpotItChain.pick(game, 0);
  const symbol = SpotItChain.sharedSymbol(game.cards[0], game.cards[1]);
  const res = SpotItChain.pick(game, 1);
  assert.equal(res.result, 'match');
  assert.equal(res.symbol, symbol);
  assert.equal(game.current, 1);
  assert.equal(game.cleared.has(0), true);
  assert.equal(game.cleared.has(1), false);
  assert.deepEqual(plain([...game.usedSymbols]), [symbol]);
  assert.equal(SpotItChain.isPlayable(game, 0), false);
});

test('reusing a matched symbol is rejected without changing state', () => {
  const game = newGame();
  SpotItChain.pick(game, 0);
  const shared = SpotItChain.sharedSymbol(game.cards[0], game.cards[1]);
  SpotItChain.pick(game, 1);
  const next = game.cards.findIndex((card, i) =>
    i !== 0 && i !== 1 && SpotItChain.sharedSymbol(game.cards[1], card) === shared);
  const before = plain({ current: game.current, cleared: [...game.cleared], used: [...game.usedSymbols], moves: game.moves });
  const res = SpotItChain.pick(game, next);
  assert.equal(res.result, 'used');
  assert.equal(res.symbol, shared);
  assert.deepEqual(plain({ current: game.current, cleared: [...game.cleared], used: [...game.usedSymbols], moves: game.moves }), before);
  assert.equal(SpotItChain.isPlayable(game, next), false);
});

test('clearing every card wins the game', () => {
  const cards = deckCards(2);
  const game = SpotItChain.create(cards, SpotItMath.makePRNG(1));
  // DFS a valid full path over the tiny order-2 deck.
  const N = cards.length;
  const shared = (a, b) => SpotItChain.sharedSymbol(cards[a], cards[b]);
  let path = null;
  const dfs = (cur, visited, used, seq) => {
    if (path) return;
    if (seq.length === N) { path = [...seq]; return; }
    for (let nxt = 0; nxt < N; nxt++) {
      if (visited & (1 << nxt)) continue;
      const sym = shared(cur, nxt);
      if (used & (1 << sym)) continue;
      dfs(nxt, visited | (1 << nxt), used | (1 << sym), [...seq, nxt]);
      if (path) return;
    }
  };
  dfs(0, 1, 0, [0]);
  assert.ok(path, 'expected a winning path');
  path.forEach((card, i) => {
    const res = SpotItChain.pick(game, card);
    assert.equal(res.result, i === 0 ? 'start' : 'match');
    if (i < path.length - 1) assert.equal(res.over, false);
    else assert.equal(res.status, 'won');
  });
  const s = SpotItChain.summary(game);
  assert.equal(s.won, true);
  assert.equal(s.over, true);
  assert.equal(s.cleared, N);
  assert.equal(s.left, 0);
});

test('a dead end loses the game', () => {
  const cards = deckCards(2);
  const game = SpotItChain.create(cards, SpotItMath.makePRNG(1));
  const N = cards.length;
  const shared = (a, b) => SpotItChain.sharedSymbol(cards[a], cards[b]);
  // DFS for a legal prefix that leaves no legal next card before all cards are cleared.
  let path = null;
  const dfs = (cur, visited, used, seq) => {
    if (path) return;
    const next = [];
    for (let nxt = 0; nxt < N; nxt++) {
      if (visited & (1 << nxt)) continue;
      const sym = shared(cur, nxt);
      if (used & (1 << sym)) continue;
      next.push(nxt);
    }
    if (!next.length && seq.length < N) { path = [...seq]; return; }
    for (const nxt of next) {
      dfs(nxt, visited | (1 << nxt), used | (1 << shared(cur, nxt)), [...seq, nxt]);
      if (path) return;
    }
  };
  dfs(0, 1, 0, [0]);
  assert.ok(path, 'expected a losing prefix');
  path.forEach((card, i) => {
    const res = SpotItChain.pick(game, card);
    assert.equal(res.result, i === 0 ? 'start' : 'match');
  });
  const s = SpotItChain.summary(game);
  assert.equal(s.lost, true);
  assert.equal(s.over, true);
  assert.ok(s.left > 0);
  assert.equal(SpotItChain.pick(game, game.current).result, 'over');
});
