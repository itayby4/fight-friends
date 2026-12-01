// The words that turn a photo of a person into a fighter.
//
// The model calls that make a fighter:
//   1. A model that can see looks at the photo and writes a draft: what the
//      person looks like, and stats and moves that fit them. `fit.ts` then
//      makes the draft fair.
//   2. An image model draws the parts sheet (parts.png) of that person, with
//      the photo as its reference.
//   3. An image model puts the parts together into one standing fighter.
//   4. A video model films that fighter in each action (see CLIPS in job.ts).
//
// This file has no network code. It only writes the prompts and reads the
// answer, so the game, a server and the Character Maker skill can share it.

import { EXTRA_BUDGET, MOVE_BUDGET, MOVE_CAP } from '../balance/cost';
import { ATTACK_STYLES, BUDGET, LOOK_OPTIONS, STAT_MAX, STAT_NAMES } from '../sim/character';
import type { ClipKey } from './job';

/** The six lines of the parts sheet prompt that change with the character. */
export interface SheetWords {
  /** One long sentence: who they are and what they wear, from head to shoes. */
  person: string;
  head: string;
  torso: string;
  upperArm: string;
  forearm: string;
  thigh: string;
  shin: string;
  /** The flat colour behind the parts. Green when the person wears pink or purple. */
  background: 'magenta' | 'green';
}

/** What the model wrote about the photo. Nothing in it is trusted. */
export interface PhotoDesign {
  /** The draft character file. Give it to `fitCharacter`. */
  character: Record<string, unknown>;
  sheet: SheetWords;
  /** Words for the player. */
  story: {
    idea: string;
    strongAt: string;
    weakAt: string;
    /** A funny name for each attack, for example { side: "Rubber Chicken" }. */
    moveNames: Record<string, string>;
  };
  /** How the body moves in each attack, for the video model: { side: "swings the right arm forward in a wide arc" }. */
  acts: Record<string, string>;
}

/** Thrown when the photo cannot be used. The message is for the player. */
export class PhotoError extends Error {}

const tenth = (n: number): string => String(n / 10);

