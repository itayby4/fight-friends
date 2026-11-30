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

## Stage backgrounds

A stage may have a background picture: `src/game/stages/art/<stage>.png`,
640 x 360 pixels. The ground and platforms are still drawn by the game on
top of it, because they must match the real collision boxes, so the
picture is only scenery. Without a picture, the stage is drawn from its
colours alone.

The three stages were made with an image generator (GPT Image 2.6) from
this prompt, then shrunk to 640 x 360. Change the second paragraph for a
new stage:

```
A background for a 2D retro fighting game stage, in a "junky, funky,
detailed pixel art" style. Side view, wide landscape.

<THE PLACE: what is far away on the left and right, what is in the sky,
the time of day, two or three funny junk details, and the main colours
with hex codes>.

The middle and lower half of the picture are calm and darker, with only
far-away silhouettes, so fighters drawn in front stay easy to see. True
low-resolution pixel art on a small grid, scaled up with sharp square
pixels, limited palette, dark outlines, no anti-aliasing, no blur, no
gradients. No characters, no people, no text, no letters, no UI, no ground
platform in the front centre.
```

Ask for a 16:9 picture. The game darkens it a little so the fighters stand
out.

## Video frames (the "video look")

A character folder may hold an `anim/` folder: strips of frames cut from
short AI-made videos, one strip per action, and an `anim.json` describing
them. When it is there, the game draws the fighter from those frames
instead of the puppet (V on the title screen switches back).

The frames are only pictures. The game spreads the wind-up frames over a
move's real startup, shows the "peak" frame while the move can hit, and
spreads the rest over the recovery. So the video's own speed never matters,
and the fight is exactly the same with either look.

How Scrapper and Vendo were made (about 75 PipeFX credits each):

1. **One picture of the whole fighter**, in a ready stance facing right,
   made by an image model from the fighter's `parts.png`.
2. **Put it small in the middle** of a 1024 x 1024 picture, about half the
   height, on one flat colour the fighter does not wear (bright green, or
   magenta for a fighter with green clothes). The room around it is what
   keeps arms and jumps inside the picture.
   `node scripts/anim/start-frame.mjs frame <picture> <out.png> green` does it.
3. **Seventeen 4-second clips** from that picture (Seedance 2 Mini, 480p,
   image-to-video, 4 credits each): idle, run, jump, hurt, shield, grab,
   ledge, the nine attacks and the super. Every prompt says: one action
   only, then stand still; locked camera, no zoom; the whole character
   stays small and inside the picture; the flat background never changes;
   no effects or sparks.
4. **Cut them** with
   `node scripts/anim/build-clips.mjs <folder with clips> <character folder> [height factor]`.
   It removes the background, drops frames where the video added sparks or
   other effects, finds the peak of each action and writes the strips. The
   height factor (1.05 by default) is how tall the standing fighter is
   compared with its hit box; use more for antennas or tall hats.

Look at the strips before keeping them, and make a clip again if the video
zoomed in, turned the fighter around, or drew something odd.

The forge server does these four steps on its own for a fighter from a
photo (`server/real.ts`). `node scripts/anim/cut-one.mjs` cuts one clip and
prints numbers that tell a good clip from a bad one.
