# Fight Friends art style

The look in three words: **junky, funky, detailed** pixel art. This is the
first short version. It will grow when the first real sprites are drawn.

## The screen

- The game draws at **640x360 pixels** and scales up by whole numbers
  (2x = 1280x720, 3x = 1920x1080).
- No smoothing. Every pixel stays a sharp square.

## A fighter

- One animation frame is **64x64 pixels**, transparent background.
- The body fills about **32x48 pixels**. The feet stand on the bottom centre
  of the frame.
- The fighter faces **right** in the picture. The game flips it for left.

## Junky

Characters look built, patched and found, not polished.

- Scrap metal, tape, bolts, stickers, patches, cables, mismatched parts.
- Things are a little crooked. Nothing is perfectly symmetrical.
- Wear and tear: dents, scratches, stains, loose threads.

## Funky

- Loud, saturated colours next to each other.
- Big readable shapes: a huge head, giant hands, a strange hat.
- Bouncy movement. Poses stretch and squash more than real bodies do.

## Detailed

- A dark outline, 1 pixel thick, around the whole body.
- No large flat areas. Inside the outline, add small details: highlights,
  shadows, rivets, stitches, patterns.
- Light comes from the top left.

## Colours

- Use the shared palette (about 32 colours). The palette file is not made
  yet; it comes with the first real sprites.
- Each character picks one main colour and one trim colour, so players can
  tell fighters apart at a glance.

## Animations

Frame counts are a starting point.

| Animation | Frames | Loops |
|---|---|---|
| Idle | 4 | yes |
| Run | 6 | yes |
| Jump (going up) | 2 | no |
| Fall | 2 | yes |
| Neutral attack | 4 | no |
| Side attack | 6 | no |
| Up attack | 5 | no |
| Air attack | 5 | no |
| Special | 6 | no |
| Hurt | 2 | no |
| Knocked out | 1 | no |

## Today: the parts kit

The game draws every fighter as a pixel art person from one kit of parts
(`src/game/sprites.ts`). A character picks `skin`, `hair`, `hairColor`,
`face`, `headwear` and `outfit` in its `character.json`, plus a body colour
and a trim colour.

- **Human:** a head about a quarter of the height, legs about two fifths,
  arms that bend at the elbow and legs that bend at the knee. Fighters stand
  with their fists up, run, tuck their knees to jump, and get knocked back.
- **Funky:** big hair in loud colours, shades, skin in any colour, odd
  shoes, and a little groove while standing still.
- **Junky:** costume pieces made of scrap (a bucket for a helmet, a traffic
  cone for a hat, an old TV over the head), knee patches, tape and stickers.
  Animals and robots are people dressed up as them.

Because everyone uses the same kit, all characters share one vibe without
anyone needing to draw. The fist or foot is drawn where the attack really
hits, so the picture always matches the hitbox: a low attack becomes a
kick, a high one a punch, and the arm stretches as far as it must.

## Picture fighters: a parts sheet

A character can bring its own art without any animation frames. Put a
`parts.png` in the character's folder, next to `character.json`. It is one
picture with six body parts on a plain magenta background (`#ff00ff`), in
two rows, none touching:

    head        torso       upper arm
    forearm     thigh       shin with boot

Each part is drawn once, in side view facing right, with arms and legs
pointing straight down. The game cuts the parts out and moves them on the
same skeleton the kit uses, like a paper puppet (`src/game/puppet.ts`). The
picture can be drawn by hand or made with an image generator. Scrapper's
sheet in `characters/builtin/scrapper/parts.png` is a working example.

A character without a `parts.png` is drawn from the kit. The picture is
only looks: the body's size and every hitbox still come from the numbers in
`character.json`.

The rules above (64x64 frames, animation list) are for frame-by-frame
sprite sheets, which the game cannot load yet.
