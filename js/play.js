/**
 * play.js — Game view: deals "Tower", "Mint Bluff", "Pyramid", or "Chain" with the designer's current deck.
 * Rules live in tower.js, bluff.js, solitaire.js, and chain.js; the host (app.js) owns the deck, the URL, and switching views.
 */

const SpotItPlay = (() => {
  const TOUCH = navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches;
  const MATCH_FLASH_MS = 350;
  const RESULTS_DELAY_MS = 600;
  const CARD_GAP = 8; // px between cards and around HUD text
  const MIN_PLAYERS = 2;
  const MAX_PLAYERS = 6;
  const NAME_MAX = 16;

  // host: { getDeck() -> { key, settings, deck, symbols, cardSvgs } | null, setOrder(n), exit() }
  let host = null;
  let view = null; // the host's deck with cloned card SVGs we can move between slots
  let viewKey = '';
  let symbolIndex = null; // glyph -> symbol index
  let dealPrng = null;
  let game = null;
  let mode = 'solo';
  let selectedGame = 'tower'; // 'tower' | 'bluff' | 'pyramid' | 'chain', in memory only
  let names = ['Player 1', 'Player 2']; // pass-and-play roster, kept in sync with the inputs
  let series = null; // pass-and-play run: { seed, turn, results: [{ name, totalMs, stats }] }
  let bluffGame = null;
  let bluffPassNext = 'hand'; // 'hand' after a hand-off, 'call' when passing to the opponent
  let bluffSelectedCard = null;
  let bluffLast = null; // last resolve() result for the reveal/next step
  let solGame = null;
  let chainGame = null;
  let cardShape = 'circle';
  let timerId = 0;
  let isOpen = false;
  let quitAction = null;
  let wasPausedBeforeQuit = false;

  const $ = id => document.getElementById(id);
  const board = () => $('board');
  const slot = name => board().querySelector(`[data-slot="${name}"]`);
  const seat = player => board().querySelector(`[data-seat="${player}"]`);
  const isDuel = () => mode === 'duel';

  function init(h) {
    host = h;
    bindStart();
    bindBoard();
    new ResizeObserver(layoutSolitaire).observe($('sol-pyramid'));
  }

  function open() {
    isOpen = true;
    selectedGame = 'tower';
    $('game-tower').checked = true;
    const d = host.getDeck();
    if (d) $('play-order').value = d.settings.order;
    showMenu();
    syncStartScreen();
    document.body.classList.add('in-play');
    $('play-view').classList.remove('hidden');
  }

  function close() {
    isOpen = false;
    stopTimer();
    game = null;
    series = null;
    bluffGame = null;
    bluffSelectedCard = null;
    bluffLast = null;
    solGame = null;
    chainGame = null;
    hideBluffScreens();
    hideSolitaire();
    hideChain();
    document.body.classList.remove('playing', 'in-play');
    $('quit-confirm').classList.add('hidden');
    $('play-view').classList.add('hidden');
  }

  function bindStart() {
    const orderSel = $('play-order');
    SpotItMath.SUPPORTED_ORDERS.forEach(n => {
      const opt = document.createElement('option');
      opt.value = n;
      opt.textContent = `${SpotItDeck.symbolsNeeded(n)} cards · ${n + 1} per card`;
      orderSel.appendChild(opt);
    });
    orderSel.addEventListener('change', e => {
      host.setOrder(+e.target.value);
      syncStartScreen();
    });

    document.querySelectorAll('input[name="mode"]').forEach(inp => {
      inp.addEventListener('change', e => {
        mode = e.target.value;
        syncStartScreen();
      });
    });
    document.querySelectorAll('input[name="game"]').forEach(inp => {
      inp.addEventListener('change', e => {
        selectedGame = e.target.value;
        syncStartScreen();
      });
    });
    renderPlayers();
    syncStartScreen();
    $('add-player').addEventListener('click', () => {
      if (names.length < MAX_PLAYERS) names.push(`Player ${names.length + 1}`);
      renderPlayers();
    });
    if (!TOUCH) {
      $('mode-duel').disabled = true;
      $('mode-note').textContent = '2 Players needs a touch screen: a phone or tablet laid flat.';
    }

    for (const id of ['play-brand-link', 'edit-link', 'play-back-btn']) {
      $(id).addEventListener('click', e => { e.preventDefault(); leave(host.exit); });
    }
    $('start-btn').addEventListener('click', startGame);
    $('again-btn').addEventListener('click', startGame);
    $('menu-btn').addEventListener('click', showMenu);
    $('quit-btn').addEventListener('click', () => requestQuit(showMenu));
    $('handoff-quit-btn').addEventListener('click', () => requestQuit(showMenu));
    $('pause-quit-btn').addEventListener('click', () => requestQuit(showMenu));
    $('quit-keep-btn').addEventListener('click', cancelQuit);
    $('quit-confirm-btn').addEventListener('click', () => {
      const action = quitAction;
      showMenu(); // ends the round first, so leaving the view is not intercepted again
      action();
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && quitAction) cancelQuit();
    });
    $('pause-btn').addEventListener('click', () => setPaused(true));
    $('resume-btn').addEventListener('click', () => setPaused(false));
    $('ready-btn').addEventListener('click', () => beginGame(SpotItMath.makePRNG(series.seed)));
    $('bluff-ready-btn').addEventListener('click', onBluffReady);
    $('bluff-call-btn').addEventListener('click', () => onBluffResolve('call'));
    $('bluff-accept-btn').addEventListener('click', () => onBluffResolve('accept'));
    $('bluff-next-btn').addEventListener('click', onBluffNext);
    for (const id of ['bluff-pass-quit', 'bluff-play-quit', 'bluff-call-quit']) {
      $(id).addEventListener('click', () => requestQuit(showMenu));
    }
    $('sol-pause-btn').addEventListener('click', () => setPaused(true));
    $('sol-resume-btn').addEventListener('click', () => setPaused(false));
    $('sol-quit-btn').addEventListener('click', () => requestQuit(showMenu));
    $('sol-pause-quit-btn').addEventListener('click', () => requestQuit(showMenu));
    $('chain-quit-btn').addEventListener('click', () => requestQuit(showMenu));
    $('chain-grid').addEventListener('click', onChainCardClick);
    // Switching tabs would otherwise let someone study the cards on a running clock
    document.addEventListener('visibilitychange', () => { if (document.hidden) setPaused(true); });
  }

  function renderPlayers() {
    const items = names.map((name, i) => {
      const li = document.createElement('li');
      const input = document.createElement('input');
      input.type = 'text';
      input.value = name;
      input.maxLength = NAME_MAX;
      input.setAttribute('aria-label', `Player ${i + 1} name`);
      input.addEventListener('input', () => { names[i] = input.value; });
      li.appendChild(input);
      if (names.length > MIN_PLAYERS) {
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'btn btn-icon';
        rm.textContent = '✕';
        rm.setAttribute('aria-label', `Remove player ${i + 1}`);
        rm.addEventListener('click', () => { names.splice(i, 1); renderPlayers(); });
        li.appendChild(rm);
      }
      return li;
    });
    $('player-list').replaceChildren(...items);
    $('add-player').classList.toggle('hidden', names.length >= MAX_PLAYERS);
  }

  function readBest(cards, key = `dm-best-${cards}`) {
    try { return Number(localStorage.getItem(key)) || null; } catch { return null; }
  }

  function writeBest(cards, ms, key = `dm-best-${cards}`) {
    try { localStorage.setItem(key, String(Math.round(ms))); } catch { /* private mode */ }
  }

  function syncBest() {
    if (selectedGame === 'bluff' || selectedGame === 'chain') {
      $('best-time').textContent = '';
      return;
    }
    const cards = SpotItDeck.symbolsNeeded(+$('play-order').value);
    if (selectedGame === 'pyramid') {
      const best = readBest(cards, `dm-pyramid-best-${cards}`);
      $('best-time').textContent = best ? `Best time: ${formatTime(best)}` : '';
      return;
    }
    const best = mode === 'solo' && readBest(cards);
    $('best-time').textContent = best ? `Best time: ${formatTime(best)}` : '';
  }

  function syncStartScreen() {
    const bluff = selectedGame === 'bluff';
    const pyramid = selectedGame === 'pyramid';
    const chain = selectedGame === 'chain';
    $('start-title').textContent = chain ? 'Chain' : pyramid ? 'Pyramid' : bluff ? 'Mint Bluff' : 'Tower';
    $('start-rules').textContent = chain
      ? 'Pick cards so each card shares an unused symbol with the previous card. Clear every card to win; get stuck and you lose.'
      : pyramid
        ? 'Clear the pyramid from the top. Tap the symbol an open card shares with the target card — the target never changes.'
        : bluff
          ? 'Play a card face down and claim it shares a symbol with the reference card. Your opponent can accept or call your bluff. Empty your hand to win.'
          : 'Tap the symbol your card shares with the center card to win it. Keep going until the pile is gone.';
    $('mode-picker').classList.toggle('hidden', bluff || pyramid || chain);
    $('mode-note').classList.toggle('hidden', bluff || pyramid || chain);
    $('players-field').classList.toggle('hidden', bluff || pyramid || chain || mode !== 'pass');
    $('best-time').classList.toggle('hidden', bluff || chain);
    syncBest();
  }

  /** True while a round is live or a Pass & Play series awaits its next turn. */
  function inRound() {
    const handoff = !$('handoff').classList.contains('hidden');
    const live = game && game.finishedAt === null && !board().classList.contains('hidden');
    const bluffLive = bluffGame && bluffGame.status === 'playing' && bluffOnScreen();
    const solLive = solGame && solGame.finishedAt === null && !$('solitaire').classList.contains('hidden');
    const chainLive = chainGame && chainGame.status === 'playing' && !$('chain').classList.contains('hidden');
    return Boolean(handoff || live || bluffLive || solLive || chainLive);
  }

  function leave(action) {
    if (inRound()) requestQuit(action);
    else action();
  }

  function pauseOverlay() {
    return selectedGame === 'pyramid' ? $('sol-pause-overlay') : $('pause-overlay');
  }

  function requestQuit(action) {
    if (quitAction) return;
    quitAction = action;
    wasPausedBeforeQuit = !pauseOverlay().classList.contains('hidden');
    if (!wasPausedBeforeQuit) setPaused(true);
    $('quit-note').textContent = mode === 'pass' && selectedGame === 'tower'
      ? 'Progress will be lost, and the remaining players lose their turns.'
      : 'Progress will be lost.';
    $('quit-confirm').classList.remove('hidden');
    $('quit-keep-btn').focus();
  }

  function cancelQuit() {
    if (!quitAction) return;
    quitAction = null;
    $('quit-confirm').classList.add('hidden');
    if (!wasPausedBeforeQuit) setPaused(false);
    else if (!pauseOverlay().classList.contains('hidden')) {
      $(selectedGame === 'pyramid' ? 'sol-resume-btn' : 'resume-btn').focus();
    }
  }

  function hideSolitaire() {
    $('solitaire').classList.add('hidden');
    $('sol-pause-overlay').classList.add('hidden');
  }

  function hideChain() {
    $('chain').classList.add('hidden');
  }

  function showMenu() {
    $('quit-confirm').classList.add('hidden');
    quitAction = null;
    stopTimer();
    game = null;
    series = null;
    bluffGame = null;
    bluffSelectedCard = null;
    bluffLast = null;
    solGame = null;
    chainGame = null;
    hideBluffScreens();
    hideSolitaire();
    hideChain();
    $('sol-target').replaceChildren();
    $('sol-pyramid').replaceChildren();
    $('chain-grid').replaceChildren();
    $('pause-overlay').classList.add('hidden');
    $('handoff').classList.add('hidden');
    board().classList.add('hidden');
    $('results').classList.add('hidden');
    $('start-screen').classList.remove('hidden');
    $('play-error').classList.add('hidden');
    document.body.classList.remove('playing');
    syncBest();
  }

  /**
   * Copy a designer card for the board. The clip-path id is renamed so it never resolves to the
   * hidden designer copy (resources inside display:none subtrees may not render).
   */
  function cloneCard(svg, i) {
    const copy = svg.cloneNode(true);
    const id = `play-clip-${i}`;
    copy.querySelector('clipPath').id = id;
    copy.querySelector('[clip-path]').setAttribute('clip-path', `url(#${id})`);
    copy.querySelectorAll('.is-match').forEach(s => s.classList.remove('is-match'));
    return copy;
  }

  function startGame() {
    const d = host.getDeck();
    if (!d) {
      $('play-error').textContent = 'This deck could not be built. Edit the deck and try again.';
      $('play-error').classList.remove('hidden');
      return;
    }
    if (d.key !== viewKey) {
      view = { deck: d.deck, symbols: d.symbols, cardSvgs: d.cardSvgs.map(cloneCard) };
      symbolIndex = new Map(d.symbols.map((glyph, i) => [glyph, i]));
      dealPrng = SpotItMath.makePRNG(d.settings.seed); // first deal reproducible from the link
      viewKey = d.key;
    }
    cardShape = d.settings.shape;
    $('start-screen').classList.add('hidden');
    $('results').classList.add('hidden');

    if (selectedGame === 'bluff') {
      startBluff();
      return;
    }
    if (selectedGame === 'pyramid') {
      startPyramid();
      return;
    }
    if (selectedGame === 'chain') {
      startChain();
      return;
    }

    if (mode === 'pass') {
      // One seed for the series so every player gets the identical deal
      series = { seed: Math.floor(dealPrng() * 2 ** 31), turn: 0, results: [] };
      names = names.map((n, i) => n.trim() || `Player ${i + 1}`);
      renderPlayers();
      showHandoff();
    } else {
      beginGame(dealPrng);
    }
  }

  function beginGame(prng) {
    view.cardSvgs.forEach(svg => svg.querySelectorAll('.is-match').forEach(s => s.classList.remove('is-match')));
    ['p0', 'p1', 'center'].forEach(name => slot(name).replaceChildren());
    [0, 1].forEach(p => seat(p).classList.remove('locked'));

    game = SpotItGame.create(view.deck.cards, mode, prng, performance.now());

    board().dataset.mode = isDuel() ? 'duel' : 'solo'; // pass-and-play lays out like solo
    $('handoff').classList.add('hidden');
    board().classList.remove('hidden');
    document.body.classList.add('playing');
    $('penalty-toast').textContent = '';
    renderState();
    layoutBoard();
    if (!isDuel()) startTimer();
  }

  function setPaused(on) {
    if (selectedGame === 'pyramid') {
      if (!solGame || solGame.finishedAt !== null || $('solitaire').classList.contains('hidden')) return;
      if (on) SpotItSolitaire.pause(solGame, performance.now());
      else SpotItSolitaire.resume(solGame, performance.now());
      $('sol-pause-overlay').classList.toggle('hidden', !on);
      if (on) $('sol-resume-btn').focus();
      return;
    }
    if (!game || game.finishedAt !== null || board().classList.contains('hidden')) return;
    if (on) SpotItGame.pause(game, performance.now());
    else SpotItGame.resume(game, performance.now());
    $('pause-overlay').classList.toggle('hidden', !on);
    if (on) $('resume-btn').focus();
  }

  function showHandoff() {
    const last = series.results.at(-1);
    $('handoff-prev').textContent = last ? `${last.name} finished in ${formatTime(last.totalMs)}.` : '';
    $('handoff-turn').textContent = `Turn ${series.turn + 1} of ${names.length}`;
    $('handoff-name').textContent = names[series.turn];
    board().classList.add('hidden');
    document.body.classList.remove('playing');
    $('handoff').classList.remove('hidden');
  }

  function finishTurn(s) {
    series.results.push({ name: names[series.turn], totalMs: s.totalMs, stats: s.stats });
    series.turn++;
    if (series.turn < names.length) showHandoff();
    else showLeaderboard();
  }

  function showLeaderboard() {
    const rows = SpotItGame.leaderboard(series.results);
    const list = document.createElement('ol');
    list.className = 'leaderboard';
    rows.forEach(r => {
      const li = document.createElement('li');
      li.className = 'leaderboard-row';
      li.textContent = `${r.rank}. ${r.name} · ${formatTime(r.totalMs)}`;
      list.appendChild(li);
    });
    const top = rows.filter(r => r.rank === 1);
    const verb = top.length > 1 ? 'tie!' : 'wins!';
    fillResult($('result-0'), `${top.map(r => r.name).join(' & ')} ${verb}`, []);
    $('result-0').appendChild(list);
    $('results').dataset.mode = 'solo';
    showStats(rows.map(r => ({ title: `${r.rank}. ${r.name}`, stats: r.stats })));
    $('results').classList.remove('hidden');
  }

  function showStats(entries) {
    $('stats').classList.toggle('hidden', SpotItStats.render($('stats-body'), entries) === 0);
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const BLUFF_SCREENS = ['bluff-pass', 'bluff-play', 'bluff-call', 'bluff-reveal'];

  function svgEl(tag, attrs = {}) {
    const e = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    return e;
  }

  function bluffOnScreen() {
    return BLUFF_SCREENS.some(id => !$(id).classList.contains('hidden'));
  }

  function hideBluffScreens() {
    BLUFF_SCREENS.forEach(id => $(id).classList.add('hidden'));
  }

  function showBluffScreen(id) {
    hideBluffScreens();
    $(id).classList.remove('hidden');
  }

  function startBluff() {
    bluffGame = SpotItBluff.create(view.deck.cards, dealPrng);
    bluffSelectedCard = null;
    bluffLast = null;
    showBluffPass('hand');
  }

  function showBluffPass(next) {
    bluffPassNext = next;
    const active = bluffGame.turn;
    const target = next === 'hand' ? active : 1 - active;
    $('bluff-pass-note').textContent = next === 'hand'
      ? `Turn ${bluffGame.turns + 1}`
      : `Player ${active + 1} played a card face down`;
    $('bluff-pass-name').textContent = `Player ${target + 1}`;
    $('bluff-pass-rules').textContent = next === 'hand'
      ? 'Pick a card from your hand. Keep it hidden from your opponent.'
      : 'Pass the device. Decide whether to accept the claim or call the bluff.';
    $('bluff-ready-btn').textContent = next === 'hand' ? 'View my hand' : 'Call or accept';
    // Clear the private hand before the next screen appears
    $('bluff-hand').replaceChildren();
    $('bluff-claims').classList.add('hidden');
    showBluffScreen('bluff-pass');
  }

  function onBluffReady() {
    if (!bluffGame) return;
    if (bluffPassNext === 'hand') showBluffPlay();
    else showBluffCall();
  }

  function renderBluffReference(container) {
    container.replaceChildren(view.cardSvgs[bluffGame.reference]);
  }

  function symbolArtEl(glyph) {
    const svg = svgEl('svg', { viewBox: '0 0 72 72', class: 'bluff-symbol-art', 'aria-hidden': 'true' });
    const markup = SpotItOpenMoji.get(glyph);
    if (markup) {
      svg.innerHTML = markup;
    } else {
      const text = svgEl('text', {
        x: 36, y: 36, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': 56,
      });
      text.textContent = glyph;
      svg.appendChild(text);
    }
    return svg;
  }

  function makeInlineSymbol(glyph) {
    const span = document.createElement('span');
    span.className = 'bluff-inline-symbol';
    span.appendChild(symbolArtEl(glyph));
    return span;
  }

  function makeSymbolButton(glyph) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bluff-symbol';
    btn.setAttribute('aria-label', `Claim ${glyph}`);
    btn.appendChild(symbolArtEl(glyph));
    return btn;
  }

  function makeCardBack() {
    const svg = svgEl('svg', { viewBox: '0 0 300 300', class: 'card-back', 'aria-hidden': 'true' });
    const C = 150;
    const R = 140;
    let shape;
    if (cardShape === 'square') {
      shape = svgEl('rect', { x: C - R, y: C - R, width: R * 2, height: R * 2, rx: 16, ry: 16 });
    } else if (cardShape === 'hexagon' || cardShape === 'octagon') {
      const sides = cardShape === 'hexagon' ? 6 : 8;
      const pts = [];
      for (let i = 0; i < sides; i++) {
        const a = (Math.PI * 2 * i) / sides - Math.PI / 2;
        pts.push(`${C + R * Math.cos(a)},${C + R * Math.sin(a)}`);
      }
      shape = svgEl('polygon', { points: pts.join(' ') });
    } else {
      shape = svgEl('circle', { cx: C, cy: C, r: R });
    }
    shape.setAttribute('class', 'card-back-shape');
    svg.appendChild(shape);
    svg.appendChild(svgEl('circle', { cx: C, cy: C, r: 46, class: 'card-back-ring' }));
    svg.appendChild(svgEl('circle', { cx: C, cy: C, r: 22, class: 'card-back-dot' }));
    return svg;
  }

  function showBluffPlay() {
    const p = bluffGame.turn;
    bluffSelectedCard = null;
    $('bluff-turn-label').textContent = `Turn ${bluffGame.turns + 1}`;
    $('bluff-play-name').textContent = `Player ${p + 1}`;
    renderBluffReference($('bluff-ref-play'));
    renderBluffHand();
    $('bluff-claims').classList.add('hidden');
    $('bluff-symbols').replaceChildren();
    showBluffScreen('bluff-play');
  }

  function renderBluffHand() {
    const hand = bluffGame.hands[bluffGame.turn];
    $('bluff-play-hint').textContent = bluffSelectedCard === null
      ? `Pick a card to play face down. You hold ${hand.length} card${hand.length === 1 ? '' : 's'}.`
      : 'Card selected. Announce a symbol below, or tap another card.';
    const frag = document.createDocumentFragment();
    for (const card of hand) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bluff-hand-card';
      btn.dataset.card = String(card);
      btn.setAttribute('aria-label', 'Play this card face down');
      if (card === bluffSelectedCard) {
        btn.classList.add('is-selected');
        btn.setAttribute('aria-pressed', 'true');
      }
      btn.appendChild(view.cardSvgs[card]);
      btn.addEventListener('click', () => selectBluffCard(card));
      frag.appendChild(btn);
    }
    $('bluff-hand').replaceChildren(frag);
  }

  function selectBluffCard(card) {
    bluffSelectedCard = bluffSelectedCard === card ? null : card;
    renderBluffHand();
    renderBluffClaims();
  }

  function renderBluffClaims() {
    const wrap = $('bluff-claims');
    const symbols = $('bluff-symbols');
    if (bluffSelectedCard === null) {
      wrap.classList.add('hidden');
      symbols.replaceChildren();
      return;
    }
    $('bluff-claim-hint').textContent = 'What does this card share with the reference? Announce a symbol — truth or bluff.';
    const buttons = SpotItBluff.referenceSymbols(bluffGame).map(sym => {
      const btn = makeSymbolButton(view.symbols[sym]);
      btn.addEventListener('click', () => onBluffAnnounce(sym));
      return btn;
    });
    symbols.replaceChildren(...buttons);
    wrap.classList.remove('hidden');
  }

  function onBluffAnnounce(symbol) {
    if (!bluffGame || bluffSelectedCard === null) return;
    SpotItBluff.announce(bluffGame, bluffGame.turn, bluffSelectedCard, symbol);
    bluffSelectedCard = null;
    showBluffPass('call');
  }

  function renderBluffPile() {
    const el = $('bluff-pile');
    const count = SpotItBluff.summary(bluffGame).pileCount;
    const frag = document.createDocumentFragment();
    for (let i = Math.min(count, 3) - 1; i >= 0; i--) {
      const back = makeCardBack();
      back.style.transform = `translate(${i * 5}px, ${i * 5}px)`;
      frag.appendChild(back);
    }
    el.replaceChildren(frag);
    $('bluff-pile-count').textContent = String(count);
  }

  function renderBluffLog() {
    const items = bluffGame.log.map((e, i) => {
      const li = document.createElement('li');
      const outcome = e.action === 'accept'
        ? 'accepted'
        : e.truth
          ? `called — truthful, Player ${e.taker + 1} takes the pile`
          : `called — bluff, Player ${e.taker + 1} takes the pile`;
      li.textContent = `Turn ${i + 1}: Player ${e.player + 1} claimed ${view.symbols[e.symbol]} · ${outcome}`;
      return li;
    });
    $('bluff-log').replaceChildren(...items);
  }

  function showBluffCall() {
    const claim = bluffGame.pending;
    const caller = 1 - claim.player;
    $('bluff-call-label').textContent = `Turn ${bluffGame.turns}`;
    $('bluff-call-name').textContent = `Player ${caller + 1}`;
    renderBluffReference($('bluff-ref-call'));
    renderBluffPile();
    $('bluff-announce').replaceChildren(
      document.createTextNode(`Player ${claim.player + 1} claims this card shares `),
      makeInlineSymbol(view.symbols[claim.symbol]),
      document.createTextNode(' with the reference.'),
    );
    $('bluff-counts').textContent =
      `Your hand: ${bluffGame.hands[caller].length} · Player ${claim.player + 1}: ${bluffGame.hands[claim.player].length} cards`;
    renderBluffLog();
    showBluffScreen('bluff-call');
  }

  function onBluffResolve(action) {
    if (!bluffGame || !bluffGame.pending) return;
    const caller = 1 - bluffGame.pending.player;
    const res = SpotItBluff.resolve(bluffGame, caller, action);
    if (action === 'accept') {
      bluffLast = res;
      if (res.over) showBluffResults();
      else showBluffPass('hand');
      return;
    }
    showBluffReveal(res);
  }

  function showBluffReveal(res) {
    const entry = bluffGame.log.at(-1);
    $('bluff-reveal-title').textContent = res.truth ? 'Called — truthful' : 'Bluff caught!';
    $('bluff-reveal-text').textContent = res.truth
      ? `Player ${entry.player + 1} told the truth. Player ${res.taker + 1} takes the pile (${res.taken} card${res.taken === 1 ? '' : 's'}).`
      : `Player ${entry.player + 1} was bluffing. Player ${res.taker + 1} takes the pile (${res.taken} card${res.taken === 1 ? '' : 's'}).`;
    $('bluff-reveal-card').replaceChildren(view.cardSvgs[entry.card]);
    const actual = SpotItBluff.sharedSymbol(
      bluffGame.cards[bluffGame.reference], bluffGame.cards[entry.card]);
    $('bluff-reveal-claim').replaceChildren(
      document.createTextNode('Claimed '),
      makeInlineSymbol(view.symbols[entry.symbol]),
      document.createTextNode(' · actually shared '),
      makeInlineSymbol(view.symbols[actual]),
    );
    $('bluff-next-btn').textContent = res.over ? 'See results' : 'Continue';
    bluffLast = res;
    showBluffScreen('bluff-reveal');
  }

  function onBluffNext() {
    if (!bluffLast) return;
    if (bluffLast.over) showBluffResults();
    else showBluffPass('hand');
  }

  function showBluffResults() {
    const s = SpotItBluff.summary(bluffGame);
    const results = $('results');
    results.dataset.mode = 'solo';
    const calls = `${s.calls} call${s.calls === 1 ? '' : 's'}`;
    const caught = `${s.bluffsCaught} bluff${s.bluffsCaught === 1 ? '' : 's'} caught`;
    const through = `${s.bluffsThrough} bluff${s.bluffsThrough === 1 ? '' : 's'} got through`;
    fillResult($('result-0'), `Player ${s.winner + 1} wins!`, [
      `${s.turns} turn${s.turns === 1 ? '' : 's'}`,
      `${calls} · ${caught}`,
      through,
    ]);
    hideBluffScreens();
    showStats([{ title: 'Stats', stats: s.stats }]);
    results.classList.remove('hidden');
  }

  function startPyramid() {
    view.cardSvgs.forEach(svg => svg.querySelectorAll('.is-match').forEach(s => s.classList.remove('is-match')));
    solGame = SpotItSolitaire.create(view.deck.cards, dealPrng, performance.now());
    $('sol-target').replaceChildren(view.cardSvgs[solGame.target]);
    const wrap = $('sol-pyramid');
    wrap.replaceChildren();
    for (const card of solGame.pyramidCards) {
      const el = document.createElement('div');
      el.className = 'sol-card';
      el.dataset.card = String(card);
      el.appendChild(view.cardSvgs[card]);
      wrap.appendChild(el);
    }
    $('sol-timer').textContent = '0:00.0';
    $('sol-penalty').textContent = '';
    $('sol-pause-overlay').classList.add('hidden');
    $('board').classList.add('hidden');
    $('solitaire').classList.remove('hidden');
    document.body.classList.add('playing');
    updateSolitaire();
    layoutSolitaire();
    startTimer();
  }

  function updateSolitaire() {
    if (!solGame) return;
    const s = SpotItSolitaire.summary(solGame, performance.now());
    $('sol-left').textContent = s.left;
    const wrap = $('sol-pyramid');
    for (const card of solGame.pyramidCards) {
      const el = wrap.querySelector(`[data-card="${card}"]`);
      if (!el || el.classList.contains('is-cleared')) continue;
      el.classList.toggle('covered', !SpotItSolitaire.isOpen(solGame, card));
    }
  }

  const SOL_STEP = 0.82; // vertical row spacing as a fraction of the card size

  function layoutSolitaire() {
    if (!solGame) return;
    const wrap = $('sol-pyramid');
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    if (!w || !h) return;
    const rows = solGame.rows;
    const R = rows.length;
    const size = Math.min(w / R, h / (1 + SOL_STEP * (R - 1))) * 0.98;
    const top0 = (h - size * (1 + SOL_STEP * (R - 1))) / 2;
    rows.forEach((row, r) => {
      const left0 = (w - row.length * size) / 2;
      row.forEach((card, c) => {
        const el = wrap.querySelector(`[data-card="${card}"]`);
        if (!el) return;
        el.style.width = `${size}px`;
        el.style.height = `${size}px`;
        el.style.left = `${left0 + c * size}px`;
        el.style.top = `${top0 + r * size * SOL_STEP}px`;
        el.style.zIndex = String(R - r);
      });
    });
  }

  function onSolitaireTap(e) {
    if (!solGame) return;
    const sym = e.target.closest('.symbol');
    const cardEl = e.target.closest('.sol-card');
    if (!sym || !cardEl) return;
    e.preventDefault();
    const card = Number(cardEl.dataset.card);
    if (!SpotItSolitaire.isOpen(solGame, card)) return;
    const symbol = symbolIndex.get(sym.dataset.symbol);
    const res = SpotItSolitaire.claim(solGame, card, symbol, performance.now());
    if (res.result === 'match') {
      sym.classList.add('is-match');
      cardEl.classList.add('is-cleared');
      updateSolitaire();
      const finished = res.over;
      setTimeout(() => {
        sym.classList.remove('is-match');
        cardEl.remove();
      }, MATCH_FLASH_MS);
      if (finished) {
        stopTimer();
        const done = solGame;
        setTimeout(() => { if (solGame === done) showSolitaireResults(); }, RESULTS_DELAY_MS);
      }
    } else if (res.result === 'wrong') {
      restartAnimation(cardEl, 'shake');
      navigator.vibrate?.(60);
      showSolPenalty(SpotItSolitaire.PENALTY_MS);
    }
  }

  function showSolPenalty(ms) {
    const toast = $('sol-penalty');
    toast.textContent = `+${ms / 1000}s`;
    restartAnimation(toast, 'show');
  }

  function showSolitaireResults() {
    const s = SpotItSolitaire.summary(solGame, performance.now());
    const cards = solGame.cards.length;
    const key = `dm-pyramid-best-${cards}`;
    const best = readBest(cards, key);
    const isBest = !best || s.totalMs < best;
    if (isBest) writeBest(cards, s.totalMs, key);
    const results = $('results');
    results.dataset.mode = 'solo';
    fillResult($('result-0'), isBest ? 'New best time!' : 'Pyramid cleared!', [
      formatTime(s.totalMs),
      s.mistakes ? `${s.mistakes} wrong tap${s.mistakes > 1 ? 's' : ''} (+${s.penaltyMs / 1000}s)` : 'No wrong taps',
      isBest ? `${cards}-card deck` : `Best: ${formatTime(best)}`,
    ]);
    showStats([{ title: 'Stats', stats: s.stats }]);
    hideSolitaire();
    results.classList.remove('hidden');
  }

  function startChain() {
    view.cardSvgs.forEach(svg => svg.querySelectorAll('.is-match').forEach(s => s.classList.remove('is-match')));
    chainGame = SpotItChain.create(view.deck.cards, dealPrng);
    const grid = $('chain-grid');
    grid.replaceChildren();
    for (const card of chainGame.grid) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chain-card';
      btn.dataset.card = String(card);
      btn.setAttribute('aria-label', 'Card');
      btn.appendChild(view.cardSvgs[card]);
      grid.appendChild(btn);
    }
    $('chain-hint').textContent = 'Pick any card to start.';
    $('board').classList.add('hidden');
    hideSolitaire();
    hideBluffScreens();
    $('chain').classList.remove('hidden');
    document.body.classList.add('playing');
    updateChain();
  }

  function updateChain() {
    if (!chainGame) return;
    const s = SpotItChain.summary(chainGame);
    $('chain-left').textContent = s.left;
    $('chain-used').textContent = s.usedSymbols;
    const grid = $('chain-grid');
    for (const card of chainGame.grid) {
      const el = grid.querySelector(`[data-card="${card}"]`);
      if (!el) continue;
      el.classList.toggle('is-current', card === chainGame.current);
      el.classList.toggle('is-cleared', chainGame.cleared.has(card));
      el.classList.toggle('is-blocked',
        !chainGame.cleared.has(card) && card !== chainGame.current &&
        chainGame.current !== null && !SpotItChain.isPlayable(chainGame, card));
    }
    if (chainGame.current !== null && chainGame.status === 'playing') {
      $('chain-hint').textContent = 'Pick a card that shares an unused symbol with the outlined card.';
    }
  }

  function onChainCardClick(e) {
    if (!chainGame || chainGame.status !== 'playing') return;
    const cardEl = e.target.closest('.chain-card');
    if (!cardEl) return;
    const card = Number(cardEl.dataset.card);
    const res = SpotItChain.pick(chainGame, card);
    if (res.result === 'used') {
      restartAnimation(cardEl, 'shake');
      navigator.vibrate?.(60);
      $('chain-hint').textContent = 'That symbol has already been used. Pick another card.';
      return;
    }
    if (res.result !== 'start' && res.result !== 'match') return;
    updateChain();
    if (res.result === 'match') {
      $('chain-hint').textContent = `Matched ${view.symbols[res.symbol]}.`;
    }
    if (res.over) {
      const done = chainGame;
      setTimeout(() => { if (chainGame === done) showChainResults(); }, RESULTS_DELAY_MS);
    }
  }

  function showChainResults() {
    const s = SpotItChain.summary(chainGame);
    const results = $('results');
    results.dataset.mode = 'solo';
    fillResult($('result-0'), s.won ? 'Chain complete!' : 'Dead end!', [
      s.won ? `${s.total} cards cleared` : `${s.cleared} of ${s.total} cards cleared`,
      `${s.usedSymbols} symbols used`,
    ]);
    $('stats').classList.add('hidden');
    hideChain();
    results.classList.remove('hidden');
  }

  function layoutBoard() {
    if (!game) return;
    const b = board();
    const cs = getComputedStyle(b);
    const w = b.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const h = b.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const size = isDuel() ? duelCardSize(w, h) : soloCardSize(w, h);
    b.style.setProperty('--card', `${Math.max(0, Math.floor(size))}px`);
  }

  function soloCardSize(w, h) {
    const centerRow = board().querySelector('.center-row');
    const rowGap = parseFloat(getComputedStyle(centerRow).rowGap) || 0;
    const chrome = $('solo-hud').offsetHeight + board().querySelector('.center-meta').offsetHeight + 2 * rowGap;
    const stack = Math.min(w, (h - chrome) / 2);
    const side = Math.min(w / 2 - CARD_GAP, h - chrome);
    board().dataset.layout = side > stack ? 'side' : 'stack';
    return Math.max(stack, side);
  }

  /**
   * Pile at left-middle, players at top-right and bottom-right. For circles, the largest
   * diameter d makes the pile touch both players: (w-d)² + ((h-d)/2)² = d², which solves to
   * d = 4w + h - 2√(3w² + 2wh). Hexagons and octagons sit inside that circle; squares cannot
   * interleave, so they need clear rows or columns. Room is kept for the scores on the left.
   */
  function duelCardSize(w, h) {
    const d = cardShape === 'square'
      ? Math.min(w, h / 2, Math.max(w / 2, h / 3))
      : Math.min(w, h / 2, 4 * w + h - 2 * Math.sqrt(3 * w * w + 2 * w * h));
    const hudWidth = Math.max(...[0, 1].map(p => seat(p).querySelector('.seat-hud').offsetWidth));
    return Math.min(d - CARD_GAP, w - hudWidth - 2 * CARD_GAP);
  }

  function renderState() {
    game.players.forEach((p, i) => slot(`p${i}`).replaceChildren(view.cardSvgs[p.card]));
    if (game.center !== null) slot('center').replaceChildren(view.cardSvgs[game.center]);
    else slot('center').replaceChildren();

    const s = SpotItGame.summary(game, performance.now());
    $('cards-left').textContent = s.cardsLeft;
    s.scores.forEach((n, i) => { $(`score-${i}`).textContent = n; });
  }

  function bindBoard() {
    new ResizeObserver(layoutBoard).observe(board());

    // pointerdown (not click): lower latency and lets two players tap at the same time
    board().addEventListener('pointerdown', e => {
      if (!game) return;
      const sym = e.target.closest('.symbol');
      const slotEl = e.target.closest('[data-slot]');
      if (!sym || !slotEl) return;
      const player = playerForSlot(slotEl.dataset.slot);
      if (player === null) return;
      e.preventDefault();
      handleClaim(player, symbolIndex.get(sym.dataset.symbol));
    });

    $('sol-pyramid').addEventListener('pointerdown', onSolitaireTap);
  }

  /** Solo may tap either card; in a duel each player taps only their own. */
  function playerForSlot(name) {
    if (name === 'p0') return 0;
    if (name === 'p1') return isDuel() ? 1 : null;
    return isDuel() ? null : 0;
  }

  function handleClaim(player, symbol) {
    const res = SpotItGame.claim(game, player, symbol, performance.now());

    if (res.result === 'match') {
      renderState();
      flashMatch(player, symbol);
      if (res.over) {
        stopTimer();
        const finished = game;
        setTimeout(() => { if (game === finished) showResults(); }, RESULTS_DELAY_MS);
      }
    } else if (res.result === 'wrong') {
      restartAnimation(seat(player), 'shake');
      navigator.vibrate?.(60);
      if (game.cfg.lockoutMs) lockSeat(player, game.cfg.lockoutMs);
      if (game.cfg.penaltyMs) showPenalty(game.cfg.penaltyMs);
    }
  }

  function flashMatch(player, symbol) {
    const glyph = view.symbols[symbol];
    const svg = view.cardSvgs[game.players[player].card];
    const sym = [...svg.querySelectorAll('.symbol')].find(s => s.dataset.symbol === glyph);
    sym.classList.add('is-match');
    restartAnimation(seat(player), 'won');
    setTimeout(() => sym.classList.remove('is-match'), MATCH_FLASH_MS);
  }

  function lockSeat(player, ms) {
    const el = seat(player);
    el.classList.add('locked');
    const current = game;
    setTimeout(() => { if (game === current) el.classList.remove('locked'); }, ms);
  }

  function showPenalty(ms) {
    const toast = $('penalty-toast');
    toast.textContent = `+${ms / 1000}s`;
    restartAnimation(toast, 'show');
  }

  /** Re-trigger a CSS animation class even if it is already applied. */
  function restartAnimation(el, cls) {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }

  function formatTime(ms) {
    const tenths = Math.floor(ms / 100);
    const m = Math.floor(tenths / 600);
    const s = ((tenths % 600) / 10).toFixed(1).padStart(4, '0');
    return `${m}:${s}`;
  }

  function timerEl() {
    return selectedGame === 'pyramid' ? $('sol-timer') : $('timer');
  }

  function currentTotalMs() {
    const now = performance.now();
    if (selectedGame === 'chain') return null;
    if (selectedGame === 'pyramid') {
      return solGame ? SpotItSolitaire.summary(solGame, now).totalMs : null;
    }
    return game ? SpotItGame.summary(game, now).totalMs : null;
  }

  function startTimer() {
    stopTimer();
    // Only tenths are shown, so wake at each tenth instead of every frame (#34)
    const tick = () => {
      const totalMs = currentTotalMs();
      if (totalMs === null) return;
      timerEl().textContent = formatTime(totalMs);
      timerId = setTimeout(tick, 100 - (totalMs % 100));
    };
    tick();
  }

  function stopTimer() {
    clearTimeout(timerId);
    const totalMs = currentTotalMs();
    if (totalMs !== null && (selectedGame === 'pyramid' || !isDuel())) {
      timerEl().textContent = formatTime(totalMs);
    }
  }

  function fillResult(el, title, lines) {
    const h = document.createElement('h2');
    h.className = 'result-title';
    h.textContent = title;
    el.replaceChildren(h, ...lines.map(text => {
      const p = document.createElement('p');
      p.textContent = text;
      return p;
    }));
  }

  function showResults() {
    const s = SpotItGame.summary(game, performance.now());
    const cards = game.cards.length;
    const results = $('results');
    if (mode === 'pass') { finishTurn(s); return; }
    results.dataset.mode = mode;

    if (mode === 'solo') {
      const best = readBest(cards);
      const isBest = !best || s.totalMs < best;
      if (isBest) writeBest(cards, s.totalMs);
      const mistakes = s.mistakes[0];
      fillResult($('result-0'), isBest ? 'New best time!' : 'Deck cleared!', [
        formatTime(s.totalMs),
        mistakes ? `${mistakes} wrong tap${mistakes > 1 ? 's' : ''} (+${s.penaltyMs / 1000}s)` : 'No wrong taps',
        isBest ? `${cards}-card deck` : `Best: ${formatTime(best)}`,
      ]);
    } else {
      [0, 1].forEach(p => {
        const won = s.winner === p;
        fillResult($(`result-${p}`), won ? 'You win!' : 'So close!', [
          `${s.scores[p]} – ${s.scores[1 - p]}`,
        ]);
      });
    }
    if (mode === 'solo') {
      showStats([{ title: 'Stats', stats: s.stats }]);
    } else {
      // Fastest average card time first; a player who won nothing goes last
      const speed = e => (e.stats.cards.length ? e.stats.averageMs : Infinity);
      showStats(s.playerStats
        .map((stats, i) => ({ title: `Player ${i + 1}`, stats }))
        .sort((a, b) => speed(a) - speed(b)));
    }
    results.classList.remove('hidden');
  }

  return { init, open, close, leave, inRound, isOpen: () => isOpen };
})();
