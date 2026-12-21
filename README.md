# ⊙ Dobble Mint (Spot It Card Generator)

A premium single-page application for generating custom **Spot It** (also known as **Dobble**) game cards. Built with pure mathematics and modern web technologies.

| Light | Dark |
| :---: | :---: |
| ![Deck designer, light theme](media/designer-light.png) | ![Deck designer, dark theme](media/designer-dark.png) |
| ![Tower game board, light theme](media/game-light.png) | ![Tower game board, dark theme](media/game-dark.png) |
| <img src="media/mobile-designer-light.png" alt="Deck designer on a phone, light theme" width="240"> | <img src="media/mobile-designer-dark.png" alt="Deck designer on a phone, dark theme" width="240"> |
| <img src="media/mobile-game-light.png" alt="Tower game board on a phone, light theme" width="240"> | <img src="media/mobile-game-dark.png" alt="Tower game board on a phone, dark theme" width="240"> |

## 🧬 The Mathematics

The "magic" behind Spot It is based on **Finite Projective Planes**.
- Each **card** represents a **line** in the projective plane.
- Each **symbol** represents a **point** in the projective plane.
- By the axioms of projective geometry, **any two lines intersect at exactly one point**.
- This translates to: **Any two cards share exactly one symbol in common.**

This generator currently supports prime orders $n \in \{2, 3, 5, 7, 11\}$.
- **Total Cards:** $n^2 + n + 1$
- **Symbols per Card:** $n + 1$
- **Total Unique Symbols:** $n^2 + n + 1$

## ✨ Features

- **Mathematical Precision:** Generates valid incidence structures for various orders.
- **Symbol Themes:** Choose from five OpenMoji sets: Animals & Nature, Flags, Food & Drink, Symbols, and Objects. All but Food & Drink can fill the largest deck.
- **Card Shapes:** Generate cards as Circles, Squares, Hexagons, or Octagons.
- **Layout Engines:**
  - **Ring:** Classic Spot It layout with a center symbol.
  - **Grid:** Orderly placement for clarity.
  - **Scatter:** Poisson-disk sampling for a more organic feel.
- **Deep Customization:**
  - Size variance and rotation sliders.
  - Editable seed for reproducible decks.
- **Shareable Links:** Deck settings and the seed are encoded in the URL, so a link recreates the exact deck.
- **Find the Match:** Click any two cards to highlight the symbol they share.
- **Play the Game:** "Tower" with your deck: a solo time trial with best times, two players head to head on one phone or tablet laid flat, or Pass & Play for 2 to 6 players taking turns on the same deal. Games can be paused, and the results screen shows per-card stats.
- **Mint Bluff:** a two-player bluffing game on the same deck. Play a card face down and claim it shares a symbol with the face-up reference card; your opponent accepts or calls. A true call gives the pile to the caller, a lie gives it to the bluffer. Empty your hand to win; a truthful final claim still wins even if called. Uses private hand-off screens so each player's hand stays hidden, and the results screen shows claims and calls by player.
- **Pyramid:** a solo solitaire. One card is the fixed target; the rest form a top-down pyramid. Clear open cards by tapping the symbol each shares with the target, with wrong-tap time penalties and a best time per deck size. The results screen shows per-card stats.
- **Chain:** a solo grid puzzle. Pick cards so each next card shares a symbol with the current card that has not been used before. Clear every card to win; if no legal next card remains, you lose.
- **Light and Dark Modes:** Follows your system setting, with a manual toggle.
- **Print-Ready PDF Export:** Each card is rasterized to a JPEG so emoji print exactly as they look on screen. Choose A4 or US Letter, 2 to 4 cards per row, and optional bleed marks.

## 🚀 Getting Started

Simply open `index.html` in any modern web browser, or use the hosted version at https://hrpatel.github.io/dobble-mint/. No server or installation required!

Run the unit tests with Node (no install needed):

```sh
node --test "tests/*.test.js"
```

### Local Development
Built with vanilla HTML/CSS/JS; PDF export uses [jsPDF](https://github.com/parallax/jsPDF) and fonts use Google Fonts.

## 🛠️ Project Structure

- `index.html` — designer + game shell
- `css/` — design system and game layout
- `js/` — classic script modules loaded in order by `index.html`
- `scripts/build-openmoji.js` — regenerates `js/openmoji.js` (pinned OpenMoji release)
- `tests/` — Node unit tests
- `bench/` — dev-only Playwright benchmark harness; see `bench/README.md`

Ideas and bugs are tracked in [GitHub issues](https://github.com/hrpatel/dobble-mint/issues).

## 📝 License

MIT License - feel free to use and modify for your own game nights!

Symbol artwork in `js/openmoji.js` is from [OpenMoji](https://openmoji.org), the open-source emoji and icon project, licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Exported PDFs credit it on the last page.