/** The instructions for the model that looks at the photo. Send the photo with it. */
export function designInstructions(playerName: string): string {
  const look = (Object.keys(LOOK_OPTIONS) as (keyof typeof LOOK_OPTIONS)[])
    .map((part) => `  ${part}: ${LOOK_OPTIONS[part].join(', ')}`)
    .join('\n');
  const stats = STAT_NAMES.map((name) => `${name} (0 to ${STAT_MAX[name]})`).join(', ');
  return `You design a fighter for Fight Friends, a funny platform fighting game with junky, funky pixel art. The player sent a photo of a person. Make a fighter of that person.

Look at the photo and use only what you can see: hair, beard, glasses, clothes, shoes, things in the hands, the pose, the mood, and objects or animals next to the person. Do not guess who the person is. Do not say anything about age, origin, religion, health or body weight. Be kind: the fighter is a funny hero, never a joke at the cost of the person.

If the photo does not show one clear person, answer only: {"problem": "<one short sentence for the player>"}

Else answer with one JSON object and nothing else, in this shape:

{
  "character": {
    "name": "${playerName}",
    "shout": "",
    "colors": { "body": "#rrggbb", "trim": "#rrggbb" },
    "look": { "skin": "", "hair": "", "hairColor": "", "face": "", "headwear": "", "outfit": "" },
    "stats": { "speed": 0, "power": 0, "weight": 0, "jump": 0, "reach": 0, "size": 0 },
    "super": { "name": "" },
    "moves": {
      "neutral": { "style": "", "damage": 0, "knockback": 0, "growth": 0, "angle": [0, 0], "hitbox": { "x": 0, "y": 0, "w": 0, "h": 0 }, "startup": 0, "active": 0, "recovery": 0 },
      "side": {}, "up": {}, "air": {}, "down": {}, "dash": {}, "airUp": {}, "airDown": {}
    },
    "special": { "template": "", "damage": 0, "knockback": 0, "growth": 0, "angle": [0, 0], "startup": 0, "recovery": 0, "speed": 0 }
  },
  "sheet": {
    "person": "", "head": "", "torso": "", "upperArm": "", "forearm": "", "thigh": "", "shin": "",
    "background": "magenta"
  },
  "story": {
    "idea": "", "strongAt": "", "weakAt": "",
    "moveNames": { "neutral": "", "side": "", "up": "", "air": "", "down": "", "dash": "", "airUp": "", "airDown": "", "special": "" }
  },
  "acts": { "neutral": "", "side": "", "up": "", "air": "", "down": "", "dash": "", "airUp": "", "airDown": "", "special": "", "super": "" }
}

RULES FOR "character"

colors: "body" is the main colour of the clothes in the photo. "trim" is a loud colour that looks good next to it. Not dark purple and not rusty brown (the stages use them).

look: the nearest part from each list.
${look}

stats: spend exactly ${BUDGET} points over ${stats}. Fit them to the person: a big strong person gets weight and power, a slim one speed and jump, long arms give reach. "size" is points for a SMALL body. Give the fighter one clear weakness (a stat of 8 to 12).

moves: eight attacks. Each has a style (one of: ${ATTACK_STYLES.join(', ')}) and numbers.
- damage 1 to 30, knockback 0 to 80, growth 0 to 150.
- angle [forward, up], each -100 to 100: the direction the victim flies.
- hitbox in pixels: x is forward from the body centre (-40 to 36), y is up from the feet (-10 to 80), w and h are 4 to 80. The body is about 22 wide and 44 tall.
- startup 1 to 40, active 1 to 20, recovery 1 to 60, in ticks (60 ticks are 1 second).
- A strong attack must be slow, and a fast attack must be weak. Ordinary values: a quick poke has damage 4, knockback 16, growth 10, startup 3, active 3, recovery 8. A slow finisher has damage 11, knockback 30, growth 58, startup 9, active 3, recovery 18.
- neutral: a quick poke. side: the finisher. up: hits above the head (hitbox y about 46). air: used in the air. down: a low sweep (hitbox y about 4, h about 10). dash: used while running. airUp and airDown: in the air, above and below.
- The four main attacks and the special may cost ${tenth(MOVE_BUDGET)} points together, one attack at most ${tenth(MOVE_CAP)}, and the four extra attacks ${tenth(EXTRA_BUDGET)} together. The game makes attacks weaker when they go over, so stay near the ordinary values.

special: "template" is "dash" (a charge forward), "leap" (shoots up, good for coming back to the stage) or "projectile" (throws something). Take the one that fits the person. A dash or a leap also has "hitbox", "active" (8 to 14) and "speed" 35 to 55. A projectile has no hitbox and no active, and has "speed" 30 to 50, "size" 8 to 14 and "life" 40 to 70. If the photo shows a pet or an object, the projectile can be that.

super: a funny name in capital letters, at most 20 letters.

shout: the word the fighter shouts in the arena, like "OI!" or "COFFEE TIME!". One to three short words in capital letters, at most 12 characters, with only A to Z, 0 to 9, spaces and ! ? . ' -. Make it come from the photo, and keep it kind.

RULES FOR "story"

Make every attack a joke that comes from the photo: the things the person holds or wears, the place, the pet. "moveNames" has a name of 1 to 3 words for each attack. "idea" is one sentence about the fighter. "strongAt" and "weakAt" are a few words each. Write for the player, in simple English.

RULES FOR "sheet"

These words go to an image model that draws the fighter as pixel art, taken apart into six body parts. Describe only the look, and keep each line short.
- "person": one long sentence: skin, hair, face, what is on the head, top, arms and hands, trousers, shoes, and two or three junk details that fit the person (patches, tape, bottle caps, a safety pin).
- "head": hair, face and headwear.
- "torso": the top.
- "upperArm": a sleeve or a bare arm.
- "forearm": the lower arm with a fist, glove or the thing in the hand.
- "thigh": the trouser leg, with a knee patch or pad.
- "shin": the lower leg with the shoe.
- "background": "magenta". Use "green" only when the person wears pink, magenta or purple.

RULES FOR "acts"

These words go to a video model that films the fighter in each attack. For each attack and for the super, write one short phrase that starts with a verb and says only how the body moves, for example "swings the front arm forward in a wide arc at head height" or "kicks forward with the front leg". It must fit the style and the name of the attack.
- The fighter has only what the "forearm" line puts in its hand. No new objects, nothing that flies away, no fire, no light, no sparks.
- "up" hits above the head. "down" hits low, near the floor. "air", "airUp" and "airDown" happen during a jump: forward, upward and downward.
- "special" fits its template: a charge forward for "dash", a rise straight up for "leap", a throwing motion with one arm for "projectile".
- "super" is the biggest move, with the whole body.`;
}

