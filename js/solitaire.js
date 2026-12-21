/**
 * solitaire.js — "Pyramid" solitaire rules, independent of the DOM.
 * One card is set aside as the fixed target; the rest form a top-down pyramid of rows
 * (row r holds r+1 cards). A card is open once every card covering it in the row above is
 * gone. Clear open cards by tapping the unique symbol each shares with the target. The
 * target never changes, so every open card is always clearable; the clock and wrong-tap
 * penalties are the challenge.
 */

const SpotItSolitaire = (() => {
  const PENALTY_MS = 2000;
  const MAX_ROWS = 7;
  const MAX_PYRAMID = (MAX_ROWS * (MAX_ROWS + 1)) / 2; // classic 7-row pyramid

  function sharedSymbol(a, b) {
    return a.find(s => b.includes(s));
  }

  function orderOf(cards) {
    return Math.round((Math.sqrt(4 * cards.length - 3) - 1) / 2);
  }

  // Fewer rows on larger decks keep each card and its symbols readable on phones.
  function maxRowsForOrder(order) {
    if (order >= 11) return 4;
    if (order >= 5) return 5;
    return MAX_ROWS;
  }

  /** Largest triangular T_R <= min(pool, T_maxRows): the number of cards dealt to the pyramid. */
  function pyramidCount(pool, maxRows = MAX_ROWS) {
    const limit = Math.min(pool, (maxRows * (maxRows + 1)) / 2);
    let r = 0;
    while (((r + 1) * (r + 2)) / 2 <= limit) r++;
    return (r * (r + 1)) / 2;
  }

  /** Row widths for a triangular count: 1, 2, 3, ... */
  function rowWidths(count) {
    const widths = [];
    let used = 0;
    for (let w = 1; used + w <= count; w++) {
      widths.push(w);
      used += w;
    }
    return widths;
  }

  function activeMs(game, now) {
    const pausedNow = game.pausedAt === null ? 0 : now - game.pausedAt;
    return now - game.startedAt - game.pausedMs - pausedNow;
  }

  /**
   * Deal a new game.
   * @param {number[][]} cards — deck.cards (symbol indices per card)
   * @param {function} prng — seeded random source
   * @param {number} now — start time in ms
   */
  function create(cards, prng, now) {
    const shuffled = SpotItMath.shuffle(cards.map((_, i) => i), prng);
    const target = shuffled.shift();
    const count = pyramidCount(shuffled.length, maxRowsForOrder(orderOf(cards)));
    const picked = shuffled.slice(0, count);
    const rows = [];
    let k = 0;
    for (const w of rowWidths(count)) {
      rows.push(picked.slice(k, k + w));
      k += w;
    }

    // A card at (row r, col c) is covered by the row above at cols c-1 and c
    const parents = new Map();
    rows.forEach((row, r) => {
      row.forEach((card, c) => {
        const above = r === 0
          ? []
          : [rows[r - 1][c - 1], rows[r - 1][c]].filter(x => x !== undefined);
        parents.set(card, above);
      });
    });

    return {
      cards,
      target,
      rows,
      parents,
      pyramidCards: picked,
      removed: new Set(),
      startedAt: now,
      finishedAt: null,
      pausedAt: null,
      pausedMs: 0,
      penaltyMs: 0,
      mistakes: 0,
      log: [],
    };
  }

  function isOpen(game, card) {
    if (game.removed.has(card)) return false;
    const parents = game.parents.get(card);
    if (!parents) return false;
    return parents.every(p => game.removed.has(p));
  }

  function openCards(game) {
    return game.pyramidCards.filter(card => isOpen(game, card));
  }

  /** The unique symbol shared by the target card and `card`. */
  function targetSymbol(game, card) {
    return sharedSymbol(game.cards[game.target], game.cards[card]);
  }

  function pause(game, now) {
    if (game.pausedAt !== null || game.finishedAt !== null) return;
    game.pausedAt = now;
  }

  function resume(game, now) {
    if (game.pausedAt === null) return;
    game.pausedMs += now - game.pausedAt;
    game.pausedAt = null;
  }

  /**
   * Claim `symbol` on `card` at time `now`.
   * Returns { result: 'match'|'wrong'|'blocked'|'paused'|'over', ... }.
   */
  function claim(game, card, symbol, now) {
    if (game.finishedAt !== null) return { result: 'over' };
    if (game.pausedAt !== null) return { result: 'paused' };
    if (!isOpen(game, card)) return { result: 'blocked' };

    const t = activeMs(game, now);
    const wanted = targetSymbol(game, card);
    if (symbol !== wanted) {
      game.mistakes++;
      game.penaltyMs += PENALTY_MS;
      game.log.push({ card, symbol, result: 'wrong', t });
      return { result: 'wrong', target: wanted };
    }

    game.removed.add(card);
    game.log.push({ card, symbol, result: 'match', t });
    if (game.removed.size === game.pyramidCards.length) game.finishedAt = now;
    return {
      result: 'match',
      symbol,
      cleared: game.removed.size,
      total: game.pyramidCards.length,
      over: game.finishedAt !== null,
    };
  }

  function stats(game) {
    const cards = [];
    let prevT = 0;
    let wrong = 0;
    for (const e of game.log) {
      if (e.result === 'wrong') { wrong++; continue; }
      cards.push({
        player: 0, card: e.card, wrong, ms: e.t - prevT + wrong * PENALTY_MS,
      });
      prevT = e.t;
      wrong = 0;
    }
    const byTime = [...cards].sort((a, b) => a.ms - b.ms);
    return {
      cards,
      wrongTaps: game.mistakes,
      fastest: byTime[0] ?? null,
      slowest: byTime.at(-1) ?? null,
      averageMs: cards.length ? cards.reduce((sum, c) => sum + c.ms, 0) / cards.length : 0,
    };
  }

  function summary(game, now) {
    const over = game.finishedAt !== null;
    const elapsedMs = activeMs(game, over ? game.finishedAt : now);
    const total = game.pyramidCards.length;
    return {
      over,
      elapsedMs,
      penaltyMs: game.penaltyMs,
      totalMs: elapsedMs + game.penaltyMs,
      cleared: game.removed.size,
      total,
      left: total - game.removed.size,
      mistakes: game.mistakes,
      get stats() { return stats(game); },
    };
  }

  return {
    create, claim, pause, resume, isOpen, openCards, targetSymbol, summary,
    sharedSymbol, pyramidCount, rowWidths, maxRowsForOrder, MAX_PYRAMID, PENALTY_MS,
  };
})();
