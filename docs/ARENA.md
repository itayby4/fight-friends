# The arena

The arena is the second way to play Fight Friends, next to the brawl. It
takes its rules from party games like Duck Game:

- One hit takes a fighter out. There is no damage and there are no lives.
- Everyone starts a round with empty hands and runs for the junk weapons on
  the level.
- The last fighter standing wins the round. A round is short: about 10 to 30
  seconds.
- The score stays hidden. The score screen shows every 5 rounds. The first to
  win 10 rounds wins the match.
- All fighters have the same body. The look, the shout word and the voice
  are personal; nothing else is. So any fighter is fair in the arena, also a
  fighter made from a photo in a minute.

Open it with **Tab** on the title screen, or add `?arena` to the page address.

## Controls

| Action | Keys 1 | Keys 2 | Gamepad |
|---|---|---|---|
| Move | A / D | Left / Right | Stick or cross |
| Jump (hold: float, and aim a gun up) | W | Up | A |
| Crouch, slide, crawl | S | Down | Stick down |
| Drop through a thin platform | S + W | Down + Up | Down + A |
| Use: fire, swing, light a bomb | F | K | X, right trigger |
| Grab: pick up, throw (+up: high, +down: set down) | G | L | B, left trigger |
| Fall over on purpose, and get up | H | ; | Shoulder buttons |
| Shout your word | E | ' | Y |

On a phone, the on-screen buttons change to USE, GRAB, FALL and SHOUT.

## The lobby

Four bays, one for each player.

- **Join:** press use on a device that is not in a bay (F, K, or a gamepad).
- **Leave:** press grab.
- **Pick a fighter:** left and right.
- **Computer fighters:** the number keys 1 to 4 add a computer to a bay, then
  change its strength (normal, hard, easy), then take it away. Shift and the
  number key changes its fighter.
- **Start:** Enter, or start on a gamepad. A lone player gets a computer
  fighter.
- **C:** make a fighter from a photo for the arena (about 5 credits: the look
  and the puppet parts, no video clips).
- **N:** the level workshop. **Q:** challenges. **O:** online.
  **I:** how to play. **Tab:** back to the brawl.

## Weapons

| Letter | Thing | What it does |
|---|---|---|
| n | Nail gun | 8 fast nails, a small kick back |
| a | Nail strip | Hold use: 12 nails; it shakes more the longer you hold |
| s | Staple scatter | 2 blasts of 7 staples; a big kick, fire it in the air to fly |
| v | Rivet rifle | 3 rivets that go through glass and crates; a hard kick |
| k | Firework box | 3 slow rockets; each one goes off like a small bomb |
| b | Pipe bomb | Use lights it, grab throws it; it goes off after 2.5 seconds |
| r | Rebar | A swing that takes out a fighter and sends nails back |
| l | Leaf blower | Blows fighters and junk away; the pits do the rest |
| d | Trash can lid | Stops every shot from the front; use bashes a fighter over |
| c | Crate | Cover; throw it to knock a fighter over; two shots break it |
| h | Bucket | Worn: stops one shot at the upper body |
| j | Spring boots | Worn: one more jump in the air |

A thrown thing knocks a fighter over but does not take them out. A fall out
of the level takes a fighter out.

## Levels

A level is one screen: 40 by 22 tiles of 16 pixels. It is plain text, one
character per tile:

| Character | Tile |
|---|---|
| `.` | empty |
| `#` | block |
| `=` | thin platform: jump up through it, drop down through it |
| `G` | glass: it stops fighters, and a shot breaks it |
| `S` | start point |
| `?` | a random weapon |
| a weapon letter | that weapon on a pad (see the table above) |

The game has 8 levels (`src/arena/levels.ts`). Rounds take them in a random
order, and each level comes once before any level comes again.

### The level check

Like the fairness check for characters, every level must pass a check
(`src/arena/check.ts`) before it is played. The check makes a jump map of the
level: where a fighter can stand, and how it gets from one place to another
(walk, fall, drop through a thin platform, jump up to 4 tiles and across up
to 5). Then:

- A level needs 2 to 8 start points and at least one weapon.
- Each start point must have a floor under it, and start points on one row
  must be at least 4 tiles apart.
- Each start point must reach a weapon, and each weapon must be reachable.
- No two start points may be cut off from each other.
- Count the steps from each start point to its nearest weapon (a step up
  counts double). The farthest may be at most 8 steps more than the nearest,
  and no weapon may be right next to a start point.

Check the built-in levels or a level code from the command line:

```
npm run check-level
npm run check-level -- "FFL1:junkyard:MY LEVEL:..."
```

### The level workshop

Press **N** in the arena lobby. Paint tiles with the mouse, pick a look, and
watch the check result. A level that passes can be played at once, saved in
the browser, and shared as a level code. Saved levels that pass the check join
the levels of every match on this computer.

## Challenges

Press **Q** in the lobby. Each challenge teaches one thing and gives a bronze,
silver or gold medal. Medals are saved in the browser.

| Challenge | Goal | Opens |
|---|---|---|
| Nail ten cans | Ten cans with eight nails and a crate | at once |
| Blast jump | Reach the flag with staple blasts in the air | at once |
| Hot potato | Break three crates with two pipe bombs | at once |
| Send it back | Swing the rebar to send turret nails back | at once |
| Duck and slide | Slide and crawl under low roofs and turret fire | 6 medals |
| First to 10 | A full match against three hard computer fighters | 10 medals |

## Computer fighters

The computer fighters run inside the simulation (`src/arena/bot.ts`) and use
the match's own random numbers. So they play the same way on every computer,
and an online match can have them too. They use the jump map of the level to
find their way, run for the nearest weapon, step away from an armed fighter,
and fire when they have a clear line. The three strengths differ in how long
they aim, how much their shots wander and how often they step away.

To see how they play on each level, and which weapons make the takedowns:

```
npm run arena-league
```

## Online

Press **O** in the lobby. One player hosts, up to three friends join, and the
host can fill the other seats with computer fighters. Each computer runs the
whole match; only the buttons go over the network, with rollback like the
brawl. Each side checks every fighter and every level, so nobody can bring an
unfair fighter or level. The room server (`npm run rooms`) gives short room
codes; without it, the players swap long codes by hand.

## How it is built

| Part | File |
|---|---|
| Rules, whole numbers only | `src/arena/sim.ts`, `src/arena/types.ts`, `src/arena/world.ts` |
| Weapons as data | `src/arena/weapons.ts` |
| Levels, level codes | `src/arena/levels.ts` |
| Jump map | `src/arena/nav.ts` |
| Level check | `src/arena/check.ts` |
| Computer fighters | `src/arena/bot.ts` |
| Challenges and medals | `src/arena/challenges.ts` |
| Lobby, matches, challenge list | `src/game/arena/mode.ts` |
| Drawing, effects, pictures | `src/game/arena/render.ts`, `effects.ts`, `art.ts` |
| Keys and gamepads | `src/game/arena/input.ts` |
| Level workshop, saved levels | `src/game/arena/workshop.ts`, `levelstore.ts` |
| Online lobby | `src/game/arena/online.ts` |
| Rollback for 2 to 4 players | `src/net/group.ts` |
| Tests | `tests/arena.test.ts`, `tests/arena-levels.test.ts`, `tests/arena-group.test.ts` |

The arena rules have their own version, `ARENA_RULES_VERSION` in
`src/arena/types.ts`. Raise it whenever a rule changes how a match plays out:
online play needs the same rules on both sides.
