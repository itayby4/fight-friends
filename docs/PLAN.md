# Fight Friends: project plan

Fight Friends is a free, open source platform fighter that runs in the
browser. Each friend uploads their own character, and the game makes every
character equally strong, so skill decides who wins.

## 1. The fairness system

Fairness comes from three layers.

### Layer 1: point budget

Every character gets the same 100 points to spend. Nobody can be best at
everything.

| Stat   | More points gives               | The price                |
|--------|---------------------------------|--------------------------|
| Speed  | Faster run and air movement     | Fewer points for power   |
| Power  | More damage and knockback       | Slower attacks           |
| Weight | Harder to knock out             | Fewer points elsewhere   |
| Jump   | Higher jumps, air control, and a second air jump at 24 | Fewer points elsewhere |
| Reach  | Bigger hitboxes                 | Slower startup           |
| Size   | Smaller body is harder to hit   | Small bodies cost points |

The game works out the real numbers (run speed, gravity, jump height, body
size) from these stats. See `src/sim/character.ts`.

**Are the stats worth the same?** `npm run stat-probe` tests this. It makes
seven copies of one plain character with identical moves: one balanced, and
six that each put 12 extra points into a single stat. Bots then play them
all against each other. At first weight won 61% and jump only 39%. After
tuning, every copy wins between 48% and 55%. That is close, not perfect,
and it is measured with bots.

### Layer 2: move cost formula

Players do not get strong moves for free. Each attack has a cost:

    cost = power x coverage x time active / slowness

- **Power:** damage, starting knockback and knockback growth. Damage is the
  expensive part.
- **Coverage:** the hitbox area and how far forward it reaches. Ordinary
  sizes matter little; very big boxes get expensive fast.
- **Slowness:** startup and recovery frames. A fast start counts double, and
  very slow moves get an extra discount because they are hard to land.

A strong attack must be slow, and a fast attack must be weak. A character's
five moves may cost **75 points** together, and one move may cost at most
**26 points**. The exact formula is in `src/balance/cost.ts`.

**Is the formula fair?** `npm run move-probe` tests this. It makes copies of
one character whose moves trade one thing for another at the same cost:
faster but weaker, bigger but weaker, more damage but less launch, and so
on. With the first formula these copies won between 30% and 82% of their
matches, so some trades were far too cheap. After tuning they won between
41% and 59%.

**Open problem.** That tuning was done before two rule changes: an air
attack now keeps going after landing, and grabs were added. Under the new
rules the same probe is off again, from 29% to 82%: fast moves and launch
power are too cheap, and slow moves and long-lasting hitboxes too dear.

What was tried: a full retune (slowness squared, new power weights) fixed
slow moves but made five of seven characters illegal, so it was undone. One
part was kept because it helped and broke nothing: reach past 30 pixels now
costs extra on normal attacks, which brought the long-reach trade from 72%
down to 57%. A hitbox may also sit at most 36 pixels in front of the body.

The formula still needs a careful second tuning pass, done together with
re-fitting the characters. Until then the league is the real test of a
character.

Special powers come from fixed templates. Each template adds a price for
what makes it special:

- Dash attack: pays extra for the distance it travels. (built)
- Leap: shoots upward, for getting back to the stage. Pays double for the
  height it gains. (built)
- Projectile: costs triple, because hitting from far away is safe. (built)
- Counter (window length, damage returned). (later)

To check a character file:

    npm run check-character -- path/to/character.json

It prints the cost of every move and says `FAIR` or `NOT ALLOWED` with the
reason.

### Layer 3: combo rules (the same for everyone)

- Each hit in a combo does less damage than the one before.
- Hitstun shrinks during long combos, so combos must end.
- An automatic combo finder (`src/balance/combos.ts`) tests every character.
  It plays the real simulation against light, medium and heavy punching
  bags and searches for chains of hits the victim cannot escape. A character
  is rejected if one combo deals more than 60%, or reaches 9 hits.

The shield, the dodge roll and the grab are the same for every character,
so they need no budget. The grab has the same reach for every body size and
its throw ignores weight. An earlier version did not, and it pushed small
and light fighters down to a 27% win rate.

### Balance Lab

Bots play fast matches between characters, with no screen, in Node.js.

