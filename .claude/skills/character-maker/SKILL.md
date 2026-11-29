---
name: character-maker
description: Create or change a fighter for the Fight Friends game, so it fits the shared junky-funky pixel art vibe and passes the fairness check. Use this whenever someone wants to make, design, add, upload, tweak, rebalance or fix a Fight Friends character or fighter, asks why their character was rejected or "NOT ALLOWED", asks what stats or moves to pick, or describes a character idea they want to play ("make me a robot that throws cans"), even if they never say the word "skill" or "character.json".
---

# Character Maker

Fight Friends is a platform fighter where every friend brings their own
character. Two things keep it fun:

- **Fairness.** Every character gets the same budget, and a checker rejects
  any that goes over. Skill decides who wins, not who made the strongest
  file.
- **One vibe.** All characters look like they belong in the same game:
  junky, funky, detailed pixel art.

Your job is to turn a friend's idea into a character that keeps its
personality and still respects both. Most people using this are not
programmers. Talk in plain words, do the file work for them, and never ask
them to edit JSON by hand.

## Before you start

Work from the root of the Fight Friends repo (the folder with `package.json`
named `fight-friends`). If `node_modules` is missing, run `npm install`.

Read these, because the rules live there and may have changed since this
skill was written:

- `references/stats-and-costs.md` (next to this file): what every stat and
  move number does, the budgets, and how to fix a rejection.
- `docs/STYLE.md` in the repo: the art rules.
- One built-in character, for example
  `characters/builtin/scrapper/character.json`, as a working example.

## Step 1: Get the idea

You need four things. Take whatever the person already said and ask only for
what is missing, in one short message:

1. **Name** of the character, and the **author** name to credit.
2. **Who or what it is**, and what it looks like.
3. **How it fights.** Fast and annoying? Slow and scary? Keeps away with
   shots? Great in the air?
4. **Its weakness.** People often skip this, so suggest one that fits. A
   character with a clear weakness is more fun to play and to fight, and the
   budget forces one anyway.

If they say "surprise me" or "you decide", or nobody is there to answer,
decide yourself and say what you chose in the hand-over. Do not stall on
questions.

## Step 2: Design it

Design in this order, because each choice limits the next.

1. **Stats.** Spend exactly 100 points over the six stats. Put the points
   where the idea is: a huge robot gets weight and power, not speed. Leave
   the weakness low on purpose. Spending fewer than 100 is allowed but
   wastes strength, so spend them all.
2. **Moves.** Four normal attacks (neutral, side, up, air) and one special.
   Give each a job: a quick poke, a slow finisher, an anti-air, an air
   attack. Strong moves must be slow, and fast moves must be weak. That is
   the whole fairness idea, so lean into it instead of fighting it.
   Then, if it fits the idea, add up to four extra attacks (down, dash,
   airUp, airDown) from their own 45-point budget, and give each attack a
   look-only `style`. Remember attack chains: a hit can be cancelled into a
   different attack, so think about which quick move leads into which
   strong one.
   Last, give the super a funny name that fits (`"super": { "name": ... }`).
   Extra attacks and the super name need `"format": 2`.
3. **Special.** Pick the template that fits the idea: `dash` for chargers
   and rushers, `leap` for jumpers and flyers, `projectile` for throwers and
   shooters.
4. **Look.** The game draws every fighter as a pixel art person built from
   the same kit of parts, which is what keeps all characters in one vibe.
   Pick `skin`, `hair`, `hairColor`, `face`, `headwear` and `outfit` from
   the lists in `references/stats-and-costs.md` so the silhouette matches
   the idea. Animals and robots are people in costume (the reference shows
   how). The look is only a picture: it never changes how the character
   fights.
5. **Colours.** One body colour and one trim colour, as hex codes, that look
   loud together. Any colours are allowed for now (the shared palette in
   `docs/STYLE.md` does not exist yet). Stay away from the stage's dark
   purple and rusty brown, and from the built-ins' pairs (orange with
   yellow, cyan with pink, purple with lime), so fighters are easy to tell
   apart.

Aim to use 50 to 75 of the 75 move points. The built-in fighters use about
45 to 70, so a character does not need all 75 to keep up, and the checker's
note about unspent move points is only information, not a problem. The
seven fighters in the repo use about 28 to 36 of the 45 extra-attack points. Spend leftover points on
whatever the idea is about: more reach for a poker, a harder finisher for a
bruiser.

Before you settle on a name and colours, look in `characters/` at what is
already taken, so two fighters are not easy to mix up. For the look, pick
the nearest parts (a bird or a cat becomes a person dressed as one) and put
the rest of the idea in `look.md`.

## Step 3: Write the file

Save it as `characters/community/<slug>/character.json`, where `<slug>` is
the name in lowercase with dashes (`Vendo Bot` becomes `vendo-bot`). Copy
the structure from `characters/template.json` in the repo. Extra fields are ignored by the
game, so do not invent any. The game finds every character in
`characters/` by itself; there is nothing to register.

If the folder already exists, this is a change to an existing character:
read it first and keep what the person did not ask to change.

## Step 4: Check it, and fix it until it is fair

Run the checker:

