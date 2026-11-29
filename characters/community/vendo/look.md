# Vendo: the look

In the game, Vendo is drawn from the picture in parts.png in this folder, which was made with an image generator from the idea below. The game moves its six body parts like a paper puppet.

A grumpy old vending machine robot by Dana. He has been kicked, shaken and
tipped for thirty years, and now he throws the cans back.

Follows `docs/STYLE.md`: 64x64 frames, faces right, dark 1 pixel outline,
light from the top left. Vendo is the biggest body the game allows (about
30x50 pixels), so he fills the frame more than most fighters.

## Silhouette

A tall, boxy fridge shape that leans forward a little, like an old man with
a bad back. Two short stubby legs under it, two thick arms on loose hinges
at the sides, and a crooked antenna on the top left corner. From far away:
a walking rectangle with a frown.

## Junk

- The front door does not close fully. It hangs a few pixels open on the
  right side and is held with a strip of grey tape.
- One leg is a real machine foot, the other is a stack of two bricks tied
  on with cable.
- A dented corner at the top right, where somebody once tipped him over.
- An "OUT OF ORDER" paper sign taped across the chest, half torn off.
- Old stickers and one scratched-off price tag on the side panel.
- The left arm is a proper robot arm. The right arm is a bent pipe with an
  oven glove for a hand.

## Funk

- The lit display window is his face: two angry slanted eyebrows made of
  flickering light tubes, and a row of buttons that reads as gritted teeth.
- The can slot at the bottom is a huge mouth that flaps open when he throws.
- Loud green body against hot red trim, with a buzzing glow from inside.
- He squashes down like a full fridge before every attack and wobbles for a
  long time after, so his slowness is easy to read.

## Details

- Rivets along both edges of the body, a few missing.
- Rows of tiny cans visible behind the glass, in mixed colours.
- A coin slot with a coin stuck in it, and a coin-return flap that rattles.
- Rust stains running down from the bolts, a dark puddle-coloured drip
  under the can slot.
- A frayed power cable dragging behind him like a tail, plug still on it.
- Highlights on the top and left edges, deep shadow under the open door.

## Colours

- **Body:** soda green `#2fb344`
- **Trim:** hot red `#ff3d3d` (door frame, buttons, eyebrows, stripe)
- **Glass glow:** pale yellow, for the lit window and the eyes
- **Metal:** dull grey-blue, for arms, legs, rivets and tape
- **Rust:** dark orange-brown, used only in small spots so he does not blend
  into the rusty stage

## Moves

- **neutral (Coin Flap):** the coin-return flap snaps out at belly height
  and smacks whatever is right in front of him. Small, short, his only
  quick-ish move.
- **side (Tip Over):** he leans back for a long time, then lets his whole
  body fall forward like a machine being tipped, door first. A big box in
  front of him from knee to head height. Very slow to start and very slow
  to stand back up. This is the knockout move.
- **up (Fizz Geyser):** he shakes, the top lid pops, and a fat column of
  soda foam and one can shoots straight up above his head. Launches
  straight up.
- **air (Fridge Drop):** he tucks his legs in and falls belly first, the
  whole lower front of the body is the hit. Wide and low, slightly in
  front of him.
- **special (Soda Can):** he punches his own side, the can slot flaps open
  and one big dented can flies out in a flat straight line at chest height.
  It is a large can (14 pixels) and it travels slowly, about 265 pixels,
  then fizzles out. The wind-up is long: he has to shake first.

## Animation notes

Use the frame counts in `docs/STYLE.md`. Spend the extra frames of the side
attack and the special on the wind-up, because that is where the time goes
in the file (20 ticks before either one can hit).
- **Down (Coin Spill):** hot coins pour out across the floor.
- **Dash (Cart Ram):** rams forward like a runaway shopping cart.
- **Air up (Can Pop):** a can pops straight up out of the top.
- **Air down (Machine Drop):** the whole machine drops on whoever is below.
- **Super (FREE SODA FOREVER):** the same blast super as every projectile fighter.