function words(value: unknown, fallback: string, maxLength = 400): string {
  if (typeof value !== 'string') return fallback;
  const text = value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
  return text.length > 0 ? text : fallback;
}

/** Read the answer of the design model. It may have text around the JSON. */
export function parseDesign(answer: string): PhotoDesign {
  const start = answer.indexOf('{');
  const end = answer.lastIndexOf('}');
  let data: unknown = null;
  if (start >= 0 && end > start) {
    try {
      data = JSON.parse(answer.slice(start, end + 1));
    } catch {
      data = null;
    }
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new PhotoError('The fighter could not be made from this photo. Try again, or try another photo.');
  }
  const o = data as Record<string, unknown>;
  if (typeof o.problem === 'string') throw new PhotoError(words(o.problem, 'This photo cannot be used.', 200));

  const obj = (v: unknown): Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const sheet = obj(o.sheet);
  const story = obj(o.story);
  const moveNames: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj(story.moveNames))) {
    const name = words(value, '', 40);
    if (name) moveNames[key] = name;
  }
  const acts: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj(o.acts))) {
    // One phrase with no end mark: it goes into the middle of a sentence.
    const act = words(value, '', 160).replace(/[.!?\s]+$/, '');
    if (act) acts[key] = act;
  }
  return {
    character: obj(o.character),
    sheet: {
      person: words(sheet.person, 'a person in everyday clothes, with a few patches and some tape', 700),
      head: words(sheet.head, 'hair and face as in the photo'),
      torso: words(sheet.torso, 'the top as in the photo'),
      upperArm: words(sheet.upperArm, 'a sleeve'),
      forearm: words(sheet.forearm, 'a bare forearm with a fist'),
      thigh: words(sheet.thigh, 'a trouser leg with a knee patch'),
      shin: words(sheet.shin, 'a lower leg with a shoe'),
      background: sheet.background === 'green' ? 'green' : 'magenta',
    },
    story: {
      idea: words(story.idea, ''),
      strongAt: words(story.strongAt, ''),
      weakAt: words(story.weakAt, ''),
      moveNames,
    },
    acts,
  };
}

/**
 * The prompt for the parts sheet. Send the photo with it as the reference
 * image, and ask for a square picture. It is the prompt of
 * `.claude/skills/character-maker/assets/parts-sheet-prompt.md`, with a
 * paragraph that ties the drawing to the photo.
 */
