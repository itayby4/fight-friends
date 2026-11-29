# Stats, moves and costs

The code is the final word. If something here disagrees with the checker,
trust the checker, and read `src/sim/character.ts` (allowed ranges, what
stats do) and `src/balance/cost.ts` (move costs and budgets).

## Contents

- Stats
- Look
- Moves
- Specials
- Move costs and budgets
- Combo limits
- Fixing a rejection
- Numbers that feel right
- A rough strength check

## Stats

Six stats, each a whole number from 0 to 40 (`size` only goes to 24), adding
up to at most **100**.

| Stat | What 1 point does | Low (about 8) | High (about 28) |
|---|---|---|---|
| speed | Faster on the ground and in the air | Plodding | Darts around |
| power | More damage and knockback dealt (86% at 0, 112% at 40) | Hits feel light | Kills early |
| weight | Knocked back less (it also falls a little faster) | Dies early | Survives long |
| jump | Higher jumps and more control in the air. Everyone can jump once more in the air; **with 24 or more jump, twice** | Barely reaches platforms | Leaps over everything, recovers from far |
| reach | Every hitbox grows (83% at 0, 127% at 40) | Must stand close | Pokes from far |
| size | A **smaller** body, so harder to hit | Big target (54 px tall at 0) | Smallest allowed (30 px tall at 24) |

The built-in fighters, for comparison:

| | speed | power | weight | jump | reach | size |
|---|---|---|---|---|---|---|
| Springo (jumper with a leap) | 16 | 16 | 16 | 24 | 14 | 14 |
| Scrapper (heavy hitter) | 10 | 28 | 28 | 12 | 16 | 6 |
| Zippy (fast and light) | 22 | 12 | 12 | 24 | 14 | 16 |

The stats were tuned so that 12 extra points in any one stat win about as
often as 12 points in any other (`npm run stat-probe` measures this). So
there is no "best" stat: put the points where the idea is.

Things to know:

- The body is `54 - size` pixels tall and about `30 - size / 2` pixels wide:
  30 x 54 at size 0, 18 x 30 at size 24. Size stops at 24 for everyone,
  because a smaller body would slip under ordinary attacks. Nobody can be
  impossible to hit.
- Extremes are risky. A stat under about 8 is a serious weakness, and a stat
  above about 32 leaves too little for the rest. In test matches, a fighter
  with weight 6 and reach 4 lost most of its fights: it was knocked out
  early and had to stand almost inside the opponent to hit.
- Very light fighters (weight under 10) are launched far by every hit. Give
  them enough jump to get back, and do not also make them short-armed.
- `size` is points spent on being small. A giant character has **low** size.
- A heavy character with low jump has trouble getting back to the stage.
  Give heavy characters a dash special, or at least 16 jump if the idea
  needs a projectile.
- Reach scales the whole hitbox: its size and its `x` and `y` position. With
  low reach, boxes shrink and sit closer to the body. Move costs use the
  numbers you write, before reach is applied, so reach never changes a cost.
- Very low jump (under about 10) plus high weight can make a character
  unable to recover. That is a harsh weakness; use it on purpose or not at
  all.

## Look

Every fighter is drawn as a person: a head with a face and hair, a body in
an outfit, and arms and legs that bend. The `look` picks the parts. It has
no effect on the fight. Any part that is left out is picked from the
character's name.