- `npm run league`: every character against every other. The bots think
  ahead by copying the fight and trying each action in the real simulation,
  so they learn each character's true reach and timing.
- `npm run stat-probe`: checks that no stat is worth more than the others.
- `npm run move-probe`: checks that the move cost formula prices trades
  fairly.

Still to do: suggest fixes automatically, and test with real players. The
target is that no character wins more than about 55% of its matches. Today
the seven characters range from 43% to 59%, measured with the thinking
bots.

**The result depends on who plays.** With the simple button-mashing bots
(`npm run league -- 100 simple`) the same seven characters range from 27%
to 82%: Springo's leap is very strong against mashing, and Zippy's quick
pokes are weak. The thinking bots are the better stand-in for a careful
player, the simple ones for a beginner. Neither is a person, so real
balance is unknown until people play.

Two loopholes were found by reading the rules and closed. Landing used to
cut an air attack short, so a move could be priced as slow and still be
safe; now it keeps going. And a fighter can now have only one projectile
flying at a time, so nobody can spam tiny rapid shots. Closing the first
one shifted the balance a lot (one fighter jumped to 75%), which shows how
much the characters had leaned on it.

One known blind spot: a character's move points do not predict its strength
well. Mittens was rebuilt from a 72 point move set to a 61 point one and
went from a 31% win rate to 44%. So the formula still overprices some
things, and the league is the real test.

## 2. How friends upload characters

There are three levels. All of them use the same budget.

1. **Easy (5 minutes):** pick parts and colours on a ready-made pixel art
   body, and move the stat sliders. (built: press C in the game)
2. **Medium:** upload your own pixel art sprites for each animation.
   (not built yet)
3. **Advanced:** design your own moves and hitboxes. (built: the same
   screen has every move number, with a live preview of the hitbox)

Today a character travels as a `character.json` file: download it in the
creator, send it to a friend, and they load it. Online, each player's
character is sent to the other side automatically and checked there.

A character is one `.ffchar` file: a zip with PNG pictures and one
`character.json` data file. The two built-in characters in
`characters/builtin/` show the current format. Short example:

```json
{
  "format": 1,
  "name": "Example",
  "author": "someone",
  "colors": { "body": "#e8590c", "trim": "#ffd43b" },
  "stats": { "speed": 20, "power": 25, "weight": 20, "jump": 15, "reach": 10, "size": 10 },
  "moves": {
    "neutral": {
      "damage": 4, "knockback": 18, "growth": 12, "angle": [90, -40],
      "hitbox": { "x": 20, "y": 26, "w": 22, "h": 16 },
      "startup": 4, "active": 3, "recovery": 9
    }
  },
  "special": { "template": "projectile", "damage": 5, "speed": 45, "size": 10 }
}
```

Safety rule: a character file holds only JSON and PNG. The game never runs
code from a character file.

### The art style

All characters share one look: **junky, funky, detailed pixel art**. The
rules are in [STYLE.md](STYLE.md).

### The Character Maker skill

Characters from different friends must look like they belong in the same
game. The project ships an AI skill (a `SKILL.md` instruction pack kept in
`.claude/skills/character-maker/`) that walks a friend through making a
character in the shared style. Anyone who opens the repo with Claude can use
it.

What the skill does today:

1. Asks about the character idea (who it is, how it fights, its weakness).
2. Picks stats and moves that fit the idea and stay inside the budgets.
3. Writes `characters/community/<name>/character.json`.
4. Runs the checker and fixes the character until it is fair.
5. Writes `look.md`, a description of the look that follows
   `docs/STYLE.md`, ready for when the game can show sprites.
6. Explains the result and how to play it.

Still to come: preparing real sprite pictures, and packing the `.ffchar`
file for upload. Both wait for sprite loading in the game.

## 3. Technology

- **Web game in TypeScript.** Friends open a link. Nothing to install, and
  it works on phones later.
- **Vite** for running and building. **Vitest** for tests.
- **Canvas 2D** for drawing. The game is 640x360 pixel art, so plain canvas
  is enough. A faster renderer can replace it later without touching the
  fight logic.
- **Own fight simulation.** The fight logic in `src/sim/` uses whole numbers
  only and a fixed 60 ticks per second, so the same inputs always give the
  same result. Online play, replays and the Balance Lab all need this.
