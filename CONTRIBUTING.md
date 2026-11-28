# Contributing to Fight Friends

Thanks for helping. This page says how the project is laid out and what a
change needs before it can go in.

## Add a character

This is the easiest way to contribute.

1. Make the character: in the game (press C), with the Character Maker
   skill, or by copying `characters/template.json`.
2. Save it as `characters/community/<name>/character.json`.
3. Run `npm run check-character -- characters/community/<name>/character.json`.
   It must say `FAIR`.
4. Optional: run `npm run league` and see how it does against the others.
5. Open a pull request.

## Change the game

```
npm install
npm run dev        play while you work
npm test           must pass
npm run typecheck  must pass
```

Where things are:

| Folder | What is in it |
|---|---|
| `src/sim/` | The fight itself. Whole numbers only, no randomness, no browser code. |
| `src/balance/` | Move costs, the fairness check, the combo finder, the bots. |
| `src/net/` | Online play. |
| `src/game/` | Drawing, sound, input, menus. |
| `characters/` | Character files. |
| `tests/` | Tests. |

## The two rules that matter most

**1. The fight must stay exact.** Online play and replays only work if the
same buttons always give the same fight on every computer. Inside
`src/sim/`, never use fractions, `Math.random`, the clock, or anything from
the browser. Use the helpers in `src/sim/fixed.ts`. The test "the same
inputs always give the same fight" will catch most mistakes.

**2. Fairness rules apply to everyone.** If you change how a stat works or
what a move costs, every character changes with it. After such a change:

- run `npm run stat-probe` and check no stat wins far more than the others,
- run `npm run move-probe` and check no kind of move wins far more,
- run `npm run league` and check no character is far above 60% or below 40%,
- run `npm run check-character` on all characters, because one that was fair
  may not be any more.

Say in your pull request what the numbers were before and after.

## Style

- Write comments and messages in plain words. Many players are not
  programmers, and they read the error messages.
- Code comments explain why, not what.