| Part | Choices |
|---|---|
| skin | `light`, `tan`, `brown`, `dark`, and three funky ones: `green`, `blue`, `pink` |
| hair | `none`, `short`, `afro`, `mohawk`, `long`, `ponytail`, `spiky`, `bun` |
| hairColor | `black`, `brown`, `blonde`, `red`, `white`, `pink`, `teal`, `purple` |
| face | `plain`, `shades` (sunglasses), `visor` (a glowing strip), `eyepatch`, `mask` (covers the mouth, like a ninja), `beard`, `mustache`, `angry` (heavy brows) |
| headwear | `none`, `cap`, `beanie`, `headphones`, `bandana`, `hat` (wide brim), `bucket` (a bucket worn as a knight's helmet), `cone` (a traffic cone), `ears` (a hood with animal ears), `antenna` (a headset), `tv` (an old TV set over the whole head), `crown` (cut from a tin can) |
| outfit | `tee`, `jacket` (open over a shirt), `hoodie`, `tank` (bare shoulders), `overalls`, `armor` (a metal chest plate), `tracksuit` (with stripes), `suit` (with a loud tie) |

The body colour is the main colour of the outfit. The trim colour is used
for shoes, stripes, straps and most headwear.

Animals, robots and monsters are done as people in costume, which is part
of the junky look. A cat is a person in an `ears` hood with a `mask`. A
robot wears a `tv` or a `bucket` and `armor`. An alien has `green` skin.
A knight wears a `bucket` and `armor`. A pirate has a `hat` and an
`eyepatch`.

The body size comes from the `size` stat, not from the look. Small junk
details (a knee patch, a sticker or tape, odd shoes, trouser colour) are
picked from the name, so two characters with the same parts still differ.
A low attack is drawn as a kick and a high one as a punch, by itself.

## Moves

Every character needs `neutral`, `side`, `up` and `air`. In the game:

- **neutral:** attack with no direction held, on the ground.
- **side:** attack while holding left or right, on the ground.
- **up:** attack while holding up, on the ground.
- **air:** attack in the air, no direction or sideways.

A character may also have four extra attacks (they need `"format": 2`):

- **down:** attack while holding down, on the ground. Good for a low sweep.
- **dash:** attack while running at full speed. Good for a lunge or barge.
- **airUp:** attack while holding up, in the air.
- **airDown:** attack while holding down, in the air. Good for a stomp.

An extra attack that is left out **borrows** a main one for free: down
borrows neutral, dash borrows side, airUp borrows up and airDown borrows
air. So older characters work unchanged.

Any attack may also say how it looks with `"style"`: `punch`, `uppercut`,
`kick`, `swing`, `headbutt`, `spin` or `slam`. It is only the picture;
without it the game picks a style from the hitbox.

**The super name.** Every character has a super move, used with attack +
special when the meter is full. The super is the same for everyone with the
same kind of special, so it costs nothing and is not in the file, but a
character can give it a name: `"super": { "name": "JUNK STORM" }` (up to 20
letters, needs `"format": 2`).

**Attack chains.** When a normal attack really hits (not a shield, not a
miss), its ending can be cancelled into a *different* attack: up to three
attacks in one chain, each move once (a borrowed attack counts as the move it
borrows). The special or the super may end a chain. This is the same for
everyone and needs nothing in the file, but it affects design: a quick jab
that leads into a strong move is now a real combo, and the combo checker
plays those chains.

| Field | Range | Meaning |
|---|---|---|
| damage | 1 to 30 | Percent added to the victim |
| knockback | 0 to 80 | Launch speed at 0% damage |
| growth | 0 to 150 | Extra launch speed as the victim's damage rises. This is what makes a move a finisher |
| angle | [forward, up], each -100 to 100 | Launch direction. [90, 40] is forward and a bit up; [10, 100] is straight up. Not [0, 0] |
| hitbox.x | -40 to 36 | Pixels forward from the body centre to the box centre |
| hitbox.y | -10 to 80 | Pixels up from the feet to the box centre |
| hitbox.w, hitbox.h | 4 to 80 | Box width and height in pixels |
| startup | 1 to 40 | Ticks before it can hit (60 ticks = 1 second) |
| active | 1 to 20 | Ticks it can hit |
| recovery | 1 to 60 | Ticks after, when the fighter cannot act |

Place hitboxes where the attack looks like it lands. Half the body width
plus half the box width puts a box just in front: for a 26 px wide body and
a 24 px wide box, `x` is about 20. For `up`, use `x` near 0 and `y` a little
above the head (the body height is `54 - size`).

`name` may be 1 to 24 letters long and `author` 1 to 40.

## Specials

One special per character. It can be used once per jump in the air. A
fighter can have only one projectile flying at a time.

An attack started in the air keeps going after landing. So recovery always
counts, and a slow air attack leaves the fighter open on the ground. Keep
air attacks quick: about 16 to 20 ticks from start to finish.

**dash:** the fighter rushes forward with a hitbox. It has all the move
fields above plus `speed` (10 to 90, tenths of a pixel per tick). Distance
is `speed x active / 10` pixels. It does not fall while dashing, so it helps
a heavy character get back to the stage.

**leap:** the fighter shoots upward with a hitbox, and a little forward. It
has the same fields as a dash. Height is `speed x active / 10` pixels. It is
the best special for getting back to the stage, and a good anti-air, so it
costs more than a dash of the same numbers: each pixel of height costs twice
what a pixel of dash distance does. Point its `angle` mostly up, like
[20, 100], and put its hitbox above the body.

For scale: an ordinary jump is 60 to 130 pixels high, and the platforms are
about 60 pixels apart. A leap of 60 pixels is a solid one; 100 is about the
most the 26 point limit allows. It also drifts forward by a third of its
height. A leap always uses up the special until the fighter lands, even
when it starts on the ground.

A big leap removes a heavy character's usual weakness (getting back to the
stage). A heavy character with a high leap and a strong finisher won 82% of
its test fights, so give such a character a weak leap hit or a modest
finisher.

**projectile:** the fighter throws something. It has `damage`, `knockback`,
`growth`, `angle`, `startup`, `recovery`, plus `speed` (10 to 90), `size`
(4 to 24 px) and `life` (10 to 120 ticks). It has no `hitbox` and no
`active`. Range is `speed x life / 10` pixels.

A projectile leaves from the front of the body, a little above the middle,
and flies in a flat straight line. It does not fall or arc. Its `angle` is
the direction the **victim** is launched, not the direction it flies. If
someone asks for a lobbed or bouncing shot, say the game cannot do that yet
and give them the straight version.

## Move costs and budgets

- The five main moves together (neutral, side, up, air, special): at most **75.0 points**.
- The extra attacks together (down, dash, airUp, airDown): at most **45.0 points**, a
  separate budget. A borrowed extra attack costs nothing.
- Any single move: at most **26.0 points**.

