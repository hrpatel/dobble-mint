/**
 * bluff.js — "Mint Bluff" rules, independent of the DOM.
 * Two players split the deck around one face-up reference card. On each turn the active player
 * plays a card face down and claims it shares a chosen symbol with the reference; the opponent
 * accepts or calls. A true call gives the pile to the caller, a false one gives it to the liar.
 * The first player to empty their hand and survive the opponent's decision wins.
 */

const SpotItBluff = (() => {
  /** The one symbol two cards share (projective plane guarantees exactly one). */
  function sharedSymbol(a, b) {
    return a.find(s => b.includes(s));
  }

  /** Reference symbols a player may claim (only the reference card's symbols are legal claims). */
  function referenceSymbols(game) {
    return [...game.cards[game.reference]];
  }

  /** True when `card` really shares `symbol` with the reference card. */
  function isTruthful(game, card, symbol) {
    return game.cards[game.reference].includes(symbol) && game.cards[card].includes(symbol);
  }

  /**
   * Deal a new game from a shuffled deck.
   * The reference card comes off the top, the rest are dealt alternately, and the deal PRNG
   * picks who starts.
   * @param {number[][]} cards — deck.cards (symbol indices per card)
   * @param {function} prng — seeded random source
   */
  function create(cards, prng) {
    const order = SpotItMath.shuffle(cards.map((_, i) => i), prng);
    const reference = order.pop();
    const hands = [[], []];
    order.forEach((card, i) => hands[i % 2].push(card));
    const turn = prng() < 0.5 ? 0 : 1;

    return {
      cards,
      reference,
      hands,
      pile: [], // face-down accepted cards, oldest first
      turn,
      status: 'playing', // 'playing' | 'over'
      winner: null,
      pending: null, // { player, card, symbol } while awaiting accept/call
      turns: 0,
      calls: 0,
      bluffsCaught: 0,
      bluffsThrough: 0,
      truthfulCalls: 0,
      log: [], // resolved claims, oldest first
    };
  }

  /**
   * Active player plays `card` face down and claims `symbol` is shared with the reference.
   * The card leaves their hand immediately; resolution decides where it ends up.
   */
  function announce(game, player, card, symbol) {
    if (game.status !== 'playing') throw new Error('Game is over');
    if (game.pending) throw new Error('Waiting for the opponent to accept or call');
    if (player !== game.turn) throw new Error(`It is not player ${player}'s turn`);
    const hand = game.hands[player];
    const i = hand.indexOf(card);
    if (i < 0) throw new Error(`Card ${card} is not in player ${player}'s hand`);
    if (!game.cards[game.reference].includes(symbol)) {
      throw new Error('The claimed symbol is not on the reference card');
    }

    hand.splice(i, 1);
    game.pending = { player, card, symbol };
    game.turns++;
    return game.pending;
  }

  /**
   * Opponent `player` answers the pending claim with `'accept'` or `'call'`.
   * Returns { result, truth, taker, over, winner }. The played card is checked (and, on a call,
   * revealed) only here; previously accepted pile cards are never inspected.
   */
  function resolve(game, player, action) {
    if (game.status !== 'playing') throw new Error('Game is over');
    if (!game.pending) throw new Error('There is no claim to resolve');
    if (player === game.pending.player || player !== 1 - game.pending.player) {
      throw new Error('Only the opponent can accept or call');
    }
    if (action !== 'accept' && action !== 'call') throw new Error(`Unknown action "${action}"`);

    const { player: announcer, card, symbol } = game.pending;
    const truth = isTruthful(game, card, symbol);
    const played = [...game.pile, card];
    game.pending = null;

    if (action === 'accept') {
      game.pile.push(card);
      if (!truth) game.bluffsThrough++;
      game.log.push({ player: announcer, symbol, card, action, truth, taker: null });
      if (game.hands[announcer].length === 0) finish(game, announcer);
      else game.turn = 1 - announcer;
      return { result: 'accepted', truth, taker: null, taken: 0, over: game.status === 'over', winner: game.winner };
    }

    game.calls++;
    if (truth) game.truthfulCalls++;
    else game.bluffsCaught++;
    const taker = truth ? player : announcer;
    game.hands[taker].push(...played);
    game.pile = [];
    game.log.push({ player: announcer, symbol, card, action, truth, taker });
    // A truthful final card still wins even though the caller takes the pile
    if (truth && game.hands[announcer].length === 0) finish(game, announcer);
    else game.turn = 1 - announcer;
    return { result: 'called', truth, taker, taken: played.length, over: game.status === 'over', winner: game.winner };
  }

  function finish(game, winner) {
    game.status = 'over';
    game.winner = winner;
  }

  /** Snapshot for the HUD and results screen. */
  function summary(game) {
    return {
      over: game.status === 'over',
      winner: game.winner,
      turns: game.turns,
      calls: game.calls,
      bluffsCaught: game.bluffsCaught,
      bluffsThrough: game.bluffsThrough,
      truthfulCalls: game.truthfulCalls,
      pileCount: game.pile.length + (game.pending ? 1 : 0),
      handCounts: game.hands.map(h => h.length),
    };
  }

  return { create, announce, resolve, summary, referenceSymbols, isTruthful, sharedSymbol };
})();
