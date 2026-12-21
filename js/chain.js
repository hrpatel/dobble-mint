/**
 * chain.js — "Chain" rules, independent of the DOM.
 * Pick cards in an order where each next card shares a symbol with the current card
 * that has not been used by an earlier move. Clear every card to win; if no legal
 * next card remains first, the player loses.
 */

const SpotItChain = (() => {
  function sharedSymbol(a, b) {
    return a.find(s => b.includes(s));
  }

  /**
   * Deal a new game.
   * @param {number[][]} cards — deck.cards (symbol indices per card)
   * @param {function} prng — seeded random source for the grid order
   */
  function create(cards, prng) {
    return {
      cards,
      grid: SpotItMath.shuffle(cards.map((_, i) => i), prng),
      current: null,
      cleared: new Set(),
      usedSymbols: new Set(),
      status: 'playing', // 'playing' | 'won' | 'lost'
      moves: 0,
      log: [],
    };
  }

  function isPlayable(game, card) {
    if (game.status !== 'playing' || game.cleared.has(card) || card === game.current) return false;
    if (game.current === null) return true;
    const symbol = sharedSymbol(game.cards[game.current], game.cards[card]);
    return !game.usedSymbols.has(symbol);
  }

  function hasMove(game) {
    return game.cards.some((_, card) => isPlayable(game, card));
  }

  /**
   * Pick `card` as the next link in the chain.
   * Returns { result: 'start'|'match'|'used'|'blocked'|'over', ... }.
   */
  function pick(game, card) {
    if (game.status !== 'playing') return { result: 'over', status: game.status };
    if (!Number.isInteger(card) || card < 0 || card >= game.cards.length ||
        game.cleared.has(card) || card === game.current) {
      return { result: 'blocked' };
    }
    if (game.current === null) {
      game.current = card;
      return { result: 'start', current: card, status: game.status, over: false };
    }

    const symbol = sharedSymbol(game.cards[game.current], game.cards[card]);
    if (game.usedSymbols.has(symbol)) {
      return { result: 'used', symbol, over: false };
    }

    const from = game.current;
    game.usedSymbols.add(symbol);
    game.cleared.add(from);
    game.current = card;
    game.moves++;
    game.log.push({ from, to: card, symbol });

    if (game.cleared.size === game.cards.length - 1) {
      game.cleared.add(card);
      game.status = 'won';
      return { result: 'match', symbol, over: true, status: 'won', won: true };
    }
    if (!hasMove(game)) {
      game.status = 'lost';
      return { result: 'match', symbol, over: true, status: 'lost', won: false };
    }
    return { result: 'match', symbol, over: false, status: game.status };
  }

  function summary(game) {
    const total = game.cards.length;
    return {
      over: game.status !== 'playing',
      status: game.status,
      won: game.status === 'won',
      lost: game.status === 'lost',
      total,
      cleared: game.cleared.size,
      left: total - game.cleared.size,
      moves: game.moves,
      usedSymbols: game.usedSymbols.size,
    };
  }

  return { create, pick, isPlayable, summary, sharedSymbol };
})();