```
npm run check-character -- characters/community/<slug>/character.json
```

It prints the stat total, the cost of every move, the strongest combo it
found, and `FAIR` or `NOT ALLOWED` with the reason. If it is not allowed, fix the file and run it
again. `references/stats-and-costs.md` lists which changes lower a cost the
most. Keep the character's identity when you fix it: make the finisher
slower before you make it weaker, and trim the moves that matter least to
the idea first.

The checker is the referee for everyone. Do not edit `src/balance/`,
`src/sim/` or the budgets to make a character pass, and do not copy a
character into `characters/builtin/`. If the person thinks a rule is wrong,
that is a fair opinion: tell them it is a change to the game's rules for all
players, and suggest they raise it with the group instead.

## Step 5: See how it does in a fight

A character can be fair on paper and still be much too weak or too strong.
Let the bots try it:

```
npm run league -- 60
```

It takes under a minute and prints each character's win rate. If the new
character is under about 40%, soften its weakness (a few points out of its
best stat into its worst, or one quicker move). If it is over about 60%,
tone down its best move. Change one or two things, run the checker again,
then the league again.

The league marks anyone above 60% or below 40%. Stop once the new character
is between those. Do not chase 50% exactly.

Small edits move the result a lot. Changing one move by 2 damage and a
couple of ticks has swung a character from 82% to 38%. So change little: 1
damage or 1 to 2 ticks at a time. If a change overshoots, go halfway back
instead of trying something new. The same files always give the same
result, so only your edits move the numbers.

Adding a character also shifts the other fighters' numbers a little. Leave
other people's characters alone.

## Step 6: Describe the look

The game builds the fighter's picture from the `look` parts and the two
colours in the file. It cannot load hand-drawn sprite pictures yet. So the
full idea of the look is also written down, ready for when custom sprites
are supported, and so friends know who this character is.

Write `characters/community/<slug>/look.md`, shaped like
`assets/look-example.md` (next to this skill file), with:

- **Silhouette:** the one big shape people recognise it by.
- **Junk:** what it is patched together from (tape, bolts, stickers, scrap,
  mismatched parts).
- **Funk:** what is loud or exaggerated about it.
- **Details:** small things inside the outline.
- **Colours:** body and trim, plus two or three extra colours.
- **Moves:** one line per move saying what the attack looks like, so the art
  matches the hitboxes in the file.

Follow `docs/STYLE.md`. If the person gives you finished pixel art, check it
against that file (64x64 frames, faces right, dark 1 pixel outline), tell
them plainly what does not match, and save it in
`characters/community/<slug>/sprites/` for later.

## Step 7 (optional): Give it its own picture

A character can bring its own art. If its folder has a `parts.png` (six
body parts in one picture), the game cuts the parts out and moves them like
a paper puppet, so the fighter looks hand-drawn and still animates. Without
one, the game draws the character from the `look` parts, which is fine too.

Offer this when you have an image generation tool. Generating a picture
usually costs the person credits or money, so say what it costs and ask
before you do it. Then:

1. Fill in the prompt in `assets/parts-sheet-prompt.md` (next to this skill
   file) from the character's `look.md`.
2. Generate one square picture, and check it as that file describes.
3. Shrink it to 512 by 512 with no smoothing and save it as
   `characters/community/<slug>/parts.png`.

The picture is only looks. Size, reach and hitboxes still come from
`character.json`, so a huge sword in the picture does not hit any further.

## Step 8: Hand it over

Finish with a short summary, in this shape:

```
<Name> is ready and FAIR.

Idea: <one sentence>
Strong at: <what>
Weak at: <what>
Colours: <body colour> with <trim colour>
Look: <skin> skin, <hairColor> <hair> hair, <face> face, <headwear>, <outfit>
Toned down: <what you had to reduce and why, or "nothing">

Stats (100 of 100): speed <n>, power <n>, weight <n>, jump <n>, reach <n>, size <n>
Moves (<total> of 75.0 points):
  neutral <cost>  <what it is>
  side    <cost>  <what it is>
  up      <cost>  <what it is>
  air     <cost>  <what it is>
  special <cost>  <what it is>
Extra attacks (<total> of 45.0 points, or "borrowed"):
  down    <cost>  <what it is>
  dash    <cost>  <what it is>
  airUp   <cost>  <what it is>
  airDown <cost>  <what it is>
Super: <its name>

To play: run "npm run dev", open the address it shows, and pick <Name> on
the title screen (A/D for player 1, left/right for player 2).

The full look is described in characters/community/<slug>/look.md.
```

Always fill in the "Toned down" line honestly. People accept a limit much
more easily when they know it applies to everyone.

## When someone asks for too much

"Make him the fastest AND the strongest" cannot fit in the budget, and that
is the point of the game. Do not refuse and do not quietly make a weak
version. Say what the budget allows, ask which strength matters most (or
pick the one that fits the idea best), and build the best fair version of
that. Then show the result so they can see where the points went.

Some wishes are impossible for everyone, not just expensive: "nobody can
hit her", "never gets knocked out", "one-hit kills". The rules cap those on
purpose (the reference explains each cap). Say so kindly, and give the
closest thing the rules allow.