export function partsSheetPrompt(name: string, sheet: SheetWords): string {
  const flat =
    sheet.background === 'green'
      ? 'one flat solid bright green colour, #00ff00, with nothing else on it. Do not use green anywhere on the character itself'
      : 'one flat solid bright magenta colour, #ff00ff, with nothing else on it. Do not use magenta, pink or purple anywhere on the character itself';
  return `A pixel art sprite parts sheet for a 2D cut-out puppet animation in a retro fighting game, in a "junky, funky, detailed pixel art" style.

The character is ${name}, ${sheet.person}.

The attached photo shows this person. Keep the person easy to recognise: the same hair shape and colour, the same beard or glasses when there are any, the same skin tone, and the same clothes and colours. Draw the person as a pixel art game character, not as a photo.

Show the character taken apart into exactly six separate body parts, laid out in a tidy grid of two rows and three columns, with wide empty space between the parts. The parts must not touch or overlap each other. Each part is drawn once, in side view facing right, upright:
1. Head with neck (${sheet.head}).
2. Torso only: the chest and hips in ${sheet.torso}, with no head, no arms and no legs.
3. Upper arm only: ${sheet.upperArm} from shoulder to elbow, pointing straight down.
4. Forearm: ${sheet.forearm}, pointing straight down.
5. Thigh only: ${sheet.thigh} from hip to knee, pointing straight down.
6. Shin: ${sheet.shin}, pointing straight down.

Style rules: true low-resolution pixel art on a small grid, scaled up with sharp square pixels. A dark 1-pixel outline around every part. Loud saturated colours, small limited palette, small details inside the outline. No anti-aliasing, no blur, no gradients.

Background: ${flat}. No text, no letters, no labels, no numbers, no arrows, no border, no shadows.`;
}

/** The two flat colours a fighter can be filmed on, as the prompts name them. */
const FLAT = {
  green: 'bright green, #00ff00',
  magenta: 'bright magenta, #ff00ff',
} as const;
export type FlatColour = keyof typeof FLAT;

/**
 * The prompt for the picture of the whole fighter, standing. Send the parts
 * sheet with it as the reference image, and ask for a square picture.
 * `background` must be a colour that the fighter does not wear.
 */
export function standPrompt(name: string, sheet: SheetWords, background: FlatColour): string {
  return `One pixel art game character for a retro 2D fighting game, in a "junky, funky, detailed pixel art" style: ${name}, ${sheet.person}.

The attached picture shows this character taken apart into six body parts: head, torso, upper arm, forearm, thigh and shin. Put the parts together into ONE whole character with one head, one torso, two arms and two legs. Keep the same pixel art style, the same colours and the same details as the parts.

Pose: a ready fighting stance in side view, facing right. Both feet are flat on the ground and a little apart, the knees are a little bent, and both fists are up in front of the chest. The whole body is in the picture, from the top of the head to the soles of the shoes, in the middle, with wide empty space on all four sides.

Style rules: true low-resolution pixel art on a small grid, scaled up with sharp square pixels. A dark 1-pixel outline around the character. Loud saturated colours, small limited palette. No anti-aliasing, no blur, no gradients.

Background: one flat solid ${FLAT[background]}, with nothing else on it. Do not use ${background === 'green' ? 'green' : 'magenta, pink or purple'} anywhere on the character. No ground, no floor line, no shadow, no text, no border, no effects.`;
}

/** How each attack style moves, for a fighter whose design has no words for an attack. */
const STYLE_ACT: Record<string, string> = {
  punch: 'throws a fast straight punch with the front fist',
  uppercut: 'throws a rising uppercut with the front fist, from the hip to above the head',
  kick: 'kicks hard with the front leg',
  swing: 'swings the front arm in a wide arc, from behind the shoulder',
  headbutt: 'snaps the upper body forward into a headbutt',
  spin: 'spins one full turn on the spot with one arm out, and faces right again',
  slam: 'lifts both fists over the head and slams them down in front of the body',
};
const SPECIAL_ACT: Record<string, string> = {
  dash: 'lowers the shoulder and lunges one step forward in a charge',
  leap: 'crouches and shoots straight up with one fist above the head, then lands on the same spot',
  projectile: 'pulls one arm back and makes a fast throwing motion forward, as if it throws a small ball',
};

/** What the video model needs to know about one fighter. */
export interface ClipWords {
  /** From the design (see `PhotoDesign.acts`). */
  acts: Record<string, string>;
  /** The style of each attack, from the character file: { side: "swing" }. */
  styles: Record<string, string>;
  /** The template of the special: "dash", "leap" or "projectile". */
  special: string;
  background: FlatColour;
}

