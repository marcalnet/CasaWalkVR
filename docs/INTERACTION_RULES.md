# CasaWalk VR: interaction rules

**Status: approved 27 Nov 2026; built step by step per §17.**

This is meant to become the single source of truth for how hands and controllers act in CasaWalk, at the scale model and inside the home. When the code and this file disagree, one of them is wrong, and the disagreement is a bug to fix.

## Contents

- **Part 1, the rules in plain words:** sections 1–9.
- **Part 2, the technical detail:** sections 10–16. Tables for the Builder and the Tester.

---

# Part 1. The rules in plain words

## 1. What "rock solid" can honestly mean

The goal as stated: every control works when you need it, and every undesired interaction is impossible, with no glitches, even rare ones.

Taken literally, "glitches cannot exist" can't be promised. The headset itself sometimes reports things that aren't true, for example:
- a hand frozen where it was a second ago;
- a controller "held" while it lies on a table;
- a button still "pressed" after tracking was lost.

No app can see through every one of those. What the app can promise is three things.

1. **Impossible by construction.**
   - Every action (a press, a grab, a jump, a stroke) passes through one gate, which checks three questions: what state is this hand in, which area is it in, and who owns what it is pointing at.
   - An action the rules don't allow cannot happen, because there is no other way in.
   - Today these checks are spread over many files (section 11). That spread is where rare glitches come from: two places each answer "may this hand do this?" slightly differently.
2. **Detected at once.**
   - In development, a list of things that must always be true is checked every frame (section 6).
   - Any breach is logged with what led to it.
3. **Recovered within half a second.**
   - A state that outlives its purpose is put back to rest by a watchdog (section 7).
   - The person sees at most a brief hiccup, never a stuck tool or a hand floating in their face.

So: **undesired actions are impossible by design; anything unexpected is caught and undone within a fraction of a second; and every such event is recorded, so a rare glitch seen once becomes a test that runs every time.**

**Where strictness would hurt.** Rules that are too strict make an app feel dead: a real touch ignored, a grab that needs two tries, a tool that hesitates. So the rule is **strict states, forgiving input** (section 8):
- the decisions are exact;
- the measurements feeding them have generous margins, hysteresis (a zone is harder to leave than to enter) and small time tolerances.

Section 8 also names the strict rules that would feel unresponsive, and what this proposal does instead.

## 2. The areas

The space round you is divided into areas. Each area has an owner and a short list of what may happen in it. Today's left / centre / right for the tools is the start; the full set follows.

### 2.1 Round the body (left, centre, right)

Written for a right main hand; with Main hand: Left, everything mirrors.