A normal move costs:

    power    = damage x 13 + knockback x 2 + growth x 2.5
    area     = hitbox.w x hitbox.h
    reach    = hitbox.x + hitbox.w / 2
    coverage = 100 + area / 60 + (area above 900) / 20 + reach / 4 + (reach above 30) x 2
    time     = 100 + active x 3
    slowness = startup x 2 + recovery + 6, and every point above 40 counts double
               (for normal attacks only the first 20 ticks of recovery count,
               because a hit can cancel the rest in a chain)
    cost     = power x coverage x time / slowness / 10000

In plain words: damage is the expensive part of power. Hitbox size matters
little until the box is bigger than 30 by 30 pixels, and then it gets
expensive fast. Reaching more than 30 pixels in front of the body costs
extra for every pixel (this does not apply to projectiles). Very slow moves get an extra discount, because they are
hard to land.

A dash adds its distance in pixels divided by 10. A projectile costs:

    coverage = the same, with area = size x size and reach = speed x life / 15
    cost     = power x coverage x 300 / slowness / 10000

These numbers were tuned with `npm run move-probe`, which checks that
trading one thing for another at the same cost wins about as often. They
are known to be off at the moment: fast moves and launch power (growth) are
cheaper than they should be, and slow moves dearer. So a character can pass the
point check and still be too strong or too weak. That is why the league in
"A rough strength check" matters.

Every division rounds down, and a cost of exactly 26.0 or a total of exactly
75.0 is allowed.

## Combo limits

The checker also plays the character against punching bags and searches for
combos the victim cannot escape. It rejects a character if:

- one combo deals more than **60%** damage, or
- a combo reaches **9 hits**, which means it may never end, or
- with a full super meter, a combo ending in the super deals more than **75%**.

The search includes attack chains ("cancel into side") as well as waiting
for an attack to end.

The report prints the offending combo, for example `neutral > up > jump,
wait 1, air`. To fix it, slow down the moves in that chain (more startup or
recovery), lower their knockback so the victim is not held in place, or
shrink a hitbox so the follow-up no longer reaches.

You do not need to calculate by hand. Run the checker and read the costs.
Besides `FAIR` or `NOT ALLOWED`, it prints a `Note:` when stat points are
left over, or when 10.0 or more move points are unspent. Spend all the stat
points. Unspent move points are normal: the built-in fighters leave 9 to 33
unspent.

The formulas above are a guide. `src/balance/cost.ts` is what really
decides, and it gets tuned over time, so always trust the checker's numbers
over your own sums.

## Fixing a rejection

From the biggest effect to the smallest:

1. **Add startup.** Each tick of startup counts double. Going from 4 to 8
   startup on a strong move often fixes it alone.
2. **Add recovery.** Makes the move punishable if it misses.
3. **Lower damage.** Damage is the most expensive part of power.
4. **Lower growth or knockback** on moves that are not meant to finish.
5. **Shrink the hitbox** if it is bigger than about 30 by 30 pixels.
6. For a dash: lower `speed` or `active`. For a projectile: lower `life` or
   `speed` first.

If the total is over 75 but no single move is over 26, decide which move
matters least to the idea and make that one plain.

If the stats are over 100, lower the stats the idea needs least.

## Numbers that feel right

Rough ranges, taken from the three built-in characters (their files in
`characters/builtin/` have the exact numbers):

| Kind of move | damage | knockback | growth | startup | recovery | cost |
|---|---|---|---|---|---|---|
| Quick jab | 3 to 5 | 14 to 20 | 8 to 15 | 3 to 4 | 8 to 9 | 5 to 8 |
| Finisher (side) | 7 to 12 | 28 to 34 | 44 to 62 | 7 to 9 | 14 to 17 | 9 to 13 |
| Anti-air (up) | 5 to 9 | 24 to 30 | 32 to 50 | 4 to 7 | 10 to 14 | 10 to 11 |
| Air attack | 4 to 8 | 20 to 26 | 28 to 40 | 4 to 5 | 7 to 10 | 9 to 15 |
| Dash special | 10 | 30 | 48 | 10 | 18 | about 19 |
| Leap special | 5 | 26 | 30 | 6 | 24 | about 18 |
| Projectile special | 5 | 16 | 14 | 12 | 22 | about 9 |

The built-in fighters spend 42 to 66 of their 75 move points, so a new
character does not need to spend all 75 to keep up with them.

A finisher should launch at an angle like [85, 50]. A straight sideways
angle like [100, 0] slides the victim along the floor and rarely knocks out.

**Slow heavy moves.** Slowness is cheap in points, so a huge hit with 20
startup can cost less than a quick jab. It is cheap because it is hard to
land: a third of a second is plenty of time to walk away. A character whose
moves are all that slow loses to anyone quick. Give every character at
least one move with startup 5 or less, and keep finishers at about 14
startup or less unless being slow is the whole joke.

## A rough strength check

    npm run league -- 60

Bots that think ahead play every character against every other and print
win rates. It takes under a minute. The bots are not people, so treat the
result as a signal: a new character under about 40% probably has a weakness
worth softening, and one above about 60% is probably too strong, so tone
down its best move. Do not chase small differences.
