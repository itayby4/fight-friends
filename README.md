# Fight Friends

A free, open source platform fighter that runs in the browser. Every friend
brings their own character, and a budget system keeps all characters equally
strong, so skill decides who wins.

![The seven fighters](docs/fighters.jpg)

**Status:** playable and still early. You can fight on one keyboard, against
the computer, or online with a friend. You can make your own character in
the game. Balance is checked by bots, not yet by human players, and the
move cost formula has a known problem (see "Open problem" in
[docs/PLAN.md](docs/PLAN.md)).

## What is in the game

- **Two ways to play.** The **brawl** (below) is the full fighter: damage,
  combos, nine attacks and supers. The **arena** (new, press Tab on the
  title screen) is a party game: one hit takes a fighter out, everyone runs
  for junk weapons on small tile levels, and the first to win 10 rounds wins.
  It has 8 levels, 12 weapons, a level workshop with a level check,
  challenges with medals, computer fighters, and online play for up to four.
  See [docs/ARENA.md](docs/ARENA.md).
- **Fair by design.** Every character gets the same 100 stat points and the
  same 75 move points. A checker rejects any character that goes over.
- **Combos.** When an attack lands, cancel it into a different attack:
  up to three in a chain. Hits in a combo do less damage and less stun each
  time, a counter shows the hits and damage, and a combo finder rejects
  characters with endless or oversized combos.
- **Nine attacks each:** neutral, side, up, air, down, dash attack, up and
  down in the air, and a special. Extra attacks have their own budget, and
  a character without them borrows the main ones.
- **Super moves.** Hitting (and being hit) fills a meter. When it is full,
  attack + special unleashes a super. Supers are the same for everyone with
  the same kind of special; each character only names theirs.
- **Ledges.** Fall next to the edge of the stage to hang on, then climb up
  or jump back.
- **Items (on or off).** Food heals, a nail bat gives three big swings, and
  a bomb can be thrown (or blows up in your hands). Drops come from the
  fight's own random numbers, so replays and online play stay exact. The
  balance checks always play without items.
- **Smooth puppet animation.** Fighters breathe, run, wind up, snap, squash,
  stretch and tumble. Stages have pixel art backgrounds.
- **Make a character** in the game: pick the look, move the stat sliders,
  edit the moves, and see at once whether it is fair.
- **One shared look.** The seven fighters in the repo are detailed pixel art
  people: junky, funky, and all in one style. Each was made as a single
  picture of six body parts, which the game cuts out and moves like a paper
  puppet, so there are no animation frames to draw.
- **Video look (new, two fighters so far).** Scrapper and Vendo are also
  drawn from frames cut out of short AI-made videos, one per action. The
  game fits those frames to each move's real timing, so the fight is the
  same either way. Press V on the title screen to switch between the video
  look and the puppet. See "Video frames" in [docs/STYLE.md](docs/STYLE.md).
- **Bring your own art.** Put a `parts.png` in a character's folder and the
  game animates it. A character without one is drawn from a built-in kit of
  parts (skin, hair, faces, outfits, and junk worn as costume).
- **Shield, dodge and grab**, the same for everyone.
- **Two to four players** on one computer: players 3 and 4 can be the
  computer or a person with a gamepad. Free-for-all; the last one standing
  wins. (Online play is two players.)
- **Seven fighters, three stages**, a computer opponent with three strengths,
  and touch buttons on phones.
- **Three kinds of special power:** a dash, a leap and a projectile.
- **Online play** between two browsers, with no game server.

Read the full plan in [docs/PLAN.md](docs/PLAN.md) and the art rules in
[docs/STYLE.md](docs/STYLE.md).

## Run the game