| Area | Owner | Allowed | Forbidden |
|---|---|---|---|
| **Left** (the tool hand's side) | The tools | The tools rest over the left hand when that leaves them all outside the centre, else they wait at the centre's left edge. The main hand may come near, select (the tool spins), take and put back | Nothing covers the tools. The main hand's keys never come here |
| **Centre** | The scale model (at the plinth) or the view ahead (inside) | Aiming at the model or a room, grabbing the model, pointing, the teleport arc, the door and level keys, Walk in →, the scale plate | Nothing rests in it: no tool, tag or key (I5). Keys and cards never cover the model |
| **Right** (the main hand's side) | The main hand's keys (← Back, Settings) and the Settings card | Touching or pointing at those keys and the card. The keys rest over the main hand when that leaves them outside the centre, else they wait at its right edge; they are gone while a tool is held or the card is open | The tools never rest here (but under the reach lock: I5) |

**One rule for both places** (presence.md §10, the user's "one rule for the scale model and inside", 29 Nov; P9):

| | Both places |
|---|---|
| The centre | 50° each side of ahead (`?centre=` to try 30–55°). Ahead: to the plinth's middle at the scale model, the body's direction inside (it follows the head only after 2 s past 25°, never more than 90° behind, and holds while a hand is at the tools or the keys: build 345's D7) |
| Obstacles | A place's things that must stay clear move the edge on their side to 3° beyond themselves, 55° at most. At the scale model: Walk in →, the levels stack and its title, the scale plate. Inside: none. The model and its plinth are not obstacles |
| A hand's area | By the angle from your eyes to the hand (its wrist or grip); entering the centre at its edge, leaving 5° outside it. A wrist almost under the eyes (within 12 cm, seen from above) keeps the area it had |
| A group's place | Over its hand (15 cm above it) if its inner edge as drawn is then outside the centre (it starts riding 5° outside, stops at the edge); else waiting with its inner edge on the centre's edge, 0.5 m from the eyes along the floor, at its place over the hand's height held to 10–35° below the eyes (so every bearing is the same at every height: ← Back 54°, the camera 66°, the marker 79°) |
| Height | Doesn't matter for the area |

(Replaced by this: build 215's C7 areas by the body inside, build 326's 25% wider tools' side (`WIDER`), B9's rule 1 and its amendment, the ruling before A2 (the keys lifted over the levels stack), the keys' make-room rule and the tools' shift clear of the keys.)

### 2.2 Above and below

| Band (from eye level) | Owner | Allowed | Forbidden |
|---|---|---|---|
| **Above +10°** | No one | Looking | Nothing to press or read is ever placed here (it strains the neck and the arm) |
| **+10° to −60°** | Everything else | All interface: cards, keys, tips, tools | — |
| **Below −60°** | No one | Your own hands, the floor | Nothing to press or read |

### 2.3 Near and far (distance from the eyes)

| Shell | Owner | Allowed | Forbidden |
|---|---|---|---|
| **The face: nearer than 0.30 m** | No one | A held tool brought to you on purpose, mainly the camera raised to the eye | A hand model drawn from a hand that isn't really tracked. A resting tool, key or card (they are pushed out to 0.30 m) |
| **Touch: 0.30–0.70 m** | Touch (and, with controllers, the laser too) | Everything meant to be pressed or read up close: keys, cards and tools, by a fingertip or a controller's tip. Beyond 0.62 m (past a fingertip's comfortable reach), a thing placed here must also work by laser | Things meant only for the laser (they'd be in the way of the hand) |
| **Laser: 0.70–3 m** | Pointing | The laser (or a bare hand's aim ray) at doors, levels and rooms on the model; cards meant only to be read | Keys meant only for touch |
| **Beyond 3 m** | The home | Teleport targets, walls, portals | Interface |

**Every placed thing, checked against the shells** (distances from the eyes, at 1.6 m eye height):

| Thing | Distance | Shell |
|---|---|---|
| The tools resting over the left hand, or waiting at the centre's edge | Over the hand: where the hand is (pushed out to at least 0.30 m). Waiting: 0.51–0.61 m (0.5 m along the floor) | Touch |
| The main hand's keys (← Back, Settings) | Over the main hand, where it is; waiting, 0.51–0.61 m (0.5 m along the floor) | Touch |
| The Settings card, bare hands | 0.55 m | Touch |
| The Settings card, controllers | 0.65 m | Touch, past fingertip reach: it works by laser and by a controller's tip (as it does) |
| The door and level keys on the plinth | About 0.64–0.75 m (Walk in → 0.64 m, 51° below the eyes, in the middle; the levels on the main hand's side since build 326's B9, outside the corridor to the house; build 247's C7–C7c; leaning in, they rise just enough that no key goes into the plinth). The level keys never in the line from a hand to the house; Walk in → may be, as its dot shows | Touch, past fingertip reach: they also take the laser |
| A waiting tip inside, and the tip in the pause | 1.4 m | Laser (read only) |
| The photo print over the camera | About 0.45 m | Touch (read only) |
| The room's name on arrival | 1.5 m | Laser (read only) |
| The rooms and doors of the scale model, pointed at | 0.75–2 m | Laser |

The handbook's caution about 0.5–0.8 m (too far to touch comfortably, near for pointing) is kept as the rule in the Touch row: anything placed past 0.62 m also works by laser.

### 2.4 At the scale model

| Area | Owner | Allowed | Forbidden |
|---|---|---|---|
| **The model** (the house on the plinth) | The model | Grab and turn, point at a room, walk in, draw, measure | A key or card covering it |
| **The plinth's front edge** | The doors and level keys | Pressing those keys (a deliberate push: a hand resting on the table never presses). No resting tool or key is ever in front of one, as seen: they are obstacles in the centre, and nothing rests in the centre (§2.1; nothing makes room) | A hand at rest pressing anything |
| **The Settings place** (60° to the main-hand side) | The Settings card | Using the card | The card moving with your head or body |
| **Everything else in the gallery** | No one | Looking | The teleport (there is nowhere to go at the scale model) |

### 2.5 Inside (walk mode)

| Area | Owner | Allowed | Forbidden |
|---|---|---|---|
| **The floor ahead** | The teleport | Aiming and jumping | A jump onto a place you can't stand |
| **A wall or door within a fingertip** | The portal | A circle opens where you touch it. It never owns the hand: the other hand, or the same hand's pinch, can still aim and jump | Blocking a teleport. Becoming a key |
| **A doorway** (standing in one) | No one special | Everything as usual | The stick walk passing through a wall beside the doorway |

### 2.6 Phases: the times when the rules change

| Phase | What may happen | What may not |
|---|---|---|
| **The pause** (Enter VR, Walk in, ← Back: the dark moment with a tip) | Watching the tip; practising the teleport and the turn; skipping the tip with Skip, a blue bar key shown from 2 s, by touch or laser and trigger, never a bare pinch (build 326's D2: the only way to skip). Your fresh hands and controllers are seen over the dark (D3); a held tool is hidden there, still held, back in the hand as the move ends (D11) | Anything acting on the place behind the dark: the keys, the resting tools and every laser but one on Skip are hidden and inert. At the scale model the doors and levels stay drawn under the veil, hidden by it and inert (no laser, touch or press reaches them), and catch up with the head there: the first frame the veil lets anything through shows them in their place, never gliding into it |
| **A move between places** (fades, the Walk in zoom) | Nothing | Every input. A press during the move is ignored, and must be let go and pressed again afterwards |
| **The Settings card open** | Using the card. Its Close key under it closes it (touch, laser and trigger, or a bare pinch aimed at it: build 326's D4); so does a pinch or trigger outside it, or a controller's grip (a bare hand's fist does nothing: §12.2) | Teleport, grab, draw, measure (the open card owns both hands) |
| **The main-hand switch** (4 s) | Watching it; the sticks; a tool already in the hand (changed by the Lead, 29 Nov) | A second switch. Pressing the card, Close or their shortcuts while it travels. Anything on the place: the model's grab, a room aim, a walk in (the place is under the card, as with the card open and still) |
| **Meta's menu** (the Meta button, or the session covered) | Nothing | Every input. Every timer is paused. On return, anything held must be let go first. Our hands, controllers, lasers, keys and tools are hidden while covered, so nothing frozen stays in view (decided 27 Nov); the report capture is the way to capture them |
| **Leaving VR** | Nothing | Every input |

## 3. One state per hand

At every moment each hand (or controller) is in exactly **one** state. It can only move to the next state along an allowed path. Anything else is refused, and in development it is logged.

| State | In plain words |
|---|---|
| **Absent** | The headset doesn't see this hand (or the controller is asleep, lost, or put down) |
| **Arriving** | It has just appeared. It is drawn, but does nothing until it has proved it is real (it has moved) |
| **Free** | Tracked, holding nothing, doing nothing |
| **Selecting** | Near a resting tool: that tool spins. A grip now would take it |
| **Holding** | Holding a tool, in one of two modes: **dock** (by the other tools: the trigger does nothing) or **use** (away from them: the tool is on) |
| **Using** | Holding a tool in use mode with the trigger or pinch down: a stroke, a measurement, the shutter |
| **Touching** | A fingertip or tip on a key: hovering, in contact, pressed, or holding (← Back's 1 s hold) |
| **Pointing** | The laser on a key, card, door or room |
| **Aiming** | The teleport arc is out (pinch held, or trigger held on the floor) |
| **Grabbing** | Holding the scale model to turn it |
| **Blocked** | A press that began somewhere it wasn't allowed (or from before a pause), waiting to be let go. Nothing until then |

**The main rule: a hand does one thing at a time.**
- A hand holding a tool can't aim, point, grab the model or press the plinth's keys.
- A hand aiming can't grab.
- A hand touching a key can't start a stroke.
- To do something else, the hand first comes back to Free.

The **portal** is not a state. A fingertip near a wall opens it whatever the hand is doing, and it never owns or blocks the hand.

**Mixed input** (one controller and one bare hand, which the Quest allows) is simply two hands, each with its own state and its own kind of input. **Apple Vision Pro's look-and-pinch** is its own small state machine (section 12.4).

## 4. Ownership: one owner each, one thing per hand

**Each thing has exactly one owner at a time.** The things are the three tools, the Settings card, the main hand's keys, the door and level keys, the model, and a waiting tip.

**A tool is in exactly one place:**
- resting in its slot;
- in a hand;
- gliding home (the magnet);
- waiting where a lost hand left it (for 1 s, then faded, still that hand's).

**A hand holds at most one thing.**

When two things could claim the same hand, the first in this order wins:

1. the tool the hand is holding;
2. the open Settings card;
3. the main hand's keys (only for the other hand);
4. a key the fingertip is on, or a door or level key the hand points at;
5. a resting tool within reach (a grip or a closed hand only: a pinch there is an aim, held 0.25 s, the fist guard below);
6. the scale model;
7. otherwise the hand is free to aim or jump.

This is today's order. The rulebook makes it the only order, used by everything (section 11).

**Selecting comes before pointing** (the Designer, 28 Nov). While a controller's tip selects a resting tool, its laser stands aside: no beam, no hover, and its trigger presses no key, card, room or teleport, so a grip there takes the tool wherever the laser happens to rest, and grip and trigger squeezed together never press Walk in → behind the tools. A trigger already held on a key when the selection begins keeps that key until it is let go. When the selection ends, the laser comes back (resting on a key anew before it can press it).

**Nothing on the ladder claims a gesture it then ignores** (the Designer, 28 Nov). The tools (rung 5) claim grips and closed hands, never a pinch: a pinch beside a waiting tool is an aim. A bare hand closing on a tool passes through a pinch, so there the pinch aims only once held 0.25 s in all (the fist guard), and is dropped, with no arc, if the hand starts closing first (three fingertips under 4.5 cm, a single frame).

**One gesture is never both an aim and a take or grab** (the Designer, 28 Nov; edge 6), everywhere. A pinch that got through to aim and then closes into a fist (the fist itself, held 0.15 s: a moment's curl never drops an ordinary teleport) drops the aim with no jump, and that hand takes no tool and grabs nothing until it is seen open. So at the scale model, a grab after a cancelled room aim needs the hand opened first. Meta's menu, a loss or a move ends the fist guard's hold: a pinch from before never aims after it.

**What changed after build 215:**
- **Touching a key always wins over the tools near it.** A key hidden behind a resting tool was build 215's orb bug. The fix is a rule: a key that a fingertip touches from the front belongs to that fingertip, whatever is near.
- **The laser and touch are the same press.** A key that works by touch works by laser, and the other way round. Both go through the same gate; only the way of reaching differs.

## 5. Clean-up: every change leaves nothing behind

**Whenever the place, the input or the session changes, every hand goes back to Free (or Absent), every press ends without acting, and everything temporary is hidden.** Two exceptions are kept on purpose:
- a held tool stays held through a short tracking loss;
- your measurements and doodles stay inside, as today.

The full table is in section 13. The main cases:

- **Changing place** (Enter VR, Walk in, ← Back, leaving):
  - presses, aims, grabs, holds and hovers end without acting;
  - lasers, arcs, rings and hover glows are hidden;
  - the Settings card closes;
  - tools in hand go home.
- **Controllers ↔ bare hands:**
  - a tool in that hand passes to the new source of the same hand;
  - a stroke or measurement in progress ends cleanly;
  - the old source's lasers and rings are hidden.
- **Tracking lost:**
  - the press ends without acting (← Back never completes on a lost hand);
  - a held tool stays where it was for 1 s, then fades, still owned, and comes back with the hand;
  - the hand is not drawn.
- **A controller asleep or put down:** it is still drawn where it lies (it is really there), but gives no input until it moves or a button changes.
- **Headset off and on, Meta's menu:**
  - everything waits;
  - on return, anything held must be let go before it counts;
  - timers didn't run while hidden.
- **Session ended and started again:** everything starts fresh. Only the remembered settings carry over.

## 6. What must always be true

These are checked every frame in development; any breach is logged with the last few seconds of input. The technical list is in section 14.

- **No hand is drawn from a hand that isn't really tracked.** No hand, tool, key or card floats in front of your face unless you are holding a tool and brought it there yourself (the camera raised to your eye is allowed).
- **A tool is in one place only, and a hand holds one thing only.**
- **The tools rest only in the tool hand's area** or wait at the centre's edge. They never follow your other side, and never rest in the right area.
- **A key you touch from the front works**, whatever is near it.
- **A key that works by touch works by laser**, and the other way round (for keys that offer both).
- **Teleport works while a hand is in a portal.**
- **Nothing acts during a move between places or under Meta's menu.**
- **Nothing is stuck:** no press, aim, glide or hold lasts longer than its watchdog allows.
- **Nothing is placed above +10°, below −60° or inside 0.30 m**, except a held tool brought there.

## 7. Watchdogs: nothing lasts too long

A watchdog is a time limit on a state that should be short. If the state outlasts it:
- the watchdog puts the hand back to rest, quietly, with no sound;
- in development, it logs what happened.

| State | Normal length | Forced back after |
|---|---|---|
| A key in contact without completing its press | under 0.5 s | 3 s (Back's 1 s hold fits easily) |
| The teleport arc out | a few seconds | 20 s: the arc goes, nothing jumps |
| Grabbing the model | seconds | 60 s, and only while that hand isn't tracked moving |
| A tool's magnet glide home | 0.25 s | 1 s: it lands at home |
| A held press with the hand lost | — | at once (on the loss) |
| The pause (dark) | the tip's reading time | its time + 3 s: it fades into the place |
| The main-hand switch | 4 s | 6 s: card and tools land in their end places |
| A move between places | under 1 s | 5 s: the place shows |

**Holding a tool has no watchdog,** because holding is a resting state, not a stuck one. The user's rule stands: **tracking loss never drops a held tool.**
- It waits 1 s where the hand was, then fades, still owned, and comes back with the hand.
- It goes home only when:
  - the place changes;
  - the session ends;
  - that hand stays Absent for 60 s (it was put away, or the person left);
  - or the hand comes back as the other kind of input and the tool passes to it.

A watchdog is a safety net, not a rule. When one fires, something upstream was wrong, so every firing is a bug report in development.

## 8. Strict states, forgiving input

The states and their paths are exact. The measurements that feed them are generous, so a real touch or grab is never missed. All numbers are in section 15.

- **Zone edges have hysteresis.** A hand on the line between two areas doesn't flip back and forth every frame.
- **Touches have tolerance:**
  - a 5 mm margin round every key;
  - a fingertip counted as a 9 mm sphere;
  - a press counts from 8 mm in;
  - a key is armed again only once the finger is back 15 mm out, so jitter never clicks twice.
- **Times, not frames.** Every threshold is in seconds. A slow frame on the Quest 2 never changes what happens.
- **A press just before an allowed moment is not lost.** A trigger or pinch pressed up to 0.1 s before a state allows it is held, not thrown away. For example: a grip a moment before the hand comes within reach of the selected tool.

**Strict rules that would feel unresponsive, and what this proposal does instead:**

| Too strict | Why it would hurt | Instead |
|---|---|---|
| "A hand must be at rest before it can do anything new" | Every action would start late | It must only be Free, which it is within a frame of letting go |
| "A key press must come exactly along its normal" | Natural pokes come at an angle | Within 60° of the normal (keys where hands rest: stricter) |
| "A hand counts only after it has moved for 1 s" | Hands would appear late after every loss | It counts once its wrist moves at all (a fraction of a second) |
| "Every ambiguous press is refused" | Two tools close together would often take nothing | The selected tool (the spinning one) decides; with hysteresis it is stable |
| "Any unexpected event resets everything" | One tracking hiccup would cost the person their tool | Only the event's own state resets; a held tool survives |

## 9. Intent, honesty, the shared headset, the boundary

### Intent

**Nothing moves you, takes you elsewhere or clears your work without a deliberate act.** ← Back's 1 s hold is the model.

| What happens to you | The deliberate act |
|---|---|
| Teleport | Let go on a steady target ring (a stray arc moves nothing) |
| Walk in | Pinch a room and let go, or the trigger on a room |
| Leave the home (← Back) | Hold ← Back 1 s |
| Leave VR | Hold B or Y 1 s, or ← Back held at the scale model |
| Switch the main hand | The Settings cell, then a 4 s move you watch |
| Skip a tip | Skip in the dark pause (build 326's D1: tips live in the pause only, no card waits in the place) |
| Undo / clear (controllers) | A: undo; A held: clear all |

The one automatic clearing is the doodles drawn at the scale model, which fade after 10 s. That was the user's decision, and it is honest because you see them fade.

### Honest feedback

**Every accepted action gives a sign you can see, hear or feel:**
- a tick on touch;
- a press sound;
- the ring filling on a hold;
- a vibration on a take;
- the tool switching on in use mode.

**A refused action is silent in use** (no error buzzes for things you didn't mean) and logged in development.

### The shared headset

The headset passes from person to person.

**When the reset happens:**
- **At each Enter VR from the page.** That is where a new person usually starts, so it is the one reset point.
- **Not when moving between the scale model and walk mode.** That is the same person: tips already learnt, doodles and measurements inside, and the first tabs carry on.
- **Not when the headset is passed on without leaving VR,** unless the Quest itself ends the session (then the next Enter VR resets as usual). The app can't tell that the person changed, so it doesn't guess. For the new person, How to move is always in Settings, and Height (in Settings) is one press.

**Reset at every Enter VR:**
- tips;
- the first tab each place opens on;
- the Height setting;
- tools in hand;
- doodles and measurements;
- every hand state.

**Kept (remembered settings):**
- the main hand;
- units;
- sound;
- the view settings.

Helpers stay present but quiet: How to move is always in Settings, and a skipped tip is not gone for the next person.

### The boundary and passthrough

When you near the Quest's boundary, the system draws it over the app. In passthrough (the room view at the scale model), the app draws over your real room.

**The rules don't change in either case.** The Quest gives a web page no signal that the boundary is showing, so the app can't and won't react to it.

If the Quest covers the app (session hidden or blurred), section 2.6's "Meta's menu" rule applies. Whether crossing the boundary reports as "blurred" is a headset check, not an assumption.

---

# Part 2. The technical detail

## 10. The model in one picture

```
 inputs (XR frame)          the rulebook (pure)                         the app
 -----------------          -------------------                         -------
 poses, joints,   ──►  1. freshness   (is each source real now?)
 buttons, head         2. zones       (which area, band, shell: with hysteresis)
                       3. state step  (per hand: allowed transitions only)  ──►  actions
                       4. ownership   (the ladder: one owner per thing)     ──►  claims
                       5. invariants  (dev: checked every frame)            ──►  log
                       6. watchdogs   (too long: back to rest)
```

Each frame, the rulebook takes a snapshot of the input, the place, the phase, and what is held, open or resting. It returns:
- each hand's new state;
- the actions allowed this frame;
- every refusal, with its reason.

The app's parts (tools, keys, the model, the teleport) do only what that answer allows. They never ask the input directly whether a button is down.

## 11. Where the rules live today, and where they should

### Today: spread over many files

There is no single place. The rules are in at least these:

| File | What it decides today |
|---|---|
| `js/hand-owner.js` | The ladder: who owns a pinch or pull at a point (`aimOwner`). Used for aiming only |
| `js/zones.js` | Left / centre / right, the body's direction, where the tools wait, their reach (0.25 / 0.35 m) |
| `js/touch.js` | One key press: away, hover, contact, pressed, blocked; front-only, speed, gaps |
| `js/gestures.js` | Bare-hand gestures: pinch, pinchEnd, open, flick, tap, fist, lost |
| `js/xr-input.js` | Freshness's measurements (the rules themselves, `staleStep`, `lostStep`, `restStep`, moved into `js/interaction.js` in step 6; a controller's proof, `proofStep`, since 7(g): `pointers()` lists the controllers that may point, aim and grab); per-frame claims on each button (`c.claim`), cleared every frame; `block()` for presses from before |
| `js/xr-tools.js` | A held tool claims its hand's buttons first (through the gate, `claim(…, 'tool')`, since step 7(a)); the trigger's up on loss |
| `js/tool-fan.js` | The fan's claim on a grip (`'fan'`, through the gate since 7(b); a closing bare hand's too since 7(f), as its grip), and on a controller's trigger while its tip selects a tool (its laser stands aside); selection; take, swap, put back |
| `js/hold.js` | Dock and use modes, the magnet, lost-hold |
| `js/xr-ui.js` | The card's claim on a trigger and the "spent" trigger that closed it, and every grip while the card is open (`'card'`, through the gate since 7(d)); ← Back's hold on B / Y (`'hand keys'`, since 7(c)) |
| `js/wrist-menu.js`, `js/keys.js` | The main hand's keys, held keys and their ring; a laser on a key claims the trigger for the pad's owner (`'hand keys'`; the door and level keys `'key'`, rung 4, since 7(e)), through the gate since 7(c) |
| `js/xr-dollhouse.js`, `js/xr-walk.js` | Grab, room aim, lasers, teleport: each with its own checks of `c.claim` (the doors pad, `js/dollhouse-doors.js`, claims through the gate as `'key'` since 7(e); the model's grab, by grip or a closing bare hand, as `'model'` since 7(f); the teleport and the room aim ask `isFree` (rung 7), for proved controllers only, since 7(g)) |
| `js/pause.js` | Input during the pause (it claims every trigger, `'pause'`, through the gate since 7(h): a held tool's stays its own) |
| `js/portal.js` | The wall portal |
| `js/xr.js` | The frame order (which part claims first), `claimSnapshot`, `aimBlock`, `hidden` |
| `js/transient-pointer.js` | Vision Pro's look-and-pinch |

**Why this produces rare glitches:**
- Each part checks `c.claim` and its own conditions in its own way, in the frame order.
- An action is allowed by what isn't claimed yet, not by a rule that says it may happen.
- Two parts can disagree for one frame. That is exactly the shape of the build 215 bugs (the key behind the orb; the frozen hand that wore the keys).

### Proposed: one pure layer, plus one dev layer

| Module | What | Rules |
|---|---|---|
| `js/interaction.js` | The rulebook. Data and pure functions: the zones (from `zones.js`), the per-hand state machine and its transition table, the ladder (from `hand-owner.js`), freshness (moved from `xr-input.js`), watchdog limits, invariants as functions of a snapshot | No three.js scene objects, no page. Node-testable |
| `js/interaction-check.js` | Development only: runs the invariants each frame, keeps the log, feeds the overlay, records input (`?record`) | Loaded only with `?log`, `?rules`, `?record` or `?test` |

What stays where it is:
- `touch.js` (one key's press) and `gestures.js` (reading joints) are measurement, not rules. The rulebook reads their output.
- The tools, keys and modes keep their behaviour, but ask the rulebook what they may do instead of reading `c.claim`.

### How it fits the restructuring

| Job | Relation |
|---|---|
| **Job 2, the debugging aids** (`wip/step2-debug-aids`: `?log`, `?off=`, `?hands`) | Lands first, as planned (plan step 0). The rulebook's overlay and log build on its log card and its ownership snapshot (`dev-log.js`'s `ownership()`) |
| **Job 3, one ladder for hand ownership** (on hold) | It becomes steps 2–7 of the plan below. Its ladder is the ownership part of `interaction.js`, and freshness moves in with it, as the stale-input lesson asked ("in one place") |
| **Job 4, the `xr-dollhouse.js` split** | Before the rulebook (plan step 1), as the Lead decided. Step 7's parts (e)–(g), the doors and levels, the model's grab and the room aim, then edit the smaller split files in place, so no code moves twice |

## 12. Hand states in full

### 12.1 States and their allowed transitions

`→` lists the only states each state may go to. Every other transition is refused; in development it is logged as `refused: <hand> <from> → <to> (<reason>)`.

| From | Allowed to | On |
|---|---|---|
| Absent | Arriving | The source reports a pose |
| Arriving | Free | Proved fresh: a bare hand's wrist moved; a controller moved or a button changed |
| Arriving | Absent | Lost again |
| Free | Selecting | Main hand only, holding nothing, within 12.5 cm of a resting tool's place. The tools at rest in the left area: the selected tool spins. The tools at rest at the centre's edge: the same selection, silent, no spin. Never while the tools fly or one glides (see below) |
| Free | Touching | A fingertip or tip enters a key's hover zone from the front |
| Free | Pointing | Controllers: the laser on a key, card, door or room. Hands: the aim ray on a room or door |
| Free | Aiming | Pinch held 0.1 s (or trigger held) with no owner at that point (the ladder) |
| Free | Grabbing | Grip or fist on the model, nothing else claiming |
| Free | Blocked | A button or pinch already down when the hand became Free (from before a pause, the menu, a loss) |
| Selecting | Holding (dock) | Grip or fist within today's grab reach of the **selected** tool (never another) |
| Selecting | Free | Out of 12.5 cm, or another rule no longer true; the tool settles at double speed |
| Selecting | Touching | The fingertip reaches a key (a key always wins) |
| Holding (dock) | Holding (use) | The tool more than 25 cm from the dock |
| Holding (use) | Holding (dock) | The tool within 15 cm of the dock |
| Holding (use) | Using | Trigger or pinch down |
| Using | Holding (use) | Trigger or pinch up, or tracking lost (the stroke or measurement ends cleanly) |
| Holding (any) | Free | The magnet puts it home (within 12.5 cm of its own place, after one use, while the tools rest where they are going, at home or at the centre's edge, brought there by the person: a tool still as its place came onto it waits until it leaves the reach), or grip again (controllers) |
| Holding (any) | Holding (other tool) | A fist or grip on another tool in the dock: a swap |
| Touching | Free | Released, or moved off the key |
| Touching | Blocked | The press came from the side, from behind or too fast |
| Pointing | Free | The laser leaves the target (a click on the way acts once) |
| Aiming | Free | Let go: a jump if the landing is steady, else nothing. Also: palm to the eyes, tracking lost, watchdog |
| Grabbing | Free | Let go, tracking lost, watchdog |
| Blocked | Free | Everything that was down is let go |
| Any | Absent | Tracking lost, or the controller lost or put down |

**No grip on moving tools:** while the tools fly (between home and the edge, or in the main-hand switch) or one glides home, nothing is selected, so a grip takes nothing. That grip is spent: it never takes a tool that arrives under it later; the hand goes Blocked until it lets go (build 247's C5.3). Development check: a take of any tool other than the selected one counts 0.

**Holding through a loss:** when a hand holding a tool goes Absent, the tool keeps that hand as its owner. Coming back, the hand goes Absent → Arriving → Holding (its mode recomputed), never through Free, so nothing else can take its place in between.

### 12.2 Phase overrides

The phase (section 2.6) narrows what the states may do:

| Phase | Allowed actions |
|---|---|
| The pause | Only the pause's own: practise aim and turn, end early after 2 s |
| A move between places, Meta's menu, leaving | Nothing. Hands may still change between Absent, Arriving and Free so their drawing stays right, and every button down becomes Blocked |
| The Settings card open | Only Pointing or Touching the card; any other press closes it (and is spent, Blocked until let go): a trigger pull at empty space, a quick pinch, and a controller's grip anywhere (the Designer, 28 Nov: a grip that did nothing would be a gesture claimed and ignored; the card reopens with one press). A bare hand's closing fist does nothing while it is open: a relaxed hand drifts into a fist while reading, and the card closing by itself mid-read would be worse |
| The main-hand switch | As the Settings card open, with the card and Close inert too until it lands: no press closes it, none reaches the place (changed by the Lead, 29 Nov) |

### 12.3 Mixed input

- Each hand has its own source: a controller or a bare hand. Its states are the same; the inputs differ:
  - trigger ↔ pinch;
  - grip ↔ fist;
  - laser ↔ aim ray.
- A controller hand and a bare hand together are just two hands. The ladder is unchanged.
- The bare hand's "Pick up your controllers" note shows only when no controller is active.

### 12.4 Apple Vision Pro's look-and-pinch

A source with no lasting pose: it appears on a pinch, points along the gaze, and disappears on release.

| From | To | On |
|---|---|---|
| Absent | Pointing | A pinch begins (its ray from the eyes) |
| Pointing | Absent | Released: it acts once, at most, along its last ray |
| Pointing | Absent | The phase forbids input: it acts not at all |

It never holds, aims or grabs, and it never owns anything after it ends.

## 13. Clean-up table

**Columns:**
- **Presses:** every button or pinch down.
- **Hovers:** rings, glows, lasers, arcs.
- **Held tool:** what happens to a tool in a hand.

| Event | Hand states | Presses | Hovers | Held tool | Cards and keys | Kept |
|---|---|---|---|---|---|---|
| Enter VR | All Absent → Arriving | Blocked | Hidden | None (fresh) | Closed; tips fresh | Remembered settings |
| Walk in | All Free (or Absent) | Blocked | Hidden | Goes home | Card closed | Doodles and lines (inside's own) |
| ← Back (to the scale model) | All Free | Blocked | Hidden | Goes home | Card closed | The model's heading on the plinth |
| Leaving VR | All Absent | Ended without acting | Hidden | Home | Closed | Photos |
| Controllers → hands (or back) | That hand: Arriving | Ended without acting | The old source's hidden | Passes to the new source of the same hand, mode recomputed | — | — |
| Tracking lost (one hand) | Absent | Ended without acting (Back never completes) | Hidden | Stays owned: 1 s in place, then faded; home after 60 s Absent | — | — |
| Controller asleep or put down | Absent for input (still drawn) | Ended without acting | Laser hidden | As tracking lost | — | — |
| Meta's menu, headset off | Unchanged, input paused | On return: Blocked | Hidden while covered | Kept | Kept | Timers paused, not run |
| Recentre | Unchanged | Ended without acting | Recomputed | Kept | Settings to its place beside the plinth; a switch on its way follows | — |
| Session ends with an error (the safety card) | All Absent | Ended | Hidden | Home | Closed | — |

## 14. Invariants (dev, every frame)

Each is a pure function of the frame's snapshot. A breach logs:
- its id;
- the snapshot;
- the last 2 s of state changes.

The recording (section 16.3) has the rest.

| Id | Must be true | Notes |
|---|---|---|
| I1 | A drawn hand is a fresh hand: no hand model, laser or aim ray from a source that is Absent or Arriving | S1 |
| I2 | Nothing within 0.30 m of the eyes except a held tool (the camera to the eye) and the hand holding it | The face shell |
| I3 | Each tool is in exactly one of: slot, hand, glide, lost-hold | Ownership |
| I4 | Each hand holds at most one thing, and is in exactly one state | Ownership |
| I5 | Nothing rests in the centre (presence.md §10.8): every resting tool with its tag, and the main hand's keys, have their inner edge as drawn on or outside the centre's edge on their own side, within 0.5°. Not while a group holds still for a hand coming to it, one question for both (K1, `holdStep` in `js/zones.js`: a tip coming, 2 cm nearer in 0.3 s within 0.35 m in front, and 0.5 s after; a tip at the group; for the keys a laser resting on one; 3 s at most without a contact): the tools' reach lock (the main hand Free: the tools stay over their hand or where they waited, never sliding from under a reaching hand; a main hand busy on the card, the keys or a key isn't reaching) and K1's hold of the keys | Resting: within 3 mm of where it goes and the centre still for 0.5 s (not gliding, flying, in the main-hand switch, or left where its hand was lost). One line for both groups and both places since P9; before, the tools' side by area. The reach lock: the Designer, 28 Nov |
| I6 | A key touched from the front (contact, from hover, within the angle) is owned by that fingertip, whatever tool is within reach | The orb regression |
| I7 | For each key that takes both, the touch path and the laser path reach the same action | "Pointer fails where touch works" |
| I8 | A portal never appears in the ladder's answer: a hand in a portal can still aim | "Teleport fails in a portal" |
| I9 | In a move, under Meta's menu or while leaving: no action is emitted | Phases |
| I10 | No state outlasts its watchdog | Section 7 |
| I11 | No interface above +10°, below −60°, or inside 0.30 m, except a held tool, and a key group under a press (only the pressed key's group, only while the press lasts: a key never moves under a finger). On release that group re-places at once (gliding only if every frame stays inside, else at its end place in one frame), and the first frame after release is inside | Bands and shells. Not during a move between places: Walk in's zoom carries the plinth and its doors, and nothing takes a press then. The press exception: build 247's C7d (the person's own pose, not a placement). Not while the veil covers the view fully (the pause's dark): nothing behind it is seen or pressed. It holds again from the first frame the veil is less than fully opaque, and the doors are in their place by then (they catch up under the veil, with no glide; the fuzz's finding, 28 Nov) |
| I12 | The Settings card at the scale model is at its fixed place (60°, beside the plinth), except during a switch | B9 |
| I13 | The selected (spinning) tool is the one a grip would take, and only the free, fresh main hand selects | C5 |
| I14 | A button down when a hand becomes Free is Blocked until let go | S5, S6 |
| I15 | Nothing in the interface layer appears in a photo or the viewfinder | Photos |
| I16 | One closing hand, one result: a fist or grip starts at most one take or grab per frame, and every rule reads the same distance (measured once, in the rulebook) | The double take |
| I17 | Under Meta's menu (the session covered), nothing of ours that follows a hand is drawn: hands, controllers, lasers, the main hand's keys, the tools and what a hand holds | Phases; the user, 27 Nov |
| I18 | No live door or level key, or the Levels title while its keys are live, stays covered, as seen, by a resting tool for more than 0.4 s. It holds by I5: every key at the plinth is an obstacle inside the centre, and nothing rests in the centre; nothing shrinks or fades. Not while the main hand selects, a tool is held, the tools fly, or in a move | Build 247's C7d; build 326's B9; P9 (presence.md §10.8) |
| I19 | One hand, one input shown: never a hand model and a controller drawn for the same side, past 0.3 s (a hand fading out as its controller arrives) | S11 |
| I20 | No bare hand posed (drawn from this frame's joints) with its wrist inside the face shell, under 15 cm from the eyes | S12 |
| I21 | The tools over a bare hand never snap: following their hand rigidly, they move at most 5 cm in the rig in a frame (further, they glide), or 2 m/s over a long frame; not counted while they glide, at a place change, a teleport, a turn or the lift, the pause, Meta's menu or the main-hand switch's flight | S12 |

## 15. Numbers

All times are seconds; all lengths metres. Most exist today; new ones are marked.

| What | Value | Where today |
|---|---|---|
| Freshness: a frozen bare hand | It counts once its wrist moves; it stops after 0.3 s perfectly still | `interaction.js` `STALE`, `staleStep` (step 6) |
| A controller put down | Still within 2 mm and 1.5° for 1.5 s while a bare hand is tracked | `interaction.js` `REST`, `restStep` (step 6) |
| A controller out of sight | Its position only estimated for 0.25 s | `interaction.js` `LOST`, `lostStep` (step 6) |
| A controller seen again (Arriving) | Proved real once it moves 0.01 mm, or a button is down or changes, or a stick is pushed; until then drawn, with no laser, and it touches, points, aims and grabs nothing; in a move or the pause, what it pointed at or aimed goes with it | `interaction.js` `PROOF`, `proofStep`, `isFresh` (7(g)) |
| The centre | 50° each side of ahead, obstacles to 3° beyond themselves, 55° at most; 5° of hysteresis, both places | `zones.js` `AREAS`, `centreOf` (P9) |
| A group waiting | Its inner edge on the centre's edge; 0.5 m from the eyes along the floor (0.51–0.61 m from the eyes); 10–35° below the eyes; no hand: its last height, else 25° below | `zones.js` `restPlace` (P9) |
| Ahead inside | Follows the head after 2 s past 25° (0.8 s pull), never 90° behind, held while a hand is at the tools or keys | `zones.js` `followBody` (D7) |
| Tools' reach | 0.25 in, 0.35 out | `zones.js` |
| Selection (spin) | Within 12.5 cm; another tool 2 cm nearer for 0.15 s | build 247 C5 |
| Dock / use | Within 15 cm / beyond 25 cm | `hold.js` |
| Magnet | Within 12.5 cm, after one use, glide 0.25 s; only while the tools rest where they are going (at home or at the centre's edge, within 2 cm of it; not in flight). Waived until the tool leaves the 12.5 cm if it entered the reach still (it moved under 3 cm in the last 0.25 s: its place came to it). Both hands meeting is a putting back | `hold.js` (B3) |
| Lost hold | 1 s, then a 0.2 s fade; home after 60 s Absent (new) | `hold.js` |
| Touch | 9 mm tip; hover 6 cm; margin 5 mm; click 8 mm; release 15 mm; ≤ 60°; ≤ 1.5 m/s; 0.2 s per key; 0.15 s per panel | `touch.js` |
| Pinch | On under 2.5 cm, held 0.1 s; off over 4 cm | `gestures.js` |
| Fist | On under 4.5 cm, held 0.15 s; off over 6 cm | `gestures.js` |
| The fist guard | A pinch within 15 cm of a waiting tool aims after 0.15 s more (0.25 s held in all); dropped, no arc, if three fingertips come under 4.5 cm (or a closed hand) first | `hand-owner.js` `fistGuard`, `GUARD` (the Designer, 28 Nov) |
| Tap | Within 0.4 s | `gestures.js` |
| Early press (new) | A press up to 0.1 s before its state allows it is held, not lost | — |
| Holds | ← Back 1.0 s; B / Y 1.0 s | `keys.js`, `xr-ui.js` |
| Watchdogs (new) | Section 7 | — |

**Seconds, not frames.** Every behaviour threshold is in seconds. There is one deliberate exception: the "ready" test before a place fades in (10 steady frames) measures frame timing itself. Any other frame-count rule found in the code is converted, and a Node test scans for them.

## 16. Debugging and tests

### 16.1 The dev overlay (`?rules`)

Built on job 2's log card.

**Over each hand, a small label:**
- its state (and the held tool and mode);
- its area, band and shell;
- what owns it this frame (the ladder's answer).

**Low on the left (the log card):**
- the last refused action and its reason;
- the last watchdog;
- the last invariant breach.

**The copyable log:**
- Every line is also kept in memory for the session.
- On leaving VR, the page shows it under the files card, with **Copy** and **Save** buttons (`?rules` only).
- So a voice note can say "it said…", and the full log can be pasted into a report.

Never in photos; never shown without the switch.

### 16.2 Tests without a headset

| Kind | What | Where |
|---|---|---|
| **Node: the rules** | Every row of the transition table (allowed and refused), every invariant (a snapshot that passes and one that breaches), every watchdog, the ladder, zone hysteresis, freshness | `tests/interaction.test.js` |
| **Emulator (IWER): scripted** | The regressions below, the clean-up table's events, S1–S10 | `scripts/xr-test.js` |
| **Emulator: replay** | Recorded sessions replayed with the invariants on (16.3) | `scripts/xr-replay.js` (new) |
| **Emulator: random** | Long random input with the invariants on (16.4) | `scripts/xr-fuzz.js` (new) |
| **Screenshot compare** | Steps that should change nothing visible | `XR_STEADY=1` + `xr-compare.js` |

**Regression cases (each a scripted emulator test, plus a Node test of the rule):**

1. **A hand floating in front of the face.** Freeze a bare hand's joints at Enter VR (the pinch pose). It is never drawn, never wears the keys, and its ray never shows (I1, I2).
2. **Tools following the user's side.** Turn the body 90° with the left hand still. Then move the left hand to the right side. The tools rest only in the left area or at the centre's edge (I5).
3. **A key touch failing with tools on it.** Put the fan's reach over the main hand's keys and touch ← Back from the front. It takes the touch, and the tools take nothing (I6).
4. **A pointer click failing where touch works.** For every key with both paths, click it by laser and by touch. Both reach the same action (I7).
5. **Teleport failing in a portal.** Open a portal with the left fingertip on a wall; pinch-aim with the right hand, then with the left. Both jump (I8).
6. **The double take.** Near the edge of reach, a closing bare hand once took the selected tool and grabbed the model at the same moment, because the two rules measured distance differently. The rulebook measures each hand's distance to things once a frame, in one place (the grab point, one formula), and a closing hand has one owner: the ladder's answer. A fist at every distance from 4 to 14 cm of the selected tool, beside the model, takes exactly one of the two, never both (I16).

### 16.3 Recording and replay (`?record`)

- With `?record`, each frame's input is kept: the head pose, every source's pose, buttons and hand joints, the phase and the time.
- It is kept compactly, in memory: at most 10 minutes, or 20 MB of input, whichever comes first (about 2 minutes with bare hands, 8 with controllers; the oldest goes first). On leaving VR, the page offers it as a file, written frame by frame (development only).
- The emulator replays the file into the same build, frame by frame, with the invariants on. So a rare glitch seen once on the headset becomes a test that runs on every change.
- **Privacy:** a recording holds poses and button presses only. There is no image and no file content.

### 16.3b The report capture (development only)

**Why:** a headset screenshot leaves out the interface layer (hands, tools, keys, cards, lasers), which is exactly what a bug report needs. The report keeps everything.

**The deliberate act:** with `?record` or `?rules` on, either of these, each held 1 s with a ring:
- **Any input:** a fourth key, **Report**, over the main hand's keys, 8.2 cm above ← Back. It is a dev key: it shows only with the switch on. It belongs to the main hand's keys in the ladder (rung 3), so it needs no new rule, and the 1 s hold means a passing finger never fires it.
- **Controllers:** both thumbsticks pressed in together. Stick presses are never claimed by anything else, and pressing both at once is never an accident.

**What one report holds:**

| Part | What |
|---|---|
| Picture | Exactly what the eyes saw that frame, every layer included: the home, hands, tools, keys, cards, lasers, the overlay. The opposite of the Photo layer rule. Left eye's view and projection, at the headset's own resolution per eye (Quest 2: about 1832 × 1920). One extra render: a brief hitch is acceptable in development |
| Input | The last 60 s of the `?record` input: the head, every source's pose, buttons and hand joints, the phase and times. With `?rules` alone, a 60 s ring of input is kept just for this |
| Rules | The `?rules` state at that moment: each hand's state, area and owner, every tool's place, the phase, the last refusals, watchdogs and invariant breaches |
| Log | The full session log so far |

**Confirmation:** a short haptic pulse on the hand that pressed, and a quiet camera-like click. No flash, no card: the report shouldn't change what it records.

**On the page:**
- Reports are kept for the session: at most 10 in memory; the oldest goes first, as with photos, and a short note says so. Their pictures and input together are kept under 60 MB: past that a new report is refused, with a short, calm note to leave VR and download some first. None is dropped silently.
- The page's list says the caution below: the picture shows the home as drawn.
- After leaving VR, each report is listed under the files card, and its **Download** button saves one file: a zip (with vendored fflate) holding `picture.png`, `input.json`, `rules.json` and `log.txt`, named `casawalk-report-<date-time>.zip`.
- To send it to us, attach the file.

**Limits, honestly:**
- **Passthrough** can't be captured: a web page never sees the camera feed, so in the room view the picture shows the app's drawing over black.
- **The Quest's own layers** (the boundary, the system menu) don't show either.

**Privacy:**
- The same rule as recording: poses, buttons, and our own rendered frame only. No camera image and no file content.
- One caution: the picture shows the home as drawn. Use a sample home, or a home you're happy to share, when the report goes to someone else.

### 16.4 Random-input testing

- The emulator drives long random sequences (for example, 10 minutes of simulated time, a fixed seed per run) of:
  - hand and controller moves, presses, pinches and fists;
  - tracking losses;
  - input switches;
  - Meta's menu;
  - recentres;
  - place changes.
- Every invariant is checked every frame.
- A breach saves the seed and the recording, so it replays exactly.
- **The rules:** random input never presses for more than 30 s; it is biased towards the edges (zone lines, reach limits, hold times); each run also includes slow frames (100–300 ms), to check that time-based thresholds behave the same.

### 16.5 The stale-input cases (S1–S12)

Each case names what the headset may wrongly report and what the rules do with it. Each has a Node test of the rule and an emulator test of the case.

| # | The device says… | The rule | Covered by |
|---|---|---|---|
| S1 | A lost bare hand is still there, frozen | It is Absent until its wrist moves. It is not drawn and owns nothing | Freshness; I1 |
| S2 | A real hand held perfectly still is frozen | At most one quiet flicker. A held tool stays owned through it; a key press in progress resumes, not restarts | Holding through a loss; I4 |
| S3 | A controller lying on a table is held | It is drawn where it lies, but gives no input until it moves or a button changes | Put-down rule; I1 |
| S4 | The input switched (controllers ↔ hands), mid-grab, mid-hold or mid-measure | The tool passes to the same hand's new source. A stroke or measurement ends cleanly. No old claims are left | Clean-up table; I3, I4 |
| S5 | A button or pinch is still down after tracking was lost | The loss ends the press without acting; ← Back never completes | Press ends on loss; I14 |
| S6 | The session is covered (Meta's menu) and input continues | Nothing acts while covered. Timers pause. On return, every press must be let go first | Phase override; I9, I14 |
| S7 | The origin was reset (recentre) | Everything follows the new origin. Settings returns to its fixed place beside the plinth | Clean-up table; I12 |
| S8 | The headset was taken off and put back | The same as S1, S5 and S6 together | Clean-up table |
| S9 | The main-hand switch was interrupted (loss, input switch, ← Back) | Card and tools finish at, or jump to, their end places. Never stranded | Switch watchdog; I10 |
| S10 | A frozen main hand is near a tool | Only a fresh main hand selects, so nothing spins forever | Selection rule; I13 |
| S11 | Time runs backwards (or stalls): the page's clock and the session's meet at Enter VR, and a frame time steps back or jumps | A frame's time is held to 0–0.1 s (`frameStep`), so nothing moves or fades the wrong way; a step back is counted, logged in development, and allowed only at a session's first frame | `js/xr.js` frame(); I19 |
| S12 | A bare hand is in the wrong place: reported where the other hand is, or in front of the eyes, for a few frames (typically while one hand covers the other from the cameras) | A wrist that moves further in one frame than a hand can (20 cm, or 5 m/s over a long frame), or that is inside the face shell (under 15 cm from the eyes), is Arriving again until consistent for 0.15 s: not drawn, owns nothing, carries nothing (`jumpStep`); a model it holds is let go where it is. The tools resting over a bare fan hand never snap to a new place: their hand, or their shift clear of the main hand's keys, moving more than 5 cm in a frame starts the glide. (The emulator test places hands in one frame, as no person can: it runs with `?off=jump`, switching the rule on in its own S12 checks.) | Freshness; I1, I2; the fan's glide |

**Any new way in** (a new tool, gesture or key) must come with its freshness rule, its state transitions and its invariant before it is merged. The Node test of the transition table fails if a new action has no row.

## 17. The plan, step by step

Each step leaves the app working, ends with one commit, and is proven by its tests. Where nothing visible should change, it is also proven by the steady screenshot compare (a before and an after run of `XR_STEADY=1`, compared with `xr-compare.js`).

| Step | What | Visible change | Proof |
|---|---|---|---|
| 0 | **Job 2 lands** (`?log`, `?off=`, `?hands`) | None | Its own tests; steady compare |
| 1 | **Job 4 lands: the `xr-dollhouse.js` split**, on today's rules | None | Steady compare |
| 2 | **The rulebook, watching only.** `js/interaction.js` computes each hand's state, zone and owner every frame next to today's code. It acts on nothing and logs where it disagrees with what the app did | None | Node tests of the table; steady compare; the five regressions run with zero disagreements |
| 3 | **Invariants and the overlay** (`?rules`), plus the copyable log on the page | None (dev only) | Steady compare; each invariant has a breaching test <br>**Known violations (steps 2–3, 28 Nov), reported by the emulator, not yet a zero check:** a grip takes a tool that isn't the selected one (the tools waiting at the centre's edge, or in flight: the selection applies only at home); keys or tools 19–29 cm from the eyes (inside the Face shell: they are kept 30 cm off by their group's middle, not each one); the tools resting in the main hand's area. Each becomes a zero check by step 7, step 9 at the latest |
| 4 | **Recording and replay** (`?record`, `xr-replay.js`), **and the report capture** (16.3b) | None (dev only) | A recorded emulator session replays identically; in the emulator a report holds all four parts, and its picture shows the hands and keys a photo leaves out |
| 5 | **Random-input testing** (`xr-fuzz.js`), run nightly | None | A seeded run passes; a deliberately broken rule is caught |
| 6 | **Freshness moves in.** `staleStep`, the lost and put-down rules move from `xr-input.js` into the rulebook, unchanged | None | S1–S5 tests; steady compare |
| 7 | **Ownership through the gate, one part at a time:** (a) the held tools; (b) the fan and selection; (c) the main hand's keys and Skip; (d) the card; (e) the doors and levels; (f) the model's grab; (g) the teleport and room aim; (h) the pause. Each part asks the rulebook instead of `c.claim` | None, except where a bug is fixed (named in the commit) | Per part: steady compare and its regressions |
| 8 | **Clean-up hub.** One `reset(event)` per row of section 13, called by every place change and input change | None | Each event's test in the emulator |
| 9 | **Watchdogs on** (section 7), silent in use, logged in dev | None in normal use | Node tests; fuzz runs with watchdogs counted (target: none fire) |
| 10 | **Remove the old checks.** `c.claim` reads outside the rulebook go; `hand-owner.js` folds into `interaction.js`; `zones.js` stays as its geometry | None | A test that no module but the rulebook reads `c.claim`; steady compare |

**Headset checks:** after steps 2, 7 and 9, on the Quest 2, with controllers and with bare hands, using the stale-input headset lines and the five regressions.

## 18. Decisions (the user, 27 Nov)

1. **The lost-hand limit:** a held tool goes home after its hand has been Absent for 60 s.
2. **The copyable log:** it shows on the page after leaving VR, in development only.
3. **The boundary:** if crossing it reports as covered, input pauses there. That is accepted. The headset check stays, to confirm what the Quest reports.

## 19. Presence: visible ⇔ interactive (being built, steps P1–P7)

**The user's rules (29 Nov):**
- Every element has an exact rule for when it is present, and **visible ⇔ interactive**. Nothing that isn't shown can be triggered by any means: touch, laser, pinch, hold, grip or a shortcut.
- The pause's content never appears outside the pause.
- **R1:** every move between places cancels every ongoing action. Nothing completes behind the dark. A held tool is a state, not an action, and stays held.

**One presence function** (`js/presence.js`, pure) decides, each frame, for every element:
- **on:** its rule says it is present;
- **p:** how far it is drawn (0–1), moving towards on at its fade times;
- **seen:** p > 0 and its layer not covered (the place layer is covered while a move's veil is fully opaque);
- **live:** on, not inert (under the open card, in flight, in a move), seen, and past its live line. Coming in, that is half its fade, or 0.8 of its scale for what pops in (the tools and the main hand's keys). Going out, it is inert from the first frame its rule turns off, while it still fades.

So **live ⇒ seen, always.** Three states are seen but inert, each with a visible cue: **going** (fading out), **in flight** (the main-hand switch, the tools flying), and **under the open card**. Everything else seen is live or display only (labels, prints, the plate, the tip).

**Layers:** the place (the scale-model room or the home), the pause (only during it), yours (hands, controllers, what they hold), the system (the safety card, the hands note) and development (the overlays).

Every drawn root of the interface carries its element's id (`XRExperience.hideFromPhotos('id', ...)`; the plate by `tagPresence`). A Node test fails if a root is added without one.

### 19.1 The checks (counters in P1; zero checks from P3–P5)

| Id | Must be true |
|---|---|
| I-vis | Every action reaches a live element only: a take, a key's press, every frame of B or Y held, the doors, Skip, the card and Close, a held tool's press. The parts report each one (`xr.rules.acted`) |
| I-drawn | What the scene really shows equals what presence says, both ways: nothing drawn that presence says is unseen (a leak); nothing live per presence and not drawn (a hidden live key). Allowed to differ for 0.35 s (a fade's own timing) |
| I-honest | Feedback (the room aim's marker, the model's hold feedback, the teleport arc, the meter's beam, the camera's frame, the marker's dot) is drawn only while its owner is live |
| I-sync | Today's code and presence agree on live, to 0.05 s |
| I-leak (a) | The pause's content (the tip, the floor rings, the practice arc, Skip, the demonstration hand) is in the scene exactly while a pause runs: two containers (`js/pause.js` `layer`, one in the rig, one in the world), attached when it starts and detached when it ends. Detached, nothing of it can be drawn, hit, lifted over the dark or leak into the lit place (P2) |
| I-cancel, I-leak (b–d), I-arrive, I-hold | With P3–P5 (the live targets, the shortcuts through their owners, R1's cancel) |

### 19.2 The steps

| Step | What | Visible change |
|---|---|---|
| P1 | `js/presence.js` and its table, **watching only**: computed every frame next to today's code (`xr.present`); the rulebook's watch (`?rules`, `?log`, `?test`) counts every disagreement, and the emulator and the fuzz print them (`xr-presence-<device>.json`). Every drawn root has its id | None |
| P2 | The pause's content in its own group, attached only in the pause; the arrival title moved to the place; the first-target ring removed | The ring is gone |
| P3 | Every pad and hit test reads presence (`xr.live(id)`) besides its own gate, which P5 removes: the main hand's keys, the doors and level keys, the card and Close, Skip, the resting tools (touch, selection, take, swap, the magnet), the room aim and the model's grab, the teleport, the portal | The findings' fixes: Skip, the doors and the keys live from half their fade in (F12, F14); the portal shut and inert in a move, by a fingertip or the eyes (F3); no "stand here" marker under the card (F9); the resting tools take no touch under the card |
| P4 | Shortcuts and actions through their owners at the gate (`claim(c, button, owner, live)`: refused, silent, when the owner's element is not live); the place under the card during the switch's flight. As built: B or Y short only while Close is live, held only while ← Back is; the card's grips and a bare hand's tap only while the card is live; the fan's and the model's grips through their elements; a held tool's second key only from a press begun while it is live (not before half back), spent by a move | B and Y follow ← Back and Close everywhere; no grab or walk in mid-flight (F10) |
| P5 | Actions cancelled when their owner goes: each frame `xr.stepPresence` calls `cancelOwnedBy(id)` for every element that stopped being live (a move does it to every place element at once), without acting: ← Back's hold and the keys' touches, the doors', the card's and Close's touches, Skip's, the tools' selection, the model's grab (let go) and room aim, the teleport aim, the portal, a held tool's press and a meter's open point. Every button down on a move's first frame is spent until let go. The parts' own liveness gates removed: the doors, the main hand's keys, Close, the card's panels and grips, Skip and the resting tools read presence alone (the keys fade 0.2 s, live from half; after a move they pop in, live at 0.8 of their scale) | None |
| P6 | The main hand's keys wait at the centre's edge with their hand gone (`waitAtEdge` in `js/wrist-menu.js`): 1 s where it was, live for the other hand; a 0.2 s fade out there, inert; then a 0.2 s fade in at the edge (`restPlace` with no hand, at the height it was last seen, else 25° below), live from half; never a glide from the lost place. Its hand back: over it on the spring. Never seen this session: at the edge too. B or Y on the other controller works from there | Yes |
| P7 | The scale plate nearer the middle: its middle `PLATE_IN` 0.30 m from the plinth's centre line (`js/xr-scene.js`; 15 cm in from the edge of a narrow plinth), clear of Walk in → and below the waiting tools, with no lift. At the main-hand switch it fades out over 0.15 s, moves unseen and fades in on its new side (`sidePlate` in `js/dollhouse-doors.js`; presence: "changing sides"); not in view (a move, inside), at once | Yes |
| P8 | Build 345's D1 and D2 (the user's): **← Back and Settings are gone while any tool is held** (out over 0.2 s, inert from the take's first frame; back over 0.2 s once it is put back, live from half), and B or Y with them: to leave, put the tool back first (the Meta button always leaves VR). **No measurement labels at the scale model**, only the lines; the meter's screen reads the live distance inside ("—" at the model) until a first point, then the length from it as it would be measured, then the measured length, held until the next first point (undo or putting it back clears it) | Yes |

**What P1's watch found in its first runs** (to fix in P3–P5): the main hand's keys stay drawn, frozen, through Walk in's zoom (presence: going with the move); the resting tools still take a touch under the open card (presence: seen and inert, §1.2's "under the card"). P2 removed the first-target ring (the user's Q4) and gave the room's name on arrival to the place (`js/arrival-title.js`). P3 fixed the second: the tools ask presence too.
