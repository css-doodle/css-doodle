# css-doodle Embedded Languages

This document describes the embedded languages of css-doodle: how their
bodies are read, and what they draw. Their grammar is in the
[Language Reference](grammar.md#9-embedded-languages), whose notation it
shares.

**Contents**

1. [SVG](#1-svg): `@svg`, `@svg-filter` and `@arc`
2. [Shapes](#2-shapes): [`@shape` and `@plot`](#shape),
   [`@tile`](#tiles), [`@scene`](#scene)
3. [Paint](#3-paint): `@paint`

## 1. SVG

`@svg` draws an SVG image from nested blocks.

### Elements

- A block is an element and its rows are its attributes; `g circle` and
  `g > circle` both nest. Names are case-sensitive, as in SVG.
- A bare name, `feMergeNode;`, is an empty element, except right after a
  row, where it continues the value: `values: 1; 2; 3`.
- Several names split a value at spaces or commas: `x, y: 1 2`.
- `#id` and `.class` set `id` and `class`; an `id:` row overrides `#id`,
  and `class:` adds to the classes.
- Rows beside an `svg { … }` block belong to it, and `svg` blocks merge,
  as do siblings of one name and `#id`.
- `content:` adds its text, markup included.
- `style: { … }` and `style fill: red` add to the `style` attribute.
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
makes an `<animateTransform>` of that `type`. `draw: 2s` draws a shape's
stroke along its length.

| Timing word                      | Becomes                                |
| -------------------------------- | -------------------------------------- |
| first time, second time          | `dur`, `begin`                         |
| a whole number beside a duration | `repeatCount`; with no duration, `dur` |
| `infinite`                       | `repeatCount="indefinite"`             |
| easing keyword, `cubic-bezier`   | `keySplines`; `linear` is the default  |
| `forwards`                       | `fill="freeze"`                        |
| `discrete`, `paced`, `step-end`  | `calcMode`, `step-end` as `discrete`   |

### @svg-filter

`@svg-filter` builds a filter from short commands. Inside `@svg` it is a
block value: `filter: @svg-filter(blur: 4)`.

```css
filter: @svg-filter(
  region: 20%;
  frequency: .003 .008; scale: 80; octave: 10; seed: @r(1000);
  channels { g: g - .5r; b: 2b + .2; }
);
```

| Command                          | Effect                                     |
| -------------------------------- | ------------------------------------------ |
| `frequency: x [y]`               | makes turbulence, with `octave` and `seed` |
| `scale`                          | displaces by the turbulence                |
| `blur`, `erode`, `dilate`        | add their primitive                        |
| `region: x [y] / width [height]` | the filter region; one percentage grows every side, `20%` by default |
| `channels { … }`                 | an `feColorMatrix`                         |

- **Order.** Adjacent commands form a group, emitted as dilation,
  erosion, blur, turbulence, then displacement; any other row or a block
  starts the next. `scale` displaces the last primitive before its
  turbulence, or `SourceGraphic`.
- **Channels.** Each output channel, `r`, `g`, `b` or `a`, is a sum of
  input channels and constants, all reading the original input:
  `r: b; b: r` swaps red and blue.

### @arc

`@arc(r: 40; from: 0; to: 120; at: 50 50)` is the path data of an arc
for `d:`, `r` one or two radii and `at` the center; in short,
`@arc(40 at 50 50, 0 to 120)`.

- Angles are degrees, or take a unit, `.5turn`, clockwise from three
  o'clock, `0` to `360` by default.
- The arc continues the current path, its first `L` an `M` at the start,
  so `@arc(r: 40; to: 90) L 0 0 Z` is a pie slice.

## 2. Shapes

`@shape` draws 2D outlines for `clip-path` or `@svg`, and `@plot`,
`@tile` and `@svg-polygon` read the same body. `@scene` draws a 3D model
as an image.

|            | `@shape`                                               | `@scene`                                        |
| ---------- | ------------------------------------------------------ | ----------------------------------------------- |
| Space      | the box is 2 across, `0 0` at its center               | the shorter side shows 1 unit around the origin |
| Attributes | `round`, `smooth`, `fill-rule`, `unit`, `seed`, `turn` | `round` on `box`, `cylinder` and `polygon`, `smooth`, `fill`, `shade`, `shine`, `light: none` |

### Rows

A row is a step, an attribute of its shape, or a variable its block
reads: `k: .3; sphere { r: k }`. Unknown shapes and names nothing reads
are reported.

**Steps** run in the order written, each on the shape so far, a preset's
own first: `scale: .5; move: .5 0` halves the shape, then moves it a
quarter of the box right. `y` points up. The parts of `move` and `scale`
split at spaces or commas, an operator keeping its operands, so
`move: .5 -.25` has two.

| Step                       | Effect                                             |
| -------------------------- | -------------------------------------------------- |
| `move: x y`                | moves the shape                                    |
| `rotate: angle`            | turns it counterclockwise, in degrees; in `@scene`, `rotate: [axis] angle, …`, and `x 60, z 20` turns around `x`, then `z` |
| `scale: x [y]`             | scales it                                          |
| `mirror: x y`              | keeps the shape and its copies with `x`, `y` or both negated as one shape |
| `grow: d`                  | pushes the outline out by `d`, or in when negative |
| `frame: w`                 | keeps a band `w` wide inside the outline           |
| `repeat`, `place`, `twist` | in `@scene` only: see [Solids](#solids) and [Scattering](#scattering) |

**Attributes** are the other rows, the last one winning.

**Several names** split a value as `move` does: `x, y: cos(t) sin(t)`.

**Signs and angles.** A `-` before a name negates its value, and only
the angle of a `rotate`: `-move: .5 0`. `rotate` takes degrees, though a
call such as `sin(90deg)` takes radians.

### Match blocks

`match` sets rows where a test holds, as in `@paint`:
`sphere*6 { r: .1; match(n > 3) { r: .2 } }`. Elsewhere a row keeps the
value set earlier in the same body, so it needs one; `move`, `rotate`,
`scale`, `grow` and `twist` need none. The body holds rows and `match`
blocks only.

### Groups

A group joins whole shapes, and its own rows apply to the joined shape.

- `union` joins all of its shapes, and `intersect` keeps what they
  share.
- `subtract` takes the rest from the first:
  `subtract { circle; circle { scale: .9; move: .45 .135 } }` is a
  crescent.
- `exclude` keeps what an odd number of shapes cover, in 2D only.
- `smooth: r` rounds where shapes meet with a curve of radius `r`.
- A group name before a shape holds it: `exclude circle*8 { … }` ≡
  `exclude { circle*8 { … } }`. In `@scene` that shape cannot be a body
  in parentheses.

### Reuse

**Named shapes.** `name#id` keeps a shape or group instead of drawing
it. `#id` draws it with the rows given there added, an attribute
replacing its own, a step running after its own:

```css
circle#hole { scale: .2 }
subtract { circle; #hole { move: .5 0 } }
```

The id goes right after the name, before or after a count; a space
before `#` starts a new shape. In `@scene` a body in parentheses cannot
have one.

**Functions.** A [function](grammar.md#function-definitions) call pastes
its body, so a function meant as one shape wraps it in parentheses. It
then takes a count and a block as a name does:

```text
--leg(r): (capsule { … r: $r })
$leg(.1)*4 { rotate: y n * 90 }
                             ≡  union*4 { capsule { … r: .1 } rotate: y n * 90 }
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
`@shape(path: M12 2 L22 22 H2 Z)`, except in a `lathe`, where a path
keeps its own `x = 0` as the axis and text starts at it. A size in `em`
sets text by the font instead, 1em the box. A quoted `text:` keeps its
commas, `;` and parentheses.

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
| `r`, `x`, `y` | expressions in the angle `t`, evaluated at each point      |
| `t`           | an expression that replaces the angle, `t: t / 2`          |
| `points`      | the number of points around the circle, 180 by default if `r`, `x` or `y` reads `t` or `random()`, else 3; or a list of corners, `0 1, 1 -1, -1 -1` for a triangle |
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
draws only the group. `points` at the top then spreads that many points
over the outlines by length, so groups with the same count morph in
`@keyframes`.

**Noise.** `@R.t(from, to)` writes a closed noise curve in `t`:
`r: @R.t(.8, 1)`.

#### Plots

`@plot` spreads its cells along the outline, reading only its points.
`@plot.scatter`, `@plot.hex`, `@plot.grid` and `@plot.penrose`, like
`@tile`, fill the region and leave its holes empty.

`@place: @plot(…)` also turns each cell to point away from the shape's
center:

| `dir`        | Direction of each cell                       |
| ------------ | -------------------------------------------- |
| `auto`       | away from the center, the default            |
| `reverse`    | toward the center                            |
| `auto 90deg` | away from the center, with an angle added    |
| an angle     | the same for every cell, upright at `-90deg` |

The filling kinds turn their cells only when `dir` is set, and with
`points` none turn.

#### Inside @svg

`@shape`, `@plot` and `@tile` give plain numbers inside `@svg`, the box
2 across, `0 0` at its center and `y` down. Place them with
`viewBox: -1 -1 2 2`. `@shape` gives path data, `@tile` the next piece's
path data for each copy, and `@plot` the next point as `x y`.

### Tiles

`@tile(…)` and the filling `@plot` variants read the body as the region
to fill, `square` by default for `@tile`. A variant chooses the kind,
`@tile.hex(…)`: `slice`, the default, `voronoi`, `delaunay`, `grid`,
`hex`, `triangle`, `cube`, `penrose` or `circle`.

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

**Pieces.** A cell with a piece reads:

| Function                         | Value              |
| -------------------------------- | ------------------ |
| `@tile.x`, `@tile.y`, `@tile.xy` | the piece's center |
| `@tile.k`                        | its kind           |
| `@tile.r`                        | the radius of the largest circle about the center inside it, in percent of the shorter side |

**Placement.** A rule that makes a piece sets `@place: center` and
`@size: 100%` unless the doodle sets them. `@place: @tile.circle(…)`
places the cell at its piece's center instead.

**Lattice points.** `@plot.hex(…)`, `@plot.grid(…)` and
`@plot.penrose(…)` give the centers of that lattice's pieces inside the
region, one per cell, as `@plot.scatter(…)` does; `jitter`, `shift`,
`op` and `star` move them.

### @scene

`@scene` raymarches its model in WebGL into an image, with the math of
[`@paint`](#3-paint): `p` is the point in the shape's own space, `t` the
time in seconds, and `random()` differs from copy to copy. An animated
scene, or one with `orbit`, draws best in `@content`.

#### Solids

| Solid       | Rows                                     |
| ----------- | ---------------------------------------- |
| `sphere`    | `r`                                      |
| `ellipsoid` | `r: x y z`                               |
| `box`       | `size`                                   |
| `cylinder`  | `r`, `height`                            |
| `cone`      | `r: r1 r2`, `height`                     |
| `torus`     | `r: R r`                                 |
| `capsule`   | `from`, `to`, `r`                        |
| `polygon`   | `points` or a `@shape` body, and `depth` |
| `lathe`     | `points` or a `@shape` body              |
| `plane`     | none                                     |
| `sdf`       | `d`                                      |

- `polygon` takes the body as its outline, holes and all:
  `polygon { heart; depth: .2 }`.
- `lathe` turns the outline's right half around `y`: `lathe { vase }`.
- `sdf` takes a distance in `p`, which must keep growing far from the
  shape, since the scene's bounds are found from it.
- Rows inside the body of a `polygon` or `lathe` move the outline in 2D,
  the shape's own rows in 3D. A `path` or `text` there is 2 units on its
  longer side.
- `round` keeps the outer size of a `box`, `cylinder` or `polygon`,
  while `grow` makes any shape bigger.
- `repeat: x y z` repeats a shape that far apart along each axis, 0 for
  none, one value for all three.
- `twist: a` turns it `a` degrees per unit up `y`.

#### Scattering

`place: x z, …` draws a shape once at each point of a list on the
ground: `place: @plot.scatter(circle; points: 30; scale: 2)`.

- Rows before `place` run for each copy and read `place` as `(x, 0, z)`;
  rows after it run once for them all.
- `skip: test` leaves out the copies where the test holds.
- With `repeat`, `place` is the center of the copy's cell.
- Keep each copy within about half the spacing of its point.

#### Fill

`fill` is a color, or an expression in `p` that gives one. Shapes take
their group's fill unless they have their own, and shapes joined with
`smooth` blend their colors; otherwise each part of the surface has the
color of the shape that makes it. The rows on the right also read these
names:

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

#### Camera

These rows stand at the top of the scene.

| Row                | Value                                                     |
| ------------------ | --------------------------------------------------------- |
| `view: turn tilt`  | turns the camera around `y` and tilts it, in degrees      |
| `perspective: d`   | its distance, 2 by default, or `none` for a parallel view |
| `zoom: k`          | scales the view after the camera has fitted the model     |
| `orbit: turn tilt` | lets the pointer turn and tilt the view, `orbit: turn` only turn it; with `zoom` in the list, a pinch, or the wheel with ctrl or ⌘, scales it from half to eight times |
| `eye: x y z`       | puts the camera at a point instead, without fitting; `perspective` is then the lens, long at 2 and wide at .5 |
| `look: x y z`      | the point `eye` faces, the origin by default              |

The camera backs off to fit the model, a moving one over its first 2π
seconds.

#### Light

These rows stand at the top of the scene.

| Row                   | Value                            |
| --------------------- | -------------------------------- |
| `light: x y z`        | points toward the light, in the axes of `normal`, `.6 .8 .5` by default; a color after it tints it, a number sets a white one's strength, and a list adds lights |
| `light: none`         | leaves `fill` as the final color |
| `shadow: s [width]`   | 0 to 1, darkens the light that shapes block and the places they crowd; the width of the light is 5.7 degrees by default, `0` for hard edges |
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

#### Flat shading

`shade: c` is the color where no light falls, on the side turned away
and in a shadow. The light side is then `fill` as it is, with no tones
between: `sphere { fill: #e8452c; shade: #6b2f3f }`.

- At the top or on a group it goes for every shape inside, and `color`
  in it is the shape's own fill: `shade: mix(color, #3b3672, .6)`.
- `none` takes it off a shape, and a fill that reads `light` still
  lights itself.
- `shadow: 1 0` gives the cast shadows the same hard edge.
- A variable named `shade` that other rows read stays a variable.

#### Sky and finish

Both stand at the top of the scene and read the other rows there.

**`sky: c`** paints where the rays miss the model, so the picture is no
longer see-through: `mix(#f2c29a, #6c5c98, smoothstep(0, .3, ray.y))`
darkens up from the horizon, and `dot(ray, sun)` peaks at the light.

**`finish: c`** runs last on every pixel:
`finish: mix(color, sky, smoothstep(20, 80, dist))` fades the shapes
into the sky.

## 3. Paint

`@paint` runs its body for every pixel of an image, or once for each
mark, in WebGL.

### Rows

`grid`, `shape`, `size`, `fill`, `marks` and `place` are built in. Any
other name is a variable, typed by its first assignment: a number is a
float, a color a `vec3`, or a `vec4` with alpha. The cell variables,
`pos` and `du` among them, may be assigned too.

- `v.xz:` writes those channels.
- Several targets split the value at commas.
- `a+: x` is `a: a + (x)`, and `-`, `*` and `/` likewise.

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
`fill+: .2` lightens it.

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
- **Live.** A number declared on `:doodle` is read as `var(--name)`,
  also inside a stored value, `--a: ($k * 2)`. Where only a plain number
  fits, it is the one declared: a count (`grid`, `marks`, `name*$n`), a
  `gradient()` stop's position, a CSS color such as `rgb($n 0 0)`, a
  texture body, and in `@scene` the points of `place` and a `@shape`
  body inside `polygon` or `lathe`.

**`var(--name)`** is the number in the element's custom property, read
again, and the image redrawn, whenever the doodle's `--name` changes:
`el.style.setProperty('--blur', .3)`, a class,
`:doodle:hover { --blur: 1 }`, a transition or an animation.

- A `--name` set at the top of the doodle is each cell's own and hides
  the element's, so give the default in `:doodle { --blur: 0 }`; a
  cell's own rules, like `:hover`, don't redraw it.
- A transition or an animation jumps to the new value unless the default
  is a `@tween()`, which moves through the values between:
  `:doodle { --blur: @tween(0); transition: --blur .4s }`.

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