You need [Node.js](https://nodejs.org) 20 or newer.

```
npm install
npm run dev
```

Then open the address that appears (usually http://localhost:5173).

**On a phone:** run `npm run dev:lan` instead. It prints a "Network"
address such as `http://192.168.1.20:5173`. Open that address on a phone
that is on the same Wi-Fi. Touch buttons appear, and player 2 starts as the
computer.

**Send it to a friend:** `npm run build:single` makes
`dist/fight-friends.html`, one small file with the whole game inside. A
friend should be able to open it with a double click, with nothing to
install. (This was tested from a local web server, not yet by opening the
file straight from a folder.)

## Controls

| | Player 1 | Player 2 |
|---|---|---|
| Move | A / D | Left / Right |
| Jump (and aim up) | W | Up |
| Down (fast fall, drop through platforms) | S | Down |
| Attack | F | K |
| Special | G | L |
| Shield | H | ; |
| Grab | H + F | ; + K |
| Super (meter full) | F + G | K + L |

- Hold jump for a full jump, or tap it for a short hop.
- Hold a direction (up, down or sideways) while pressing attack for a
  different attack. Attack while running flat out for a dash attack.
- When an attack hits, press attack again with another direction to chain
  it into the next attack (up to three).
- Falling next to the edge of the stage grabs it. Up or toward the stage
  climbs, jump jumps off, down lets go.
- While shielding, tap left or right to dodge roll.
- Attacks beat grabs, grabs beat shields, and shields beat attacks.
- Each fighter has 3 stocks. A match lasts at most 3 minutes; when time is
  up, more stocks wins, then less damage.
- Enter pauses a match on one computer.
- After a match on one computer, press R to watch it again.
- Gamepads work too. On a phone, buttons appear on the screen.

On the title screen:

| Key | What it does |
|---|---|
| A / D, Left / Right | Pick each player's fighter |
| W / S | Pick the stage |
| P | Player 2 is a person, or the computer (easy, normal, hard) |
| T | Items on or off |
| V | Video look or puppet look (for fighters that have both) |
| 3 / 4 | Add player 3 or 4: off, the computer (easy, normal, hard), or a gamepad |
| Z / X, comma / period | Pick player 3's and player 4's fighter |
| I | How to play |
| C | Make a character |
| O | Play online |
| Enter | Fight |
| M | Sound on or off |
| B | Show hitboxes |

## Make a character

**In the game:** press C on the title screen. Change the look, stats and
moves; the report on the right says `FAIR` or `NOT ALLOWED` and why.
"Surprise me" rolls a random fair character to start from. "Save
and play" keeps the character in this browser. "Download file" gives you a
`character.json` you can send to a friend, who loads it with "Load file".

**With Claude:** open this folder with
[Claude Code](https://claude.com/claude-code) and describe your idea, for
example "make me a Fight Friends character: a grumpy vending machine robot
that throws cans". The Character Maker skill in
`.claude/skills/character-maker/` designs it, checks that it is fair, and
saves it in `characters/community/`.

**By hand:** copy `characters/template.json` to
`characters/community/<your-name>/character.json`, change the numbers, and
run the checker below. The rules are explained in
`.claude/skills/character-maker/references/stats-and-costs.md`.

Every character in the `characters/` folder that passes the check shows up
on the title screen.

**A picture for your character (optional):** add a `parts.png` to the
character's folder: one picture with the head, torso, upper arm, forearm,
thigh and shin as six separate parts. [docs/STYLE.md](docs/STYLE.md) has
the layout, and
`.claude/skills/character-maker/assets/parts-sheet-prompt.md` has the prompt
that made the built-in fighters with an image generator. Characters made in
the in-game creator, and characters sent in online play, cannot carry a
picture yet; they are drawn from the kit.

## Make a fighter from a photo (in work)

Press **C** on the title screen and pick **FROM A PHOTO**. Type a name, put
in one photo of one person, and press **MAKE MY FIGHTER**. Then wait. The
game makes a fighter of that person in one go:

- its own picture, drawn as pixel art;
- stats that fit the person, and nine attacks with funny names;
- a short animation for each of its 17 actions (the video look).

The wait screen shows each step, the fighter as soon as it has a body, and
every move as soon as it is filmed. At the end, press **PLAY NOW**. The
fighter is always fair: the game repairs whatever the model wrote until the
fairness check accepts it. **CHANGE THE STATS** opens the form with every
number, for players who want it.

This needs a forge server (`server/forge.ts`), because a browser cannot
hold the keys of a paid model. The server has two modes.

**Test mode.** Every photo gives a copy of the fighter Vendo, step by step,
in about twenty seconds and at no cost. It is for work on the game screens:

```
npm run forge:test
```

**PipeFX mode.** The real thing. It uses the paid models of PipeFX Cloud
with the PipeFX sign-in of the computer that runs the server (the PipeFX
desktop app must be signed in there), and it needs ffmpeg:

```
npm run forge
```

One fighter costs about 73 PipeFX credits of that account and takes about
10 minutes: a model that can see writes the fighter, an image model draws
the body parts and the standing fighter, and a video model films the 17
actions (4 credits each). No person looks at the clips, so the server
checks each one with numbers. A clip that looks wrong is filmed one more
time (at most 4 clips for one fighter). A clip that is still bad is left
out, and the game shows another action in its place. The ready screen then
has a button that films the missing actions again; it does not make the
fighter and its body again. `FORGE_ONLY=idle,side`
films only those actions, for a cheap test; the top of `server/forge.ts`
lists all settings. In this mode the server listens only on its own
computer, answers only the game address (`FORGE_ORIGINS`), and makes one
fighter at a time.

Then open the game as `http://localhost:5173/?forge=http://localhost:8788`.
For real use, build the game with `VITE_FORGE_URL` set to the address of the
server. A forge server on the internet, where each player pays with the
credits of their own PipeFX account, is not built yet.

Good to know:

- The game makes the photo small and sends it to the forge server. The
  server keeps no photo. In PipeFX mode the server sends the photo to two
  models of PipeFX Cloud: the model that looks at it, and the image model
  that draws the body parts. The video model gets only the pixel art.
- A fighter that you save stays in this browser, with its picture and its
  animations. The file from "Download file" does not hold them yet, and
  online play does not send them.
- If the page closes while a fighter is made, open the screen again: the
  game finds the fighter on the server. The test mode keeps a fighter for
  two hours. The PipeFX mode keeps it on disk for a week
  (`~/.fight-friends-forge`), also when the server starts again.
- How it works: [`src/forge/`](src/forge/) has the prompts, the steps of a
  job, and the code that makes any draft of a model fair.

## Play online

1. Both players open the game and pick a fighter as player 1.
2. One presses O and chooses **Host a room**, then sends the room code to
   the friend in any chat app.
3. The friend presses O, chooses **Join a room**, pastes the code, and sends
   back the reply code.
4. The host pastes the reply code and presses Connect. The match starts.

Online, each player uses the player 1 keys. Each side checks the other
side's character, so an unfair one cannot be brought in.

**Short room codes (optional).** Swapping two long codes is clumsy. The repo
includes a tiny room server (`server/signal.mjs`, no dependencies) that
replaces them with a 4-letter code such as `JHTE`. To try it on one
computer:

```
npm run rooms
```

Then open the game as `http://localhost:5173/?signal=http://localhost:8787`.
For real use, host that server somewhere and build the game with
`VITE_SIGNAL_URL` set to its address. The server only passes the two
connection codes; the game itself never goes through it.

Good to know:

- The two browsers connect directly to each other. To find a route, each
  browser asks a public STUN server (run by Google) for its internet
  address. That server never sees the game.
- On some networks a direct connection cannot be made, and joining fails.
  Fixing that needs a relay server, which this project does not have yet.
- Online play was tested between two tabs on one computer. It has not been
  tested between different homes yet.

## Tools

```
npm test                              run all tests
npm run check-character -- <file>     is this character fair?
npm run league                        bots play every character against every other
npm run league -- 40 Scrapper          only the matches of one character (faster)
npm run why-ko -- <file> <file>       how the first character loses stocks: hit off, or fell by itself
npm run stat-probe                    is any stat worth more than the others?
npm run move-probe                    does the move cost formula price trades fairly?
npm run forge:test                    the forge server in test mode (a fighter from a photo, no cost)
npm run forge                         the forge server in PipeFX mode (real fighters, costs PipeFX credits)
npm run build                         build the game into the dist/ folder
npm run build:single                  pack the whole game into one HTML file
```

`check-character` prints the stat points, the cost of every move, the
strongest combo it found, and `FAIR` or `NOT ALLOWED` with the reason.

## License

Code is under the [MIT license](LICENSE). Default art and sound will be
under CC BY 4.0.
