# Embedded Languages

What the commands, shapes and functions of css-doodle's embedded
languages do. How each body is written and read is in
[grammar.md](grammar.md#9-embedded-languages).

**Contents.** 1 [SVG](#1-svg) · 2 [Shapes](#2-shapes) ·
3 [Paint](#3-paint)

## 1. SVG

**Elements.** `#id` and `.class` set `id` and `class`; `id:` overrides
`#id`, and `class:` adds to the selector's classes. Declarations beside
an `svg { … }` block belong to it, and `svg` blocks merge, as do
siblings of one name and `#id`: `circle#a*3` is one circle.
`content: text` adds its text as written, markup included, and
`style: { … }` and `style fill: red` add to the `style` attribute. SVG
1.1 `xlink:` and `xml:` attributes are supported. `viewBox` takes four
numbers, one (`0 0 n n`) or two (`0 0 w h`), and `padding n` grows it. A
name XML can't hold, such as `@seed`, is dropped.

**Copies.** `*count` repeats an element like `@M(count, …)`, by a
number, a grid (`2x3`) or a range (`1-3`). Inside, `@n` is the
sequence value, plus `@nx` and `@ny` for a grid, and `$(…)` reads
them bare: `circle*3 { r: $(n * 2) }`.

**Variables.** `--name: value` sets a variable where it stands, once per
copy inside a `*count`: a read sees the value last set before it, by an
earlier copy too, else the doodle's own. Blocks don't scope it, and the
latest value wins: `circle*3 { --i: @n; r: $(i * 2) }` gives radii 2, 4
and 6.

**`@match(test) { … }`** keeps its body only where the test holds: its
elements go where the block stands, and its declarations set the
attributes of the element around it. The test reads like `$(…)`. A
body left out is skipped, so its functions and `--name` declarations
do not run. As a value, `fill: @match(t: a, b)` is still the function.

**Block values** without an id get a generated one and read as
`url(#id)`, or `#id` for `href`. Gradients, `pattern`, `filter`,
`clipPath`, `mask`, `marker` and `symbol` go into `<defs>` with or
without a `defs` prefix.

**Stops.** `stops: #dfe5d3, #f0ebd2 .22, #7f8f4c` adds a `<stop>` for
each color, with the number after it as the offset, placed as
[`gradient()`](#3-paint) places its stops: `fill: linearGradient { x2: 0;
y2: 1; stops: … }`. A `transparent` stop fades the colors beside it,
as in CSS, not through black.

**Groups.** A block named `union`, `subtract`, `intersect` or `exclude`
joins its shapes (`path`, `polygon`, `polyline`, `circle`, `ellipse`,
`rect`, and a `g` as their union) into one `path` with its attributes,
as the [groups](#2-shapes) of `@shape` do. `smooth: r` rounds the
corners where shapes meet, `round: r` then every corner, `grow: d` moves
the outline out by `d`, or in when negative, and `frame: w` keeps a band
`w` wide inside it. Each shape's own transform, paint and animations are
dropped.

**Animation.** `animate r: 1; 5 / 2s ease-in-out infinite` adds an
`<animate>`: values before `/`, where a single value animates `to` it,
and timing after, read like the CSS `animation` shorthand.
`animate transform: rotate 0; 90` makes an `<animateTransform>` whose
first word is the `type`. `draw: 2s` draws a shape's stroke along its
length. Timing words map as below; others are dropped and reported:

| Timing word                    | Becomes                                 |
| ------------------------------ | --------------------------------------- |
| first time, second time        | `dur`, `begin`                          |
| a whole number beside a duration | `repeatCount`; with no duration, `dur` |
| `infinite`                     | `repeatCount="indefinite"`              |
| easing keyword, `cubic-bezier` | `keySplines`; `linear` is the default   |
| `forwards`                     | `fill="freeze"`                         |
| `discrete`, `paced`, `step-end` | `calcMode`, `step-end` as `discrete`   |

**`@svg-filter`** builds a filter from short commands. Inside `@svg`
it is a block value, `filter: @svg-filter(blur: 4)`, and works in
Safari, which ignores CSS `filter: blur(4px)` on SVG elements.

```css
filter: @svg-filter(
  region: 20%;
  frequency: .003 .008; scale: 80; octave: 10; seed: @r(1000);
  channels { g: g - .5r; b: 2b + .2; }
);
```

- **Commands.** `frequency` (one or two values), `octave` and `seed`
  make turbulence, and `scale` displaces by it; `blur`, `erode` and
  `dilate` add their primitive. Adjacent commands form a group, emitted
  as dilation, erosion, blur, turbulence, then displacement; any other
  attribute or a block starts a new group. `scale` displaces the last
  primitive emitted before its turbulence, or `SourceGraphic` if there
  is none. `scale`, `octave` or `seed` without `frequency` is dropped
  and reported.
- **`region`** is `x [y] / width [height]`. One percentage grows every
  side: `20%` is `-20% -20% / 140% 140%`, the default once any command
  is used. `x`, `y`, `width` and `height` attributes override their
  part.
- **`channels { … }`** becomes an `feColorMatrix`. Each output channel
  that changes, `r`, `g`, `b` or `a`, is an `an+b` sum of input channels
  and constants, such as `g - .5r` or `2b + .2`. All read the original
  input, so `r: b; b: r` swaps red and blue. Any other value is reported
  and leaves the channel unchanged; other rows are attributes.
- **Legacy forms**, `@svg-filter(.003, 80, 10)` and `blur=5px`, keep
  the old graph, where displacement always reads `SourceGraphic`.

**`@arc(r: 40; from: 0; to: 120; at: 50 50)`** is the path data of an
arc, `L x y A …`, for `d:`. `r` is one or two radii and `at` the center.
The short form lists the radii and center, then the angles:
`@arc(40 at 50 50, 0 to 120)`; `to 90` alone starts at `0`, and no
angles at all is a full circle. Angles are degrees clockwise from three
o'clock, as in SVG's `rotate()`, and accept `deg`, `rad`, `grad` and
`turn`; `from` defaults to `0`, `to` to `360`, and a full turn or more
draws the whole circle. The arc continues the current path; at the start
of `d:` or `path()`, or after a bare `M`, its first `L` becomes an `M`.
So `@arc(r: 40; to: 90) L 0 0 Z`, back to the center, is a pie slice,
and `@arc(…) M @arc(…)` two separate arcs.

## 2. Shapes

`@shape` draws 2D outlines for `clip-path` or `@svg`, and `@plot`,
`@tile` and `@svg-polygon` read the same body. `@scene` draws a 3D
model as an image.

|            | `@shape`                                                                 | `@scene`                                                                 |
|------------|--------------------------------------------------------------------------|--------------------------------------------------------------------------|
| Shapes     | the presets, `circle`, `square`, `star 6 .3`, `heart`, …; `shape` with `r`, `x`, `y`, `t` and `points`; `polygon { points: x y, … }`; a body in parentheses | `sphere { r }`, `ellipsoid { r: x y z }`, `box { size }`, `cylinder { r; height }`, `cone { r: r1 r2; height }`, `torus { r: R r }`, `capsule { from; to; r }`, `polygon { points; depth }` or `polygon { body; depth }`, `lathe { points }` or `lathe { body }`, `plane`, `sdf { d }`; a body in parentheses, the union of its shapes, taking a count and a block as a name does |
| Steps      | `move: x y`, `rotate`, `scale: x [y]`, `mirror`, `grow`, `frame`         | the same in 3D, `rotate: [axis] angle`, and `repeat`, `place`, `twist`   |
| Attributes | `round`, `smooth`, `fill-rule`, `unit`, `direction`, `seed`, `turn`      | `round` on `box`, `cylinder` and `polygon`, `smooth`, `fill`, `shine`    |
| Groups     | `union`, `subtract`, `intersect`, `exclude`                              | `union`, `subtract`, `intersect`                                         |
| Space      | lengths in units where the box is 2 across, `0 0` at its center         | the shorter side shows 1 unit around the origin, and the camera backs off to fit a bigger model |

**Rows** are commands, attributes of their shape, or, for any other
name, variables that the rows and shapes of their block read:
`k: .3; sphere { r: k }`. Unknown shapes and `#id`s are reported, and so
are names nothing in the body reads, such as a misspelled attribute.

**Steps**, `move`, `rotate`, `scale`, `mirror`, `grow` and `frame`, run
in the order written, and one written twice runs twice:
`scale: .5; move: .5 0` halves the shape, then moves it a quarter of the
box right, and a `rotate` after `move` turns it around the center. A
preset's own steps come first. Other rows are attributes; the last one
wins. `y` points up, and `rotate` turns counterclockwise in degrees
(`.25turn` is 90), but a call such as `sin(90deg)` takes radians.
`mirror: x y` keeps the shape and its copies with `x`, `y` or both
negated as one shape. A `-` before a name negates each part of its
value, and only the angle of a `rotate`: `-move: .5 0`, `-rotate: y 30`;
not on `fill` or `fill-rule`.

**Match blocks** set rows only where a test holds, as in `@paint`:
`sphere*6 { r: .1; match(n > 3) { r: .2 } }`, or with arms,
`match { n == 1 { … } else { … } }`. Where the test fails, a row keeps
the value its name was set to earlier in the same body, so it needs one;
a `move`, `rotate`, `scale`, `grow` or `twist` needs none, and does
nothing there. The test runs once for all the rows of its block, and
shapes stay out.

**Groups.** `union`, `subtract` and `intersect` join whole shapes;
`subtract` takes the rest from the first, so `subtract { circle; circle
{ scale: .9; move: .45 .135 } }` is a crescent. `exclude` keeps what an
odd number of the shapes cover; `@scene` has none, since there it would
look like `union`. `smooth: r` rounds every place two shapes meet with a
curve of radius `r`. A group's own rows apply to the joined shapes. A
group name before a shape holds it, as `g circle` does in `@svg`:
`exclude circle*8 { … }` is `exclude { circle*8 { … } }`.

**Names.** `name#id` keeps a shape or group for later instead of
drawing it; `#id` draws it with the rows given there added, an
attribute replacing its own and a command running after its own:
`circle#hole { scale: .2 } subtract { circle; #hole { move: .5 0 } }`.
A name may be used before it is given, and the last one given wins.

**Copies.** `name*N` or `name*XxY` repeats a shape or group. Each copy
sees `n` from 1, `N`, and `nx`, `ny` across the grid, and runs its `@`
functions anew: `circle*6 { scale: .2; move: 0 -.6; rotate: n * 60 }`
rings the center.

**Text and paths.** A `text:` row is its text, traced in the browser,
as the outline, in the `font:` style, weight and family:
`@plot.hex(text: A; font: 900 serif)`. A `path:` row is SVG path data
as the outline: `@shape(path: M12 2 L22 22 H2 Z)`. Both are fitted to
the box by their ink, except in a `lathe`, where a path keeps its own
`x = 0` as the axis and text starts at it. A size in `em` sets text by
the font instead, with 1em as the box: in `font: 900 1em serif` every
text is the same size, centered on its width, on one baseline.

### @shape

The `@shape:` directive takes a preset name and emits it as `clip-path`.
The `@shape(…)` function takes a preset or a body, where a bare name
first at the top is the preset: `@shape(heart; scale: .5)`.

**Outlines.** `r`, `x` and `y` are expressions in the angle `t` (in
`@scene` and `@paint`, `t` is the time), evaluated at `points` points
around the circle: by default 180 if they read `t` or `random()`, else
3. They also see the point index `i` from 1, `seq(a, b, …)`, which
cycles through its arguments point by point, and `range(a, b)`, which
runs from the smaller to the larger across the contour. `points` may
instead list the corners as `x y` pairs: `points: 0 1, 1 -1, -1 -1` is a
triangle, as is `polygon { points: … }`.

**Values.** `points`, `rotate`, `round`, `frame`, `turn` and each part
of `move` and `scale` read like variables: a unit drops (`20px` is 20)
and `points: 4n` is worked out, the fraction cut off.

**Contour lists.** A `,` in `points`, `r`, `t`, `x`, `y`, `rotate` or
`grow` draws one contour per item, the way `background` takes layers:
shorter lists repeat, `t` and `i` restart in each contour, and
`points: 0` leaves one out, except the first. Under `fill-rule: evenodd`
inner contours cut holes, so `points: 120, 60; r: 1, .5` is a ring.
`frame` and `grow` treat each contour as a shape of its own.

**Stored bodies.** A body in parentheses reads as commands at the top,
and as one shape inside a group, so one kept in a custom property is
reused with `$name`: given `--gear: (points: 4n; r: 1, .5)`,
`@shape($gear; n: 6)` adds to or overrides it, in `@plot`, `@tile` and
`@svg-polygon` too.

**Group outlines** are cut where they cross, so a cut that reaches
past the shape leaves nothing there, where `fill-rule: evenodd` would
fill. A body with a group draws only the group, not its own `r`, `x`,
`y`, `t` or preset. `points` at the top then spreads that many points
over the outlines by length, a list giving each outline its own count,
so groups with the same counts morph in `@keyframes`; without it the
count follows the cuts.

**`round`, `grow`, `frame`.** `round: r` turns every corner into a
curve of radius `r` as far as the sides allow, before the steps run.
`grow: d` pushes the outline out by `d` and `frame: w` keeps a band
`w` wide inside it, both exactly, on the shape as it is at that step:
corners the outline turns away from come out round, and a group's
holes shrink as it grows. A frame's inner outlines take as many points
as the outline, so frames of different widths morph in `@keyframes`.
`grow` may also be an expression in `t`, which then runs from 0 to 2π
by length along the outline; the ends are made to meet, each point
moves along the normal, and sharp corners come out beveled.

**`@plot` and `@tile`.** `@plot` spreads its cells along the outline,
over the contours by length, and reads only the points, ignoring
`fill-rule`, `frame`, `round` and `grow`. `@tile`, `@plot.scatter`,
`@plot.hex`, `@plot.grid` and `@plot.penrose` fill the region and leave
its holes empty.

**Inside `@svg`** `@shape`, `@plot` and `@tile` give plain numbers in
the shape's own units, the box 2 across with `0 0` at its center, but
`y` down as in SVG, so the outline looks as it does in `clip-path`; the
doodle's aspect is ignored, and so is `unit` except in `@plot`. `@shape`
gives path data, one subpath per outline (`fill-rule: evenodd` cuts the
holes), which `points:` also takes. A copy of an element gets the next
piece of `@tile` as path data, with `@tile.xy` its center. `@plot` gives
the next point as `x y`, as `@Plot` does anywhere:
`circle*3 { cx, cy: @plot(r: .5) }`, but with `points:` every copy gets
the whole list. Place them with `viewBox: -1 -1 2 2` or a `transform`.

**Noise.** `@R.t(from, to)` writes a closed noise curve in `t` for one
cell, as in `r: @R.t(.8, 1)`, following the doodle's seed or the
`seed` command.

### Tiles

`@tile(…)` and the filling `@plot` variants read the body as the
region to fill (`square` by default for `@tile`), along with these
commands. Here `points` counts what comes out, not the corners.

| Command         | Kinds                                   | Value                                                          |
|-----------------|-----------------------------------------|----------------------------------------------------------------|
| `points`        | all                                     | at most this many pieces, or points for `delaunay`; a `@plot` variant returns its points as one list, which `@place` reads one point per cell |
| `seed`          | all                                     | the seed, the doodle's by default                              |
| `aspect`        | all                                     | the element's width over its height, `2` or `16 / 9`           |
| `gap`           | every `@tile` kind                      | space between pieces, a number in percent of the element's shorter side: 3px on a 600px doodle is `.5` or `3 / 6` |
| `density`       | `slice`, `voronoi`, `delaunay`, scatter | where pieces are smaller, an expression in `x`, `y` and `d`    |
| `relax`         | `voronoi`, `delaunay`, scatter          | rounds that even out the points, 0 to 50, default 10           |
| `spread`        | `slice`                                 | how far a cut may tilt, in degrees                             |
| `bound`         | `voronoi` without `op` or `star`        | `box`, the default, lets the pieces fill the box; `shape` cuts them at the region's outline before `gap` and `round` |
| `round`         | every `@tile` kind but `circle`         | corner radius, in the units where the box is 2 across          |
| `jitter`        | `grid`, `hex`, `triangle`, `cube`, `penrose` | moves each corner by up to that part of a piece           |
| `shift`         | `grid`                                  | `a [b]`, slides every other row by `a`, or column by `b`       |
| `edge`, `slide` | `@tile` `grid`, `hex`, `triangle`       | bend each edge across and along itself, expressions in `t`, `e`, `x`, `y` and `random()`; `edge` is ignored with `op` or `star` |
| `pair`          | `grid` without `shift`, `hex`           | `turn` pairs edges by a turn about a corner, so every piece is one shape turned by its kind |
| `op`            | `grid`, `hex`, `triangle`, `cube`, `penrose`, `voronoi` | Conway's operators, one letter per step, right to left: `d a t k e b s`, and `g j m o` for `ds da kda de`; up to five steps |
| `star`          | the same as `op`                        | after `op`, turns every piece into a Hankin star: lines leave each side's middle at this angle, 0 to 90 degrees |
| `size`          | `circle`                                | the largest radius where a circle is centered, in average radii, an expression in `x`, `y` and `d`; by default 1.5 with a rare few larger |

In `density` and `size`, `d` is how far the point is from the region's
outline, holes included, where 1 is half the element's shorter side:
`size: .2 + d * 6` packs small circles against the outline. A variable
named `d` in the body takes its place.

The kinds, chosen as a variant like `@tile.hex(…)`, are `slice` (the
default), `voronoi`, `delaunay`, `grid`, `hex`, `triangle`, `cube`,
`penrose` and `circle`. A cell with a piece reads its center as
`@tile.x` and `@tile.y`, or `@tile.xy` for `x y`, its kind as `@tile.k`,
and as `@tile.r` the radius of the largest circle about the center that
fits in the piece, in percent of the element's shorter side. At the top
level a rule may read these before the rule that makes the piece. A rule
that makes a piece, in any property, sets `@place: center` and
`@size: 100%` unless the doodle sets them, so every cell covers the
doodle until its piece cuts it. `@place: @tile.circle(…)` makes the
piece and places the cell at its center, hiding a cell without one. A
piece that `op` or `star` makes from a piece keeps its kind; pieces made
at the corners take the kind after the highest, and those made along the
sides by `e`, `b` and `s` the one after that. `d` makes every piece kind
1. A piece stops at the element's edge, so a `border-shape` outline
meets the fill; its center, kind and radius stay the whole tile's.

`@plot.hex(…)`, `@plot.grid(…)` and `@plot.penrose(…)` give points,
one per cell like `@plot.scatter(…)`: the centers of that lattice's
pieces inside the region, clear of its outline, so a `k×k` grid in a
`square` lands on the cell centers. A cell past them gets no point,
and `@place` hides it. `jitter`, `shift`, `op` and `star` move the
points, `@plot.hex(…; op: d)` a honeycomb; `gap`, `round` and `edge`
change nothing. Penrose points are unevenly spaced, so they read best
with a few hundred cells.

### @scene

The model is raymarched in WebGL into an image, like `@paint`, and
its values use the same math: `p` is the point in the shape's own
space, `t` the time in seconds, and `random()` differs from copy to
copy.

**Fill** is a color, or an expression in `p` that gives one. Shapes in
a group take its fill unless they have their own, and shapes joined
with `smooth` blend their colors. Without `smooth`, each part of the
surface has the color of the shape that makes it: in an `intersect` of
`plane`s each face keeps its own fill, and the hollow of a `subtract`
has the color of the shape cut away. `fill` also sees `normal`, the
surface normal as the camera sees it (x right, y up, z toward the
camera), so `1 - normal.z` is bright at the edges, and `dist`, how far
the point is from the eye, so `mix(c, #eee, smoothstep(5, 40, dist))`
fades it into fog, and `pos`, where it is on the picture, as in
`@paint`, so `noise(pos * 500)` is grain that stays put as the model
turns.

**Shapes.** `round` keeps the outer size of a `box`, `cylinder` or
`polygon`, while `grow` makes any shape bigger. `repeat: x y z`
repeats it that far apart along each axis (0 for none, one value for
all three), and
`twist: a` turns it `a` degrees per unit up `y`. `sdf { d: … }` takes
a distance written in `p`; far from the shape it should still grow as
the distance does, since the scene's bounds are found from it, and one
that does not can cut off the other shapes. `polygon` takes `points`,
or a `@shape` body as its outline, holes and all:
`polygon { heart; depth: .2 }`. The box is 2 scene units across, so a
`path` or `text`, fitted to it, is 2 units on its longer side: scale
it to match the other shapes.
Rows inside the body move the outline in 2D and the polygon's own rows
move it in 3D, except `points: n`, which resamples the outline.
`lathe` turns the right half of the same outline, where `x` is 0 or
more, around `y`: `lathe { vase }` is a vase. An outline reads the `n`
of its own polygon's or lathe's copies:
`lathe*3 { circle { r: .1n } }` gives three sizes.

**Scattering.** `place: x z, …` draws a shape or group once at each
point of a list, on the ground, such as
`place: @plot.scatter(circle; points: 30; scale: 2)`, where `scale`
sets how far they spread. Rows before `place` run for each copy and
read `place`, the copy's point as `(x, 0, z)`; rows after it run once
for them all. `random()` differs from copy to copy, and `skip: test`
leaves out the copies where the test holds. Keep each copy within
about half the spacing of its point, or parts of it go missing. With
`repeat`, `place` is the center of the copy's cell and `skip` works
the same way, but a ray crosses skipped cells by the distance to the
other shapes, so it needs a ground or another shape nearby.

**Camera.** At the top, `view: turn tilt` turns the camera around `y`
and tilts it, in degrees, and `perspective: d` sets its distance, 2 by
default or `none` for a parallel view. The shorter side shows 1 unit
around the origin, and the camera backs off and recenters to fit a
bigger model, a moving one over its first 2π seconds, so it holds still
while the model or view moves: `view: 30t` spins it in place. `zoom: k`
then scales the view about its center. `orbit: turn tilt` lets the
pointer turn the view too, half a turn across the drawing's shorter
side, and tilt it as far as straight down or up; `orbit: turn` only
turns it. It starts from the same view as without `orbit` and turns
around the middle of the model, so a turned view may run past the edges.
With `zoom` in the list, a trackpad pinch or the wheel with ctrl or ⌘
held scales the view too, from half to eight times; the wheel alone
still scrolls the page. An animated scene, or one with `orbit`, draws
best in `@content`.

`eye: x y z` puts the camera at a point instead, facing `look: x y z`,
the origin by default, so it can stand inside the model. It does not fit
then: `perspective: d` is the lens, long at 2 and wide at .5, and `view`
turns the model in front of the camera. `eye` and `look` are in the
fitted camera's axes, which `light`, `normal` and `ray` keep, so
`normal.z` no longer faces the eye.

**Light.** `light: x y z` points toward the light the way `normal` does,
so the light turns with the camera; it is `.6 .8 .5` by default. A color
after the direction tints it, and a number sets the strength of a white
one: `light: -1 1 .5 #ffe2b8`. A list adds lights, and `light: none`
leaves `fill` as the final color. `fill` sees `sun`, the way toward the
first light in the axes of `normal`, so `dot(normal, sun)` is how
squarely a face meets it, and it moves with the `light` row. `shine: s`
adds each light's highlight on top of the lit fill, in its color and,
with `shadow`, gone where a shape blocks it: `.3` is a broad sheen, `1`
a small sharp polish. Like `fill`, shapes in a group take its shine
unless they have their own. `shadow: s`, from 0 to 1, darkens the light
that shapes block, with soft edges, and the places where shapes crowd
each other. A second value is how wide the light is, in degrees, 5.7 by
default: `shadow: 1 .5` is the sun, and a width of `0` leaves hard
edges. How far shadows and crowding reach follows the model's size,
which leaves out a `plane`, so a ground made as a wide `box` widens
them. A model without bounds, such as one on an `sdf` ground, takes its
size from the distance between `eye` and `look`, or 1 without `eye`,
which also sets how far it is drawn.

`ambient: sky ground` is the light from all around: a surface facing
up gets `sky`, one facing down `ground`, so unlike `light` it stays
put when the camera tilts, and one value fades to a fifth of itself
facing down. It is `.3` by default; `ambient: 0` leaves only the
lights, and colors tint the shade: `ambient: #6b7a99 #3a2a1a`.

A fill that reads `light` lights itself: `light` is how much light
reaches the point, shadows included, from the ambient alone in full
shade, about .25 facing down to .55 facing up by default and 0 with
`ambient: 0`, to 1 facing a white light, and the scene leaves that fill
as it is. Under white light `fill: #c3a066 * light` looks the same as
`fill: #c3a066`, and `fill: mix(#5e6472, #e9d8a6, floor(light * 4) / 4)`
paints in four steps. With `light: none` it reads 1.

**Sky.** `sky: c` paints where the rays miss the model and under its
soft edges, so the picture is no longer see-through. It reads `ray`,
the way the pixel looks, in the axes `normal` and `light` use, `pos`,
and the rows at the top of the body:
`sky: mix(#f2c29a, #6c5c98, smoothstep(0, .3, ray.y))` darkens up from
the horizon, and `dot(ray, sun)` peaks at the light. A fill reads
`ray` too, for a glow around that light on the shapes, and `sky`, the
sky's color behind the point.

**Finish.** `finish: c` runs last, on every pixel of the shapes and
the sky, and reads `color`, the picture so far, with `sky`, `dist`,
`pos`, `ray`, `sun` and the rows at the top of the body; on the sky
`dist` is 0, so what it does by distance leaves the sky alone.
`finish: mix(color, sky, smoothstep(20, 80, dist))` fades the shapes
into the sky, and `finish: color + .05 * noise(pos * 500)` puts one
grain over the whole picture. Only `finish` reads `color`.

## 3. Paint

**Blocks.** A `match` block runs where its test holds. `match { … }`
holds arms, each a test and a body, and runs the first whose test
holds, or a last `else { … }` arm when none does. Blocks nest, each
with its own scope. In a value, `match(t1: v1, t2: v2, …, else: v)`
gives the value after the first test that holds, else `v`.

**`k*n { … }`** runs its body `n` times, with `k` counting from 1 to
`n`, like `i` and `n` elsewhere. `n` is a whole number, or a name
declared as one and never changed: `n: 72; k*n { y: k / n; }`.
`k*0-9 { … }` counts `k` from 0 to 9, or down with `k*9-0`. Heads side
by side nest, the first outermost: `i*3 j*3 { … }` is
`i*3 { j*3 { … } }`. `stop: test` ends the innermost loop at the line
where it is written, once the test holds: last in the body it checks
after each step, and inside a `match` block only where the block runs.
Tests join with `and` and `or`: `stop: n > 30 and b > 30`.
`repeat(n as k, test, …)` is the older form: `k` counts from 0, and it
checks its tests after the body and ends once all of them hold. Counts
over 1024, nested products over 65536 and invalid counts skip the block.
`shape`, `size`, a mark's `place`, `grid` and `marks` are not allowed
inside it, and a `fill` inside it paints over the one from the step
before.

**Output.** `fill` is a CSS color, an expression, or a list whose
channels add up to three or four (`x / X, y / Y, .5`, `red, .5`). A
later `fill` paints over the earlier one, so `fill: red, .5` tints it.
After the body the cell is masked by `shape`: `circle`, `square` or
`diamond`, each `size` wide, `none`, or a signed distance, below 0
inside: `shape: polygon(du, dv, .4, 6)`. Setting only `size` masks with
a square.

**Marks.** `marks` in place of `grid` draws each cell as a mark instead
of in its square: `marks: 1000` is one row of a thousand, and
`marks: 320x320` is 320 rows of 320. A body that sets `place` outside a
loop draws its `grid` as marks too. The body runs once per cell, at its
center (`du` and `dv` are 0), rather than once per pixel, so a loop that
finds a point stays cheap. `place` puts the mark at a point in `pos`
units and reads as one, the cell's center until set: `place: pos` leaves
it there. `size` is the mark's width in `pos` units, the cell's shorter
side until set, so `2px` is two pixels; a mark thinner than a screen
pixel is drawn one wide and fainter by the area it lacks, so on every
screen a `.5px` line is half as dark as a `1px` one and a `.5px` dot a
quarter. Each mark has one color and `shape` is `circle`, `square` or
`diamond`. Later cells paint over earlier ones, in the order of `i`.

```css
@paint(
  marks: 320x320;
  c: y - 1;
  u, v, w: 0, 0, 0;
  k*320 {
    u: sin(c + v) + sin(c * turn / 235 + w);
    v: cos(c + v) + cos(c * turn / 235 + w);
    w: u + .47t;
    stop: k >= x;
  }
  place: .22vec2(u, -v);
  size: 2px;
  fill: vec3(c, x - 1, 320 - (c + x - 1) / 2) / 255;
)
```

Two points draw the mark as a stroke from one to the other, `size` wide,
with `shape` for its ends: `place: p, p + .02vec2(cos(a), sin(a))`. Both
read `place` as it was before, and `place` reads as the first point
after. `place: p, next` draws it to the first point of the next cell in
the row, so a row is one line through its cells: the joints are mitred,
nothing overlaps, and the width and color run from each cell's `size`
and `fill` to the next one's. The row's last cell ends the line and
draws nothing itself, and the line's ends are cut flat, whatever the
`shape`. In `marks: 7x900` a row is a blade of grass, its seven cells
points along it at `(x - 1) / (X - 1)`.

**Variables** are the cell variables of `@match` except `z` and `Z`,
plus the ones below. Points go up: `dy`, `dv`, `uv.y` and `pos.y` grow
upward, while `y` counts rows down from the top.

| Name       | Value                                                |
| ---------- | ---------------------------------------------------- |
| `du`, `dv` | position inside the cell, −0.5 to 0.5                |
| `uv`       | position in the whole image, 0 to 1                  |
| `pos`      | centered and aspect-correct                          |
| `mouse`    | the pointer over the doodle, in `pos` units          |
| `t`        | time in seconds; reading it animates the image       |
| `size`     | the current `size`; until set, `1`, or with marks the cell's shorter side |
| `px`       | one CSS pixel in `pos` units, so `2px` is two        |
| `deg`, `turn` | one degree and one turn in radians, as in `@scene`: `rotate(p, 45deg)` |

Without `grid` the image is one cell, so `du`, `dv`, `uv` and `pos`
address every pixel. An animated `@paint` in `@content` draws each
frame straight to a canvas; elsewhere it is re-encoded as an image
every frame, several times slower.

`mouse` is measured from the center of the element the image is drawn
on, so a `@paint` in each of the doodle's cells sees the pointer from
where it is: `length(pos - mouse)` is the distance to it.
It is `0` until the pointer moves over the doodle, and stays where it
was last. A `@paint` that reads it draws again as the pointer moves.

`var(--name)` is the number in the custom property of that element,
where `$name` writes the doodle's value in once. It is read again, and
the image drawn again without generating the doodle, when `--name` is
set in the doodle's `style` or its `class` changes:
`el.style.setProperty('--blur', .3)`. A `--name` set at the top of the
doodle is each cell's own and hides the element's, so give the default
in `:doodle { --blur: 0 }`. `@scene` reads `var()` the same way.

**Functions.** GLSL, plus `pick(k: …)`, `gradient(t, stop, …)`,
`random([p [, k]])`, `noise(p)`, `fbm(p)`, `voronoi(p)`, `hsl(h, s, l)`,
`rotate(p, a)`, `angle(p)`, `uv(p)`, `circle(p, r)`, `polygon(p, r, n)`,
`rect(p, size)`, `segment(p, a, b)`, `arc(p, r, a, b)`,
`union(a, b [, k])`, `intersect(a, b [, k])`, `subtract(a, b [, k])`,
`shape(d [, size])`, `stroke(d [, w])`, `escape([z,] c)` and
`dither(p)`. A point is one `vec2` or two floats: `fbm(p)`, `fbm(x, y)`.

- `hsl(h, s, l)` takes saturation and lightness from 0 to 1 and the hue
  as an angle, in radians or with `deg` and `turn`:
  `hsl(180deg, 1, .5)` is cyan. With `%`, as in `hsl(180 100% 50%)`, it
  is the CSS color.
- `rotate(p, a)` is the point `p` turned `a` radians counterclockwise, a
  point, not a matrix. `angle(p)` is the angle of `p` from the x axis,
  from −π to π. `uv(p)` is the point `p` in `uv` units, so `uv(pos)` is
  `uv` and `texture(texture_0, uv(rotate(pos, a)))` turns the texture.
- GLSL's `pow` is undefined for a negative base, so a whole number
  written as the exponent, after `^` or in `pow()`, keeps the sign as in
  `$()`, `(-2)^3` is −8, and any other power reads a base below 0 as 0:
  on the GPU `1 - y / Y` can land a hair below it.
- `escape` runs 96 steps with a bailout radius of 16.
- `circle(p, r)` and `rect(p, size)` are signed distances, below 0
  inside. `polygon(p, r, n)` is the regular polygon of `n` sides inside
  the circle of radius `r`, a corner up. `size` is the full width, a
  `vec2` or one float, or two numbers: `rect(p, w, h)`. A 3D `p` with a
  `vec3` size is a box, as in an `@scene` `sdf`:
  `rect(p, vec3(2, 1, 1))`. `segment(p, a, b)` is the distance to the
  segment from `a` to `b`.
- `arc(p, r, a, b)` is the distance to the arc of radius `r` about the
  origin between the angles `a` and `b`, in radians counterclockwise;
  a span of 2π or more is the whole circle.
- `union(a, b)`, `intersect(a, b)` and `subtract(a, b)` join two
  distances as the groups of `@scene` do, `subtract` taking `b` out of
  `a`. A third number rounds where they meet, as `smooth` does there.
- `shape(d)` is the inside of a distance field, where `d < 0`,
  antialiased over a pixel: `fill: red, shape(circle(pos, .3))`.
  `shape(d, size)` puts the edge at half of `size`, where the named
  shapes have it. The edge softens by how much `d` changes from one
  pixel to the next, so where `d` jumps, as at heights stepped by
  `floor()`, it smears down the jump; `1 - smoothstep(-px, px, d)` stays
  sharp there.
- `stroke(d, w)` is a line `w` wide along `d = 0`, measured on the
  screen wherever `d` is stretched, so `stroke(sin(30noise(4pos)), 1px)`
  draws even contour lines. Without `w` it is one screen pixel wide,
  thinner than `1px` on a dense screen. `@scene` has no `stroke()`.
- `random()` is a number from 0 to 1 that holds for the cell and the
  loop step and differs at each place it is written. `random(p, k)` is
  another number for the point `p`, 2D or 3D, at each `k`, and
  `random(vec2(x, y) + 1)` is the `random(vec2(x, y))` of the cell one
  step along both axes.
- `noise(p)` is smooth gradient noise from 0 to 1 for a 2D or 3D point,
  and `fbm(p)` six octaves of it in 2D.
- `random`, `noise`, `fbm` and `voronoi` follow the doodle's seed.
- `gradient(t, stop, …)` maps `t` onto stops written as in a CSS
  gradient, a color or number, then an optional number position after
  a space (`#f80 .5`). The value holds below the first stop and above
  the last. The first position defaults to 0 and the last to 1, missing
  ones spread evenly, and a position never goes back; a repeated
  position is a hard edge, antialiased over a pixel. Colors mix in
  oklab. `t` makes the kind: `uv.y` is linear, `length(pos)` radial,
  `fract(.25 - angle(pos) / turn)` conic from twelve o'clock, and a
  `fract()` repeats it:
  `fill: gradient(uv.y, #f99a53 .28, #006b50 .28, #00055f .83)`.
  `ramp()` is its older name.

**Textures.** A top-level `texture…` block holds a doodle rendered at
the image's size. It sees the cell's custom properties, its own
declarations winning, and a body of only `$name` draws the doodle
stored in `--name: @doodle(…)`, as `@doodle(…)` written in the block
draws its own, and a body of only `url(file)` is that image file. The
last block of a name wins.
`texture(name, p)` samples it at `p` from 0 to 1 as a `vec4`, wrapping
past the edges. Such a body can stand in for the name, as in
`texture(url(file), p)`, `texture($name, p)` or `texture(@doodle(…), p)`,
and the same one written twice is one texture. The doodle may have a
`@paint` of its own as a background, drawn once as a still image with 8
bits a channel: a field worked out once and read many times.

```css
@paint(
  texture_0 { background: linear-gradient(@r(360deg), @stripe(red, gold)); }
  r: length(pos);
  s: 3atan(pos.y, pos.x) + 8log(r) - 2t;
  fill: texture(texture_0, .5 + r * vec2(cos(s), sin(s)));
)
```

**User functions**, `--name(params): body`, work on values in
`@paint` and `@scene`. Each argument is one value, parenthesized
unless it is a name, a number or a color: with `--f(a): a * 2`,
`$f(x + 1)` reads `(x + 1) * 2`. A body of one expression is one value
too. A parameter reads bare, `p` as `$p`, and `p.xy` takes its
swizzle; it hides a built-in of its name. It stays as written where it
is called, `p(…)`, assigned, named by a loop or used as the
axis `x`, `y` or `z` of `rotate` and `mirror`, and in a `texture`
block's CSS. A body that assigns `result` gives a value:

```css
--noise2(p): {
  i: floor(p);
  f: fract(p);
  result: mix(random(i), random(i + vec2(1, 0)), f.x);
};
@content: @paint(fill: $noise2(uv * 8) * $noise2(uv * 3););
```

Its statements run before the statement that calls it, and the call
reads as the last `result` assigned, inside a `match` too once it has a
value before the block. In `@scene` a `match` block in such a body runs
as values, as one written in the scene does. Its parameters, assigned
names and loop names are its own for each call, so its `i` leaves the
body's `i` alone; a name reads the caller's until it is first assigned.
An argument other than a name, a number or a color is worked out once,
first. `p: p * 2` changes the copy; the caller's names stay as they
were. `result: a, b` gives two values: `c, s: $cloud(p)` sets `c` to the
first and `s` to the second, and anywhere else the call reads as the
first. Such a call cannot stand in a loop head or a `match` arm test,
but works in `stop:`. A body without `result` runs where it is called
and writes the caller's names, so a `stop` in it ends the caller's loop.
