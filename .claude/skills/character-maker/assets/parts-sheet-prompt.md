# Prompt for a parts sheet

Use this with an image generator to make a `parts.png` for a character. It
is the prompt that made the seven fighters in the repo (with GPT Image 2.6;
Nano Banana also worked). Fill in the two parts in angle brackets and
change the six numbered lines to fit the character.

```
A pixel art sprite parts sheet for a 2D cut-out puppet animation in a retro
fighting game, in a "junky, funky, detailed pixel art" style.

The character is <NAME>, <ONE LONG SENTENCE: who they are, skin, hair, face,
what is on the head, top, arms and hands, trousers, shoes, and two or three
junk details such as patches, tape, bottle caps or tin cans>.

Show the character taken apart into exactly six separate body parts, laid
out in a tidy grid of two rows and three columns, with wide empty space
between the parts. The parts must not touch or overlap each other. Each part
is drawn once, in side view facing right, upright:
1. Head with neck (<hair, face, headwear>).
2. Torso only: the chest and hips in <the top>, with no head, no arms and
   no legs.
3. Upper arm only: <a sleeve or a bare arm> from shoulder to elbow, pointing
   straight down.
4. Forearm with <a fist, glove or mitten>, pointing straight down.
5. Thigh only: <a trouser leg> from hip to knee, pointing straight down,
   with <a knee patch or pad>.
6. Shin with <a shoe or boot>, pointing straight down.

Style rules: true low-resolution pixel art on a small grid, scaled up with
sharp square pixels. A dark 1-pixel outline around every part. Loud
saturated colours, small limited palette, small details inside the outline.
No anti-aliasing, no blur, no gradients.

Background: one flat solid bright magenta colour, #ff00ff, with nothing else
on it. Do not use magenta, pink or purple anywhere on the character itself.
No text, no letters, no labels, no numbers, no arrows, no border, no shadows.
```

## After generating

- Ask for a square picture.
- Look at it. There must be exactly six separate parts, none touching, in
  the order above. If a part is missing or two parts touch, generate again.
- The background may come back see-through or magenta. Both work.
- Shrink it to 512 by 512 pixels with no smoothing ("nearest neighbour"),
  and save it as `parts.png` in the character's folder, next to
  `character.json`. Under 300 KB is good.
- Run the game and look at the character standing, running and attacking.

Things attached to a part travel with it: a hat or antenna belongs to the
head, a backpack or shell to the torso. Keep attachments on the head and
torso; the arm and leg parts should stay simple shapes.