- **Online:** rollback netcode (`src/net/rollback.ts`) over a direct
  browser-to-browser connection (`src/net/peer.ts`). There is no game
  server: the two players swap a room code and a reply code by hand.
- **Room server (optional, built):** `server/signal.mjs` turns those two
  long codes into one 4-letter room code. It is not hosted anywhere yet.
- **Backend (later):** a relay for networks where a direct connection
  fails, and shared character storage.
- **Licenses:** MIT for code, CC BY 4.0 for the default art and sound.

## 4. Folder layout

    index.html         The page that hosts the game
    src/sim/           Fight simulation (whole numbers only, no browser code)
    src/balance/       Move costs, fairness check, combo finder, bots, league
    src/net/           Online play: rollback engine and browser connection
    src/game/          Drawing, sprites, sound, input, menus, creator, lobby
    scripts/           Command line tools: checker, league, probes, single-file build
    characters/        Character files: built-in, community, and the template
    tests/             Tests
    docs/              Plan and style guide
    .claude/skills/    Character Maker skill
    server/            Optional room server for short online room codes
    .github/workflows/ Automatic checks and web publishing

## 5. Phases

| Phase | Goal | Done when |
|---|---|---|
| 0. Foundation | Repo, rules document, character file format, style guide | Project is on GitHub with a README and `docs/STYLE.md` |
| 1. Core fight (built) | 2 players on one keyboard, 1 stage, 2 built-in characters | A full match is playable and fun |
| 2. Budget system (built) | Stats, move costs, validator | An unfair character gets rejected |
| 3. Character creator (built) | Character Maker skill, creator screen in the game, parts-kit sprites. Still to do: hand-drawn sprite sheets | A friend makes a character alone, and it matches the style |
| 4. Online (first version built) | Rollback netcode and room codes work between two tabs on one computer. Still to do: test between homes, short room codes, a relay | Two friends fight from different homes |
| 5. Balance Lab (partly built) | Thinking bots, league, stat probe and combo finder are built. Still to do: tune the move cost formula with data, automatic fix suggestions | No character wins more than about 55% |
| 6. Community (started) | Three stages, touch controls and a computer opponent are built. Still to do: 4 players, a shared gallery, a public website | Public release |

Not built yet: ledge grab, items, 4 players.

## 6. Main risks

- **Online play is the hardest part.** The simulation must be deterministic
  from day one, or rollback will not work.
- **Unusual character shapes.** Tiny characters are harder to hit, so size
  costs points.
- **Uploaded content.** Private rooms keep it simple at first. A public
  gallery later needs a report button and moderation.
- **Formula tuning.** The first cost formula will be wrong in places. The
  Balance Lab exists to find and fix that with data.

## 7. Version 3 rules (the "Alive" update)

- Four extra attacks per character (down, dash, airUp, airDown) with their
  own 45-point budget; a missing one borrows a main attack. Files that use
  them are `format: 2`.
- Attack chains: a normal attack that really hits can be cancelled into a
  different attack, up to three per chain, each move once. A chainable
  attack is credited for at most 20 ticks of recovery in its cost.
- Presses during a hit freeze are kept, so chains are not lost to timing.
- Super meter and supers, the same for everyone with the same special.
- Ledges: catch (also at the end of a move), hang, climb, jump off; no
  stalling (one catch per landing, 3 seconds at most, a newcomer knocks the
  holder off).
- The fight runs 2 to 4 fighters; online stays two players.
- The rules version (src/sim/version.ts) is sent when going online, and a
  different version is refused.
- Balance after this update (thinking-bot league, 40 matches per pair):
  every fighter between 43% and 56%.
- Measured after the update (thinking bots): league 60 matches per pair,
  every fighter 42% to 57%. But the probes show the rules moved the value
  of stats and moves, and both need a tuning pass:
  - stat probe: +jump 65%, +speed 63%, +power 46%, +reach 46%, +size 41%,
    +weight 37% (balanced 51%). Moving fast and jumping high pay off more
    now that there are ledges and chains.
  - move probe: faster-but-weaker moves 75%, slower-but-stronger 18%. The
    old problem (fast moves too cheap) got bigger with attack chains.
