# css-doodle Embedded Languages

This document describes the embedded languages of css-doodle: how their
bodies are read, and what they draw. Their grammar is in the
[Language Reference](grammar.md#9-embedded-languages), whose notation it
shares.

**Contents**

1. [SVG](#1-svg): `@svg`, [`@svg-filter`](#svg-filter), [`@arc`](#arc)
2. [Shapes](#2-shapes): [`@shape`](#shape),
   [`@svg-polygon`](#svg-polygon), [`@plot`](#plot), [`@tile`](#tile)
3. [Paint](#3-paint): `@paint`
4. [Scene](#4-scene): `@scene`

## 1. SVG

`@svg` draws an SVG from nested blocks. It is an image in `background`
or `mask`, and the element itself in `@content`. SVG markup works in
place of a body, `@svg(<svg>…</svg>)`. Elements that run or load code,
such as `script` and `iframe`, and `on…` attributes are dropped.

### Elements

- A block is an element and its rows are its attributes; `g circle` and
  `g > circle` both nest. Names are case-sensitive, as in SVG.
- Several elements share a body: `circle, rect { … }`.
- A bare name, `feMergeNode;`, is an empty element, except right after a
  row, where it continues the value: `values: 1; 2; 3`.
- Several names split a value at spaces or commas: `x, y: 1 2`.
- `#id` and `.class` set `id` and `class`; an `id:` row overrides `#id`,
  and `class:` adds to the classes.
- Rows beside an `svg { … }` block belong to it, and `svg` blocks merge,
  as do siblings of one name and `#id`.
- `content:` adds its text, markup included.
- `style: { … }` and `style fill: red` add to the `style` attribute.
- `style { … }` is a stylesheet for the image, and `style circle { … }`
  one rule of it.
- `viewBox` takes four numbers, one, `0 0 n n`, or two, `0 0 w h`, and
  `padding n` grows it.

### Copies

`*count` repeats an element by a number, a grid, `2x3`, or a range,
`1-3`. Inside, `@n` is the sequence value, with `@nx` and `@ny` on a
grid, and `$(…)` reads them bare: `circle*3 { r: $(n * 2) }`.

### Variables

`--name: value` sets a variable where it stands, once per copy. Blocks
don't scope it, and the latest value wins:
`circle*3 { --i: @n; r: $(i * 2) }` gives radii 2, 4 and 6.
`--c, fill: red` sets the variable and the attribute at once.

### Conditions

`@match(test) { … }` keeps its body only where the test holds: its
elements stay where the block stands, and its rows set the attributes of
the element around it. A body left out does not run.

### Block values

A block written as a value, `fill: linearGradient { … }`, gets a
generated id unless it has one, and reads as `url(#id)`, or `#id` for
`href`. Gradients, `pattern`, `filter`, `clipPath`, `mask`, `marker` and
`symbol` go into `<defs>`, with or without a `defs` prefix.

### Gradient stops

`stops: #dfe5d3, #f0ebd2 .22, #7f8f4c` adds a `<stop>` for each color,
the number after it the offset, placed as [`gradient()`](#functions)
places its stops. A `transparent` stop fades the colors beside it, as in
CSS.

### Joined shapes

`union`, `subtract`, `intersect` and `exclude` join their shapes into
one `path`, as the [groups](#groups) of `@shape` do. They take `path`,
`polygon`, `polyline`, `circle`, `ellipse`, `rect`, and a `g` as the
union of its shapes. The shapes' own transforms, paint and animations
are dropped. `smooth`, `round`, `grow` and `frame` each take a number
and work as in `@shape`.

### Animation

`animate r: 1; 5 / 2s ease-in-out infinite` adds an `<animate>`: values
before `/`, a single value animating `to` it, and timing after, read
like the CSS `animation` shorthand. `animate transform: rotate 0; 90`
makes an `<animateTransform>` of that `type`. `draw: 2s`, or `animate`
with no attribute, `animate: 2s`, draws a shape's stroke along its
length.

| Timing word                      | Becomes                                |
| -------------------------------- | -------------------------------------- |
| first time, second time          | `dur`, `begin`                         |
| a whole number beside a duration | `repeatCount`; with no duration, `dur` |
| `infinite`                       | `repeatCount="indefinite"`             |
| easing keyword, `cubic-bezier`   | `keySplines`; `linear` is the default  |
| `forwards`                       | `fill="freeze"`                        |
| `discrete`, `paced`, `step-end`  | `calcMode`, `step-end` as `discrete`   |

### @svg-filter

`@svg-filter` builds a filter from short commands, for `filter` or
`backdrop-filter`. Inside `@svg` it is a block value:
`filter: @svg-filter(blur: 4)`.

```css
filter: @svg-filter(
  region: 20%;
  frequency: .003 .008; scale: 80; octave: 10; seed: @r(1000);
  channels { g: g - .5r; b: 2b + .2; }
);
```

| Command                          | Effect                                     |
| -------------------------------- | ------------------------------------------ |
| `frequency: x [y]`               | makes turbulence, with `octave` and `seed`, the doodle's by default |
| `scale`                          | displaces by the turbulence                |
| `blur`, `erode`, `dilate`        | add their primitive                        |
| `region: x [y] / width [height]` | the filter region; one percentage grows every side, `20%` by default |
| `channels { … }`                 | an `feColorMatrix`                         |

- **Short form.** `@svg-filter(.02, 30)` takes the values of
  `frequency`, `scale`, `octave`, `seed`, `blur`, `erode` and `dilate`
  in that order, and `scale=30` names one.
- **Primitives.** SVG's own, `feGaussianBlur { … }`, may stand between
  the commands, and `<filter>` markup works in place of a body.
- **Order.** Adjacent commands form a group, emitted as dilation,
  erosion, blur, turbulence, then displacement; any other row or a block
  starts the next. `scale` displaces the last primitive before its
  turbulence, or `SourceGraphic`.
- **Channels.** Each output channel, `r`, `g`, `b` or `a`, is a sum of
  input channels and constants, all reading the original input:
  `r: b; b: r` swaps red and blue. A channel not set stays as it is.

### @arc

`@arc(r: 40; from: 0; to: 120; at: 50 50)` is the path data of an arc
for `d:`, `r` one or two radii and `at` the center, `0 0` by default; in
short, `@arc(40 at 50 50, 0 to 120)`.

- Angles are degrees, or take a unit, `.5turn`, clockwise from three
  o'clock, `0` to `360` by default. From a larger angle to a smaller the
  arc runs counterclockwise.
- The short form takes several ranges, `@arc(40, 0 to 90, 180 to 270)`,
  each a piece of its own.
- The arc continues the current path, its first `L` an `M` at the start,
  so `@arc(r: 40; to: 90) L 0 0 Z` is a pie slice.

## 2. Shapes

`@shape` draws 2D outlines for `clip-path` or `@svg`, and `@plot`,
`@tile` and `@svg-polygon` read the same body. The box is 2 across,
`0 0` at its center and `y` up. [`@scene`](#4-scene) builds its 3D model
from such a body too.

### Rows

A row is a step, an attribute of its shape, or a variable its block
reads: `k: .3; circle { r: k }`. Unknown shapes and names nothing reads
are reported.

**Steps** run in the order written, each on the shape so far, a preset's
own first: `scale: .5; move: .5 0` halves the shape, then moves it a
quarter of the box right. The parts of `move` and `scale` split at
spaces or commas, an operator keeping its operands, so `move: .5 -.25`
has two.

| Step            | Effect                                             |
| --------------- | -------------------------------------------------- |
| `move: x y`     | moves the shape                                    |
| `rotate: angle` | turns it counterclockwise, in degrees              |
| `scale: x [y]`  | scales it                                          |
| `mirror: x y`   | keeps the shape and its copies with `x`, `y` or both negated as one shape |
| `grow: d`       | pushes the outline out by `d`, or in when negative |
| `frame: w`      | keeps a band `w` wide inside the outline           |

**Attributes** are the other rows, the last one winning: `round`,
`smooth`, `fill-rule`, `unit`, `seed` and `turn`.

**Several names** split a value as `move` does: `x, y: cos(t) sin(t)`.

**Signs and angles.** A `-` before a name negates its value:
`-move: .5 0`. `rotate` takes degrees or `.25turn`, though a call such
as `sin(90deg)` takes radians.

### Match blocks

`match` sets rows where a test holds, as in `@paint`:
`circle*6 { r: .1; match(n > 3) { r: .2 } }`. Elsewhere a row keeps the
value set earlier in the same body, so it needs one; `move`, `rotate`,
`scale` and `grow` need none. The body holds rows and `match` blocks
only.

### Groups

A group joins whole shapes, and its own rows apply to the joined shape.

- `union` joins all of its shapes, and `intersect` keeps what they
  share. Shapes side by side with no group around them are a `union`.
- `subtract` takes the rest from the first:
  `subtract { circle; circle { scale: .9; move: .45 .135 } }` is a
  crescent.
- `exclude` keeps what an odd number of shapes cover.
- `smooth: r` rounds where shapes meet with a curve of radius `r`.
- A group name before a shape holds it: `exclude circle*8 { … }` ≡
  `exclude { circle*8 { … } }`.

### Reuse

**Named shapes.** `name#id` keeps a shape or group instead of drawing
it. `#id` draws it with the rows given there added, an attribute
replacing its own, a step running after its own:

```css
circle#hole { scale: .2 }
subtract { circle; #hole { move: .5 0 } }
```

The id goes right after the name, before or after a count; a space
before `#` starts a new shape.

**Functions.** A [function](grammar.md#function-definitions) call pastes
its body, so a function meant as one shape wraps it in parentheses. It
then takes a count and a block as a name does:

```text
--dot(r): (circle { r: $r; move: 0 .5 })
$dot(.1)*4 { rotate: n * 90 }
              ≡  union*4 { circle { r: .1; move: 0 .5 } rotate: n * 90 }
```

**Stored bodies.** A custom property holding a body in parentheses works
the same way. As the start of a body, `$name` lets later rows add to it
or override it: `--gear: (points: 4n; r: 1, .5)` and
`@shape($gear; n: 6)`.

### Copies

`name*N` or `name*XxY` repeats a shape or group. Each copy sees `n` from
1, `N`, and `nx`, `ny` across the grid, and runs its `@` functions anew:
`circle*6 { scale: .2; move: 0 -.6; rotate: n * 60 }` rings the center.

### Text and paths

`text:` is its text, traced in the `font:` style, weight and family;
`path:` is SVG path data. Both fit the box by their ink,
`@plot.hex(text: A; font: 900 serif)`,
`@shape(path: M12 2 L22 22 H2 Z)`. A size in `em` sets text by the font
instead, 1em the box. A quoted `text:` keeps its commas, `;` and
parentheses.

### @shape

The `@shape:` directive takes a preset or `none`. The `@shape(…)`
function takes a body, where a bare name first is the preset:
`@shape(heart; scale: .5)`.

#### Presets

`circle`, `square`, `triangle`, `pentagon`, `hexagon`, `octagon`,
`heart`, `drop`, `fish`, `vase` and `windmill` stand alone. The others
take a number, held to its range, as in `star 6 .3`:

| Preset                         | Number                         | Range             | Default    |
| ------------------------------ | ------------------------------ | ----------------- | ---------- |
| `star`                         | points, then inner radius      | 3 to 10, .05 to 1 | `5 .38`    |
| `clover`, `hypocycloid`, `bud` | count                          | 3 to 10           | `3`        |
| `cloud`                        | count                          | 1 to 10           | `3`        |
| `squircle`                     | exponent, higher being squarer | .2 to 20          | `4`        |
| `cross`, `leaf`                | width                          | .05 to 1          | `.3`, `.5` |

#### Outlines

`polygon` takes `points`; `shape` takes these rows, as does the body of
`@shape()` itself, which alone takes `unit`:

| Row           | Value                                                      |
| ------------- | ---------------------------------------------------------- |
| `r`           | the distance from the center, 1 by default, an expression in the angle `t`, 0 to 2π |
| `x`, `y`      | the point itself in place of `r`, `cos(t)` and `sin(t)` by default |
| `t`           | an expression that replaces the angle, `t: t / 2`          |
| `points`      | the number of points around the circle, 180 by default if `r`, `x` or `y` reads `t` or `random()`, else 3, and 3600 at most; or a list of corners, `0 1, 1 -1, -1 -1` for a triangle |
| `turn`        | how many times the points go around, 1 by default: `points: 5; turn: 2` is a pentagram |
| `unit`        | the unit of the points: see below                          |
| `seed`        | the draw of `random()` and `@R.t`, the doodle's by default |

The expressions also see the point index `i` from 1, `seq(a, b, …)`,
cycling through its arguments point by point, and `range(a, b)`, running
across the contour.

**Units.** The points come out as percentages of the box. With another
`unit`, or one in `r`, `r: 10px`, they come out as lengths from `0 0`,
and with `unit: none` as plain numbers.

**Contours.** A `,` in `points`, `r`, `t`, `x`, `y`, `rotate` or `grow`
draws one contour per item, shorter lists repeating. Under
`fill-rule: evenodd` inner contours cut holes:
`points: 120, 60; r: 1, .5` is a ring.

**Rounding.** `round: r` turns every corner into a curve of radius `r`,
as far as the sides allow.

**Uneven growth.** `grow` may be an expression in `t`, which then runs
from 0 to 2π along the outline.

**Group outlines** are cut where they cross, and a body with a group
draws only the group, of up to 64 shapes, copies counted. `points` at
the top then spreads that many points over the outlines by length, so
groups with the same count morph in `@keyframes`.

**Noise.** `@R.t(from, to)` writes a closed noise curve in `t`:
`r: @R.t(.8, 1)`.

**Result.** `@shape` gives a `polygon()`, or a smooth `shape()` for
corners with `round` and for expressions without `points`, unless
`grow`, `frame` or `mirror` changes the outline. `@shape(circle)` alone
is an `ellipse()`. CSS animates between two results of the same kind
with the same number of points.

### @svg-polygon

`@svg-polygon(star; stroke-width: .05)` draws the outline as an SVG
image, so it can have a stroke. It takes the rows of `@shape` but
`frame`, and these, in units of the box:

| Row            | Value                                                 |
| -------------- | ----------------------------------------------------- |
| `stroke`       | `currentColor` by default, which is black in an image |
| `stroke-width` | `.01` by default                                      |
| `fill`         | `none` by default                                     |
| `padding`      | the space around the box, half of `stroke-width` by default |

Other rows that start with `stroke`, `fill`, `clip`, `marker`, `mask`,
`animate` or `draw` go to the element as in `@svg`.

### @plot

`@plot` spreads its cells along the outline, reading only its points.

- Each cell takes the next point, as does each step of an `@m` or copy
  in `@svg` around the call.
- `points: n` gives `n` points at once, a list for `@place`, `points` in
  `@svg` or `place` in `@scene`.
- `@Plot` gives plain numbers in place of percentages, `0 0` at the
  center and `y` down.

`@place: @plot(…)` also turns each cell to point away from the shape's
center:

| `dir`        | Direction of each cell                       |
| ------------ | -------------------------------------------- |
| `auto`       | away from the center, the default            |
| `reverse`    | toward the center                            |
| `auto 90deg` | away from the center, with an angle added    |
| an angle     | the same for every cell, upright at `-90deg` |

**Filling kinds.** `@plot.scatter`, `@plot.hex`, `@plot.grid` and
`@plot.penrose` fill the region instead, a circle by default, and leave
its holes empty, one point per cell. `scatter` spreads random points,
and the others give the centers of that lattice's pieces, which
`jitter`, `shift`, `op` and `star` move. Their commands are those of
[`@tile`](#tile). They turn their cells only when `dir` is set, and with
`points` none turn.

### @tile

`@tile(…)` fills a region with pieces, one per cell. The body is the
region, `square` by default, and a variant chooses the kind of piece,
`@tile.hex(…)`:

| Kind       | Pieces                                             | `@tile.k`                            |
| ---------- | -------------------------------------------------- | ------------------------------------ |
| `slice`    | the box cut by straight lines, the default         | 1                                    |
| `voronoi`  | the areas around scattered points, filling the box | from 1, never the same as a neighbor |
| `delaunay` | triangles between scattered points                 | 1                                    |
| `grid`     | squares                                            | 1                                    |
| `hex`      | hexagons                                           | 1                                    |
| `triangle` | triangles                                          | 1 pointing down, 2 up                |
| `cube`     | hexagons split into three rhombs                   | 1 top, 2 left, 3 right               |
| `penrose`  | the rhombs of a Penrose tiling                     | 1 thin, 2 thick                      |
| `circle`   | packed circles, the largest first                  | 1                                    |

| Command         | Kinds                                                   | Value                                                    |
| --------------- | ------------------------------------------------------- | -------------------------------------------------------- |
| `points`        | all                                                     | at most this many pieces, or points for `delaunay`; from `@plot`, one list that `@place` reads a point per cell |
| `seed`          | all                                                     | the seed, the doodle's by default                        |
| `aspect`        | all                                                     | width over height, `2` or `16 / 9`                       |
| `gap`           | `@tile`                                                 | space between pieces, in percent of the shorter side; `-.3` by default, an overlap that hides the seams, and `0` for `circle` |
| `density`       | `slice`, `voronoi`, `delaunay`, scatter                 | where pieces are smaller, an expression in `x`, `y` and `d` |
| `relax`         | `voronoi`, `delaunay`, scatter                          | rounds that even out the points, 0 to 50, default 10     |
| `spread`        | `slice`                                                 | how far a cut may tilt, in degrees                       |
| `bound`         | `voronoi`                                               | `box`, the default, or `shape` to cut at the region's outline |
| `round`         | `@tile` but `circle`                                    | corner radius, the box 2 across                          |
| `jitter`        | `grid`, `hex`, `triangle`, `cube`, `penrose`            | moves each corner by up to that part of a piece          |
| `shift`         | `grid`                                                  | `a [b]`: slides every other row by `a`, or column by `b` |
| `edge`, `slide` | `@tile` `grid`, `hex`, `triangle`                       | bend each edge across and along itself, in `t`, `e`, `x`, `y`, `random()` |
| `pair`          | `grid`, `hex`                                           | `turn` pairs edges by a turn about a corner              |
| `op`            | `grid`, `hex`, `triangle`, `cube`, `penrose`, `voronoi` | Conway's operators right to left, `d a t k e b s`, and `g j m o` for `ds da kda de`; up to five |
| `star`          | as `op`                                                 | after `op`, a Hankin star at this angle, 0 to 90 degrees |
| `size`          | `circle`                                                | the largest radius at a point, in average radii, in `x`, `y` and `d` |

`d` is the distance from the region's outline, 1 being half the shorter
side: `size: .2 + d * 6` packs small circles against the outline.

**Edges.** In `edge` and `slide`, `t` runs from 0 to 2π along the edge,
`e` numbers its direction from 1, and `x`, `y` are its midpoint. They
have no effect with `op` or `star`.

**Operators.** `d` is dual, `a` ambo, `t` truncate, `k` kis, `e` expand,
`b` bevel and `s` snub. `g`, `j` and `o` count as two of the five, `m`
as three. Afterwards `@tile.k` is 1 for the original pieces, 2 for new
ones at their corners and 3 for those along their edges.

**Pieces.** A cell with a piece reads:

| Function                         | Value              |
| -------------------------------- | ------------------ |
| `@tile.x`, `@tile.y`, `@tile.xy` | the piece's center |
| `@tile.k`                        | its number in the table of kinds; with `pair`, that of its turn |
| `@tile.r`                        | the radius of the largest circle about the center inside it, in percent of the shorter side |

They are empty in a cell without a piece.

**Placement.** A rule that makes a piece sets `@place: center` and
`@size: 100%` unless the doodle sets them, and `transform-origin` to the
piece's center. `@place: @tile.circle(…)` places the cell at its piece's
center instead.

### Inside @svg

`@shape`, `@plot` and `@tile` give plain numbers inside `@svg`, the box
2 across, `0 0` at its center and `y` down. Place them with
`viewBox: -1 -1 2 2`. `@shape` gives path data, `@tile` the next piece's
path data for each copy, and `@plot` the next point as `x y`.

## 3. Paint

`@paint` runs its body for every pixel of an image, or once for each
mark, in WebGL. The image has the size of its element, or the one after
the name in pixels, `@paint800(…)` or `@paint800x400(…)`. In `@content`
it is a `<canvas>`.

### Rows

`grid`, `shape`, `size`, `fill`, `marks` and `place` are built in.
`grid: 16x9` divides the image into columns and rows, `grid: 20` into 20
of each, and the body reads the cell its pixel is in. Any other name is
a variable, typed by its first assignment: a number is a float, a color
a `vec3`, or a `vec4` with alpha. The cell variables, `pos` and `du`
among them, may be assigned too.

- `v.xz:` writes those channels.
- Several targets split the value at commas.
- `a+: x` is `a: a + (x)`, and `-`, `*` and `/` likewise.
- `match(test) { … }` runs its body where the test holds, and
  `match { test { … } else { … } }` that of the first test that does. A
  name first set inside stays inside.

### Expressions

Expressions use GLSL syntax and the operators of the
[Language Reference](grammar.md#operators), `^` and `**` being power.

- There are no units or `?:`: `2px` is 2 times `px`, `deg` is π/180 and
  `turn` 2π.
- A color name, `#rgb` or a CSS color function,
  `oklch(from #5a8cda l c h)` too, is a `vec3`, with alpha a `vec4`.
- A number adjacent to a name, a call or `(` multiplies, `2t`,
  `2sin(t)`; other values side by side are reported.
- Inside a call a space separates arguments like a comma,
  `hsl(h .75 .65)`, except in `gradient()` stops.

### Loops

`k*n { … }` runs its body `n` times, `k` counting from 1 to `n`; `n` is
a whole number, or a name declared as one and never changed. `k*0-9`
counts from 0 to 9, `k*9-0` down.

- Heads side by side nest, the first outermost: `i*3 j*3 { … }` is
  `i*3 { j*3 { … } }`.
- `stop: test`, in a loop only, ends the innermost one where it is
  written, once the test holds.
- Counts over 1024 or nested products over 65536 skip the block.
- `shape`, `size`, a mark's `place`, `grid` and `marks` stay out of
  loops.
- Blocks nest, each with its own scope.

### Output

`fill` is a CSS color, an expression, or a list whose channels add up to
three or four, `x / X, y / Y, .5` or `red, .5`. A later `fill` paints
over the earlier one, and `fill` reads the color so far, black at first:
`fill+: .2` lightens it. One number is a gray, and a cell without a
`fill` stays transparent.

After the body the cell is masked by `shape`: `circle`, `square` or
`diamond`, each `size` wide, `none`, or a signed distance, below 0
inside: `shape: polygon(du, dv, .4, 6)`. `size` alone masks with a
square.

### Marks

`marks` in place of `grid` draws each cell as a mark: `marks: 1000` is
one row of a thousand, `marks: 320x320` 320 rows of 320. A body that
sets `place` outside a loop draws its `grid` as marks too. The body runs
once per cell, at its center, not once per pixel.

| Row     | Value                           |
| ------- | ------------------------------- |
| `place` | the mark's point in `pos` units, the cell's center until set |
| `size`  | its width in `pos` units, so `2px` is two pixels; a mark thinner than a screen pixel is drawn one wide and fainter |
| `fill`  | its one color                   |
| `shape` | `circle`, `square` or `diamond` |

Later cells paint over earlier ones.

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

**Strokes.** Two points draw the mark as a stroke between them, `size`
wide, `shape` its ends: `place: p, p + .02vec2(cos(a), sin(a))`.
`place: p, next` draws to the first point of the next cell in the row,
so a row is one mitred line whose width and color run from cell to cell.
The row's last cell ends it and draws nothing itself, and the ends are
cut flat, whatever the `shape`.

### Names

A body reads the cell variables of `@match` except `z` and `Z`, and
those below. Points go up: `dy`, `dv`, `uv.y` and `pos.y` grow upward,
while `y` counts rows down.

| Name          | Value                                                 |
| ------------- | ----------------------------------------------------- |
| `du`, `dv`    | position inside the cell, −0.5 to 0.5                 |
| `uv`          | position in the whole image, 0 to 1                   |
| `pos`         | centered and aspect-correct                           |
| `mouse`       | the pointer, in `pos` units from the element's center |
| `t`           | time in seconds; reading it animates the image        |
| `size`        | the current `size`: `1`, or with marks the cell's shorter side, until set |
| `px`          | one CSS pixel in `pos` units                          |
| `deg`, `turn` | one degree and one turn in radians                    |
| `π`, `PI`     | the number π                                          |

- Without `grid` the image is one cell, so `du`, `dv`, `uv` and `pos`
  address every pixel.
- `mouse` is `0` until the pointer moves over the doodle, and a `@paint`
  that reads it draws again as the pointer moves.
- An animated `@paint` draws best in `@content`.

### Custom properties

A body, in `@scene` too, reads a custom property as `$name` or
`var(--name)`.

**`$name`** stands for the cell's `--name`. An undefined name skips the
whole image.

- **Pasted.** The value's text goes in when the image is generated, so
  `--k: @i` gives each cell its own. `$()` and `@` functions in it have
  run by then: `--a: $(k * 2)` stays still.
- **Live.** A number or a `@tween()` color declared on `:doodle` is read
  as `var(--name)`, also inside a stored value, `--a: ($k * 2)`. Where
  only a plain number fits, it is the one declared: a count (`grid`, `marks`, `name*$n`), a
  `gradient()` stop's position, a CSS color such as `rgb($n 0 0)`, a
  texture body, and in `@scene` the points of `place` and a `@shape`
  body inside `polygon` or `lathe`.

**`var(--name)`** is the number or the color in the element's custom
property, read again, and the image redrawn, whenever the doodle's or
the cell's `--name` changes: `el.style.setProperty('--blur', .3)`, a
class, `:doodle:hover { --blur: 1 }`, a transition or an animation.

- A `--name` set at the top of the doodle is each cell's own and hides
  the element's: `--blur: 0; &:hover { --blur: 1 }` redraws the cell
  under the pointer. For one value from outside, give the default in
  `:doodle { --blur: 0 }`.
- A transition or an animation jumps to the new value unless the default
  is a `@tween()`, which moves through the values between:
  `:doodle { --blur: @tween(0); transition: --blur .4s }`.
- A color changes the ones made from it: `oklch(from $ink .3 c h)`. One
  that starts opaque stays opaque.

### Functions

Functions are those of GLSL, with `min` and `max` of any number of
values, and:

| Function                                           | Value                                               |
| -------------------------------------------------- | --------------------------------------------------- |
| `hsl(h, s, l)`                                     | a color; `h` in radians or with `deg` and `turn`, `s` and `l` 0 to 1; with `%`, the CSS color |
| `gradient(t, stop, …)`                             | `t` mapped onto CSS gradient stops, mixed in oklab  |
| `rotate(p, a)`                                     | `p` turned `a` radians counterclockwise             |
| `angle(p)`                                         | the angle of `p` from the x axis, −π to π           |
| `uv(p)`                                            | `p` in `uv` units: `uv(pos)` is `uv`                |
| `circle(p, r)`                                     | signed distance to a circle, below 0 inside         |
| `rect(p, size)`                                    | signed distance to a rectangle `size` wide, `vec2`, float or `w, h`; with a 3D `p` and a `vec3` size, a box |
| `polygon(p, r, n)`                                 | signed distance to the regular `n`-gon inside radius `r`, a corner up |
| `segment(p, a, b)`                                 | distance to the segment from `a` to `b`, all three 2D or all three 3D |
| `arc(p, r, a, b)`                                  | distance to the arc of radius `r` between the angles `a` and `b`, in radians counterclockwise from the x axis; 2π or more, the circle |
| `union(a, b [, k])`, `intersect(…)`, `subtract(…)` | two distances joined as the groups of `@scene` join them, rounded by `k` |
| `shape(d [, size])`                                | the inside of `d < 0`, antialiased; with `size`, the edge at half of it |
| `stroke(d [, w])`                                  | a line `w` wide along `d = 0` on the screen, one screen pixel by default; not in `@scene` |
| `random([p [, k]])`                                | 0 to 1, per cell and loop step at each place written, or for the point `p` and key `k` |
| `noise(p)`                                         | smooth gradient noise, 0 to 1, for a 2D or 3D point |
| `fbm(p)`                                           | six octaves of noise, for a 2D or 3D point          |
| `voronoi(p)`                                       | the distance to the nearest of random points, one per unit square |
| `escape([z,] c)`                                   | the smoothed escape time of `z² + c`, 0 to 1, and 0 where it never escapes: 96 steps, bailout radius 16 |
| `dither(p)`                                        | the 4×4 Bayer threshold at `p`, 0 to 15/16          |
| `pick(k: …)`                                       | item `k`, as in `$()`                               |

- **Points.** A point is one `vec2` or two floats: `fbm(x, y)`.
- **Seed.** `random`, `noise`, `fbm` and `voronoi` follow the doodle's
  seed.
- **Powers.** A whole number written as the exponent, after `^` or in
  `pow()`, keeps the sign, `(-2)^3` is −8; any other power reads a base
  below 0 as 0.
- **Edges.** `shape(d)` softens by how much `d` changes from pixel to
  pixel, so it smears down a jump in `d`; `1 - smoothstep(-px, px, d)`
  stays sharp.
- **Gradient stops** are a color or number, then an optional position.
  The value holds outside the stops; the first position defaults to 0
  and the last to 1, missing ones spread evenly, a position never goes
  back, and a repeated one is a hard edge.
- **Gradient kinds** come from `t`: `uv.y` is linear, `length(pos)`
  radial, `fract(.25 - angle(pos) / turn)` conic from twelve o'clock,
  and a `fract()` repeats it.

### Textures

A top-level `texture…` block holds a doodle rendered at the image's
size, seeing the cell's custom properties. A body of only `$name` draws
the doodle in `--name: @doodle(…)`, and one of only `url(file)` is that
image. A `@paint` inside the doodle is drawn once, as a still image with
8 bits a channel.

`texture(name, p)` samples it at `p`, 0 to 1, as a `vec4`, wrapping past
the edges, and the body may stand in for the name:
`texture(url(file), p)`, `texture($name, p)`, `texture(@doodle(…), p)`.

```css
@paint(
  texture_0 { background: linear-gradient(@r(360deg), @stripe(red, gold)); }
  r: length(pos);
  s: 3atan(pos.y, pos.x) + 8log(r) - 2t;
  fill: texture(texture_0, .5 + r * vec2(cos(s), sin(s)));
)
```

### State

A top-level `state { … }` block is memory: names that keep their value
from step to step, for each cell of a hidden grid. The body around it
draws from what they hold.

```css
@paint(
  state*90x60 {
    from { height, speed: 0; }
    near: height[x - 1, y] + height[x + 1, y]
        + height[x, y - 1] + height[x, y + 1];
    speed: .98(speed + .2(near - 4height));
    match(mod(age, 60) < 1 && length(pos - mouse) < .06) { speed: .6; }
    height: .98height + speed;
  }
  fill: mix(navy, white, height[x, y]);
)
```

The names are yours. With `height` in `from`:

| Written              | Value                                                |
| -------------------- | ---------------------------------------------------- |
| `height`             | in the state, the cell's own value                   |
| `height[x, y]`       | the value at a cell after the last step; past an edge, the cell at the edge |
| `height[n]`          | the same at cell `n`, counted as `i` is              |
| `texture(height, p)` | the same at `p`, 0 to 1, smooth between cells        |
| `age`                | the number of the step, from 0; outside the state, that of the last one |

- **`from { … }`** names what is kept and says where it starts, before the
  first step. The first value also sets the type: `p: vec3(0)` keeps a
  point. A name set only in the steps is forgotten after each one, so a
  sum that starts over is written `sum: 0;`.
- **Size.** `state*20` is a list of 20 cells, `state*90x60` a surface, and
  `state` one cell. The body takes the grid over unless it sets `grid` or
  `marks`. In the state, `pos` and `uv` are the cell's center on the
  picture, whatever the shape of the grid, so `pos` compares with `mouse`.
- **Room.** A cell keeps up to 16 numbers, a `vec3` counted as three; more
  warn `state limit`. A name that only `from` reads isn't kept.
- **A step** computes all cells from the step before: `height[x - 1, y]`
  reads the old value, even where `height` is already set anew.
- **`steps: n`** sets how many steps are taken every 1/60 of a second, 1
  by default, at the same pace on every screen that draws 20 frames a
  second or more. In a `background` the state takes `steps` steps in all
  and starts over at each drawing, so memory that lives on belongs in
  `@content`.
- **Time and pointer.** Each step has its own `t` and `mouse`, spread
  evenly between two frames. With `steps: 8` a fast pointer draws a
  line, where one step a frame leaves dots. After a late frame `t` jumps
  and `age` doesn't, so a rule that has to run evenly counts by `age`.
- **Scope.** The variables of the state are its own. It reads the
  textures and custom properties of the body. It draws nothing itself, so
  `fill`, `size`, `shape` and `place` are free as names. So is the name
  of a function: `angle[1]` looks up, `angle(p)` calls.
- **Random numbers.** `random()` gives a cell a new number at every step,
  `random(vec2(x, y))` the same one.
- **Starting over.** A new seed clears the memory; a new size of the
  image keeps it.

### Filter

On `:doodle`, `filter: @paint(…)` redraws the doodle, whose picture is
the texture `source`:

```css
:doodle {
  filter: @paint(
    fill: texture(source, uv + .02 * sin(20uv.yx));
  );
}
```

It needs the HTML-in-Canvas API, in Chrome and Edge from version 157.
Other browsers show the doodle unfiltered.

### User functions

Functions defined as `--name(params): body` work on values in `@paint`
and `@scene`. Each argument is one value, parenthesized unless it is a
name, a number or a color: with `--f(a): a * 2`, `$f(x + 1)` reads
`(x + 1) * 2`. A parameter reads bare, `p` as `$p`, swizzles included,
and hides a built-in of its name.

```css
--noise2(p): {
  i: floor(p);
  f: fract(p);
  result: mix(random(i), random(i + vec2(1, 0)), f.x);
};
@content: @paint(fill: $noise2(uv * 8) * $noise2(uv * 3););
```

- **With `result`,** a body gives a value. Its statements run before the
  statement that calls it. Its parameters, assigned names and loop names
  are its own for each call, and a name reads the caller's until first
  assigned.
- **Several results.** `result: a, b` gives two values:
  `c, s: $cloud(p)` sets both, and elsewhere the call reads as the
  first.
- **Without `result`,** a body runs where it is called and writes the
  caller's names.

## 4. Scene

`@scene` raymarches a 3D model in WebGL into an image. The model is a
body as in [Shapes](#2-shapes), with [solids](#solids) in place of the
outlines. Its values are the [expressions](#expressions) of `@paint`,
with the same [functions](#functions) and
[custom properties](#custom-properties).

```css
@scene(
  view: 30 25;
  subtract {
    box { size: .8; round: .05 }
    sphere { r: .5 }
    fill: #f2b134;
  }
  sphere { r: .3; fill: #d8412f }
)
```

- The shorter side of the image is 1 unit, `0 0 0` at its center, `y` up
  and `z` toward the viewer.
- `p` is the point in the shape's own space, `t` the time in seconds,
  and `random()` differs from copy to copy.
- It reads `deg`, `turn` and `π` as `@paint` does, but not the cell
  variables, and it has no textures.
- The image takes a size as that of `@paint` does, `@scene800(…)`.
- An animated scene, or one with `orbit`, draws best in `@content`.

### Rows

Steps, `match` blocks, groups, reuse and copies work as in
[Shapes](#2-shapes), with a third axis and three more steps:

| Step                      | Effect                                     |
| ------------------------- | ------------------------------------------ |
| `move: x y z`             | moves the shape                            |
| `rotate: [axis] angle …`  | turns it in degrees, around `z` unless an axis is given: `x 60 z 20` turns around `x`, then `z`, and `1 1 0 45` around a line between `x` and `y` |
| `scale: x y z`            | scales it                                  |
| `mirror: x y z`           | keeps the shape and its copies with the axes named negated as one shape |
| `grow: d`                 | pushes the surface out by `d`              |
| `frame: w`                | keeps a shell `w` thick inside the surface |
| `twist: a`                | turns it `a` degrees per unit up `y`       |
| `repeat: x y z`           | repeats it without end, that far apart along each axis, 0 for none |
| `place: x z, …`           | draws it at each point: see [Scattering](#scattering) |

- One value of `move`, `scale` or `repeat` goes for all three axes.
- `-rotate` negates only the angles.
- In a `match` block, `twist` needs no earlier value.
- The attributes are `smooth`, `fill`, `shade`, `shine` and
  `light: none`, besides the rows of each solid. `smooth` joins copies
  too: `sphere*3 { smooth: .1; … }`.
- There is no `exclude`.
- A body in parentheses takes no id and cannot follow a group name.

### Solids

| Solid       | Rows                                          | Default               |
| ----------- | --------------------------------------------- | --------------------- |
| `sphere`    | `r`                                           | `r: .3`               |
| `ellipsoid` | `r: x y z`                                    | `r: .3`               |
| `box`       | `size: x y z`, `round`                        | `size: .5`            |
| `cylinder`  | `r`, `height`, `round`                        | `r: .2; height: .5`   |
| `cone`      | `r: bottom top`, `height`                     | `r: .2 0; height: .4` |
| `torus`     | `r: ring tube`                                | `r: .3 .08`           |
| `capsule`   | `from: x y z`, `to: x y z`, `r: start end`    | `r: .1`               |
| `polygon`   | `points` or a `@shape` body, `depth`, `round` | `depth: .1`           |
| `lathe`     | `points` or a `@shape` body                   |                       |
| `plane`     | none                                          |                       |
| `sdf`       | `d`                                           |                       |

- `size`, `height` and `depth` measure from end to end. One value of
  `size`, or of an `ellipsoid`'s or `capsule`'s `r`, goes for all.
- `cylinder` and `cone` stand along `y`, and the ring of a `torus` goes
  around it.
- `polygon` takes the body as its outline, holes and all, and `depth`
  runs along `z`: `polygon { heart; depth: .2 }`.
- `lathe` turns the outline's right half around `y`: `lathe { vase }`. A
  `path` in it keeps its own `x = 0` as the axis, and `text` starts at
  the axis.
- `plane` is everything below `y = 0`.
- `sdf` takes a distance in `p`, which must keep growing far from the
  shape, since the scene's bounds are found from it.
- Rows inside the body of a `polygon` or `lathe` move the outline in 2D,
  the shape's own rows in 3D. A `path` or `text` there is 2 units on its
  longer side.
- `round` keeps the outer size, while `grow` makes any shape bigger.

### Scattering

`place: x z, …` draws a shape once at each point of a list on the
ground: `place: @plot.scatter(circle; points: 30; scale: 2)`.

- Rows before `place` run for each copy and read `place` as `(x, 0, z)`;
  rows after it run once for them all.
- `skip: test` leaves out the copies where the test holds.
- With `repeat`, `place` is the center of the copy's cell.
- Keep each copy within about half the spacing of its point.

### Fill

`fill` is a color, or an expression in `p` that gives one; alpha is
ignored. Shapes take their group's fill unless they have their own, and
shapes joined with `smooth` blend their colors; otherwise each part of
the surface has the color of the shape that makes it. The rows on the
right also read these names:

| Name     | Value                                                | Read in                                   |
| -------- | ---------------------------------------------------- | ----------------------------------------- |
| `normal` | the surface normal as the camera sees it             | `fill`, `shade`, `shine`                  |
| `light`  | how much light reaches the point, shadows included   | `fill`, `shade`, `shine`                  |
| `dist`   | the distance from the eye; in `finish`, 0 on the sky | `fill`, `shade`, `shine`, `finish`        |
| `pos`    | the point on the picture                             | `fill`, `shade`, `shine`, `sky`, `finish` |
| `ray`    | the way the pixel looks                              | `fill`, `shade`, `shine`, `sky`, `finish` |
| `sun`    | the way toward the first light                       | `fill`, `shade`, `shine`, `sky`, `finish` |
| `sky`    | the color of the sky                                 | `fill`, `shade`, `shine`, `finish`        |
| `color`  | in `shade`, the shape's own fill; in `finish`, the picture so far | `shade`, `finish`                         |

`1 - normal.z` is bright at the edges, `smoothstep(5, 40, dist)` grows
into the distance, `dot(normal, sun)` is how squarely a face meets the
light, and `noise(pos * 500)` is grain that stays put as the model
turns.

### Camera

These rows stand at the top of the scene. The camera goes around the
model with `view`, or stands at a point with `eye`.

**Around the model:**

| Row               | Value                                             |
| ----------------- | ------------------------------------------------- |
| `view: turn tilt` | the side to look from, in degrees, `0 0` by default; a positive `turn` goes to the left, a positive `tilt` up |
| `perspective: d`  | how far back the camera stands, 2 by default, a smaller one giving a stronger perspective, or `none` for a parallel view |

```css
@scene(
  view: 30 20;
  perspective: none;
  box { round: .1; fill: #e8452c }
)
```

The camera backs off until the whole model shows, a moving one over its
first 2π seconds. It does not come closer to a small model, and an
endless one, as with `repeat`, is not fitted. The light moves with the
camera.

**At a point:**

| Row           | Value                                         |
| ------------- | --------------------------------------------- |
| `eye: x y z`  | where the camera stands, with nothing fitted  |
| `look: x y z` | the point `eye` faces, `0 0 0` by default     |

```css
@scene(
  eye: 0 2 8;
  look: 0 0 -8;
  plane { fill: #f2c29a }
  box { size: 1; rotate: y 30; move: 0 .5 0; fill: #e8452c }
)
```

The light stays where it is when `eye` moves. An endless model is drawn
up to three times as far as `look` is from `eye`, so move `look` out
along the same line to see farther.

**Either way:**

| Row                     | Value                                       |
| ----------------------- | ------------------------------------------- |
| `zoom: k`               | scales the picture, 1 by default            |
| `orbit: turn tilt zoom` | what the pointer may change, any of the three, none by default: a drag turns and tilts, and a trackpad pinch, or the wheel with ctrl or ⌘, zooms from half to eight times |

**Mixing them.** With `eye`, these rows mean something else:

- `perspective` is a second zoom, `perspective: 1` the same as
  `zoom: .5`, and an endless model is drawn up to `1 + 4 / perspective`
  times as far as `look`. With `none` the view is parallel, and the
  model gets smaller the farther `look` is from `eye`.
- `view` turns the model around the origin, and `orbit` turns it around
  `look`, while the light and the sky stay.

### Light

These rows stand at the top of the scene.

| Row                   | Value                            |
| --------------------- | -------------------------------- |
| `light: x y z`        | points toward the light, in the axes of `normal`, `.6 .8 .5` by default; a color after it tints it, a number sets a white one's strength, and a list adds lights |
| `light: none`         | leaves `fill` as the final color |
| `shadow: s [width]`   | 0 to 1, none by default, darkens the light that shapes block and the places they crowd; the width of the light is 5.7 degrees by default, `0` for hard edges |
| `ambient: sky ground` | the light from all around, `sky` facing up and `ground` down, `.3` by default; one value fades to a fifth facing down |

- **Highlights.** `shine: s` adds each light's highlight, `.3` a broad
  sheen, `1` a sharp polish.
- **Unlit shapes.** `light: none` on a shape or a group leaves its own
  `fill` as the final color, for a lamp, a lit window or a silhouette:
  `sphere { fill: #ffd878; light: none }` keeps its color in the shade,
  and still casts a shadow.
- **Self-lit fills.** A fill that reads `light` lights itself, and the
  scene leaves it as it is. `fill: #c3a066 * light` looks like
  `fill: #c3a066` under white light, and `floor(light * 4) / 4` paints
  in four steps. With `light: none` it reads 1.

### Flat shading

`shade: c` is the color where no light falls, on the side turned away
and in a shadow. The light side is then `fill` as it is, with no tones
between: `sphere { fill: #e8452c; shade: #6b2f3f }`.

- At the top or on a group it goes for every shape inside, and `color`
  in it is the shape's own fill: `shade: mix(color, #3b3672, .6)`.
- `none` takes it off a shape, and a fill that reads `light` still
  lights itself.
- `shadow: 1 0` gives the cast shadows the same hard edge.
- A variable named `shade` that other rows read stays a variable.

### Sky and finish

Both stand at the top of the scene and read the other rows there.

**`sky: c`** paints where the rays miss the model, so the picture is no
longer see-through: `mix(#f2c29a, #6c5c98, smoothstep(0, .3, ray.y))`
darkens up from the horizon, and `dot(ray, sun)` peaks at the light.

**`finish: c`** runs last on every pixel:
`finish: mix(color, sky, smoothstep(20, 80, dist))` fades the shapes
into the sky.

### State

`state { … }` at the top of the scene is the [state](#state) of
`@paint`. The rows of the scene read `p[n]`, `texture(p, uv)` and `age`,
and `p[n]` in a copy is that copy's own cell: `sphere*20` over
`state*20`, `sphere*20x10` over `state*20x10`.

```css
@scene(
  state*20 {
    from { p: vec3(0); }
    p: mix(p, p[x - 1], .3);
    match(x == 1) { p: eye - ray * eye.z / ray.z; }
  }
  eye: 0 0 5;
  sphere*20 {
    s: p[n];
    r: .02n;
    move: s.x s.y (-.2n);
    fill: hsl(n * 18deg, .7, .6);
  }
)
```

In a scene with [`eye`](#camera), the state also reads `eye`, where the
camera stands, and `ray`, the way the pointer looks from there, both in
the axes of the shapes, whatever `view` and `orbit` turn.
`eye - ray * eye.z / ray.z` is the point under the pointer where `z` is
0, and `eye - ray * eye.y / ray.y` the one on the ground.
With `perspective: none`, `eye` moves with the pointer and `ray` stays.