/** One sentence or two: what the fighter does in this clip. */
function clipAction(key: ClipKey, w: ClipWords): string {
  const act = (slot: string): string => w.acts[slot] ?? STYLE_ACT[w.styles[slot] ?? ''] ?? STYLE_ACT.punch;
  const back = 'Then it goes back to the starting pose and stands still.';
  switch (key) {
    case 'idle':
      return 'The character stands in its ready stance and breathes: the body goes up and down a little and the arms sway a little. The feet do not move. A calm, even motion for the whole clip.';
    case 'run':
      return 'The character runs on the spot, to the right, like on a treadmill: the legs go round fast and the arms pump. It stays in the middle of the picture and does not travel. An even run for the whole clip.';
    case 'jump':
      // A high jump leaves the picture: the fighter has room for about half its own height.
      return 'The character crouches a little and makes one small hop straight up: the feet leave the ground by about a quarter of its own height, not more. The fists stay in front of the chest and the arms do not go up. It lands on the same spot and stands still.';
    case 'hurt':
      return 'The character is hit hard in the face by something that is not in the picture: the head snaps back, the body bends backward and it staggers one small step back. Then it recovers and stands still.';
    case 'shield':
      return 'The character lifts both arms in front of its face and chest, crouches a little into a tight guard, and holds the guard without moving until the end of the clip.';
    case 'grab':
      return `The character reaches forward fast with both hands open and closes them, as if it grabs somebody by the collar. ${back}`;
    case 'ledge':
      // With the words "hangs from" the video model draws a bar across the picture, and the fighter climbs to it.
      return 'The character stays on its spot and stretches both arms straight up over its head, with the hands closed as if they hold on to something that is not in the picture. Then the body goes loose and long, and the legs sway a little, like somebody who hangs by the hands. It keeps that pose until the end of the clip. Nothing is drawn above the hands: no bar, no rope, no ledge. The character does not move up.';
    case 'neutral':
      return `A quick attack: the character ${act('neutral')}. ${back}`;
    case 'side':
      return `A big finishing attack to the right: after a long wind-up the character ${act('side')}. ${back}`;
    case 'up':
      return `An attack upward, above the head: the character ${act('up')}. ${back}`;
    case 'down':
      return `A low attack near the floor: the character crouches and ${act('down')}. ${back}`;
    case 'dash':
      return `A running attack: the character lunges one step to the right and ${act('dash')}. ${back}`;
    case 'air':
      return `The character jumps straight up, and in the air it ${act('air')}. Then it lands on the same spot and stands still.`;
    case 'airUp':
      return `The character jumps straight up, and at the top of the jump it ${act('airUp')}, upward above its head. Then it lands on the same spot and stands still.`;
    case 'airDown':
      return `The character jumps straight up, and in the air it ${act('airDown')}, downward below its feet. Then it lands on the same spot and stands still.`;
    case 'special':
      return `The special attack: the character ${w.acts.special ?? SPECIAL_ACT[w.special] ?? SPECIAL_ACT.dash}. ${back}`;
    case 'super':
      return `The strongest attack, with the whole body: after a long wind-up the character ${w.acts.super ?? STYLE_ACT.slam}. ${back}`;
  }
}

/**
 * The prompt for the video of one action. Send the start picture with it as
 * the first frame, and ask for a square clip of 4 seconds with a fixed
 * camera and no sound. The prompt names nothing that the picture does not
 * show: the video model draws what the words promise.
 */
export function clipPrompt(key: ClipKey, w: ClipWords): string {
  const colour = w.background;
  return `The pixel art game character from the picture, on the same flat ${colour} background. ${clipAction(key, w)}

Rules: one action only. Fixed camera: no zoom, no pan, no cut. The whole character stays small and fully inside the picture for the whole clip. It keeps the same look, the same size and the same pixel art style, and it faces right. The flat ${colour} background never changes: no ground, no shadow, no other things. No effects: no sparks, no smoke, no dust, no glow, no motion lines, no text.`;
}
