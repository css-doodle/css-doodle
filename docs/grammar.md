# Language Reference

css-doodle is CSS for drawing on a grid: one rule set, evaluated for
every cell, emits plain CSS. This page is the grammar; what the embedded
languages draw is in [languages.md](languages.md).

```css
@grid: 8 / 200px;
background: @p(#f00, #00f);
@cell(2n) {
  rotate: @r(360deg);
}
```

**Laws.**

1. **Cells are elements.** One rule set runs once for each cell.
2. **Counting starts at 1**, as in CSS `sibling-index()`: `@i`, `@n`,
   and `n`, `i` and `k*n` in the embedded languages. Only
   `repeat(n as k)`, the older loop of `@paint`, counts from 0.
3. **`@` belongs to the doodle.** In `@svg`, `@shape` and `@scene`, `@`
   functions run per cell and per copy before the language reads its
   body; bare names belong to the language. `@paint` takes no `@` and
   reads the cell through `$name`.
4. **One body.** The embedded languages share rows, blocks, `match` and
   `name*N` copies (§9).
5. **Same code and seed, same picture.**
6. **The rest is CSS.** What css-doodle doesn't define reaches the
   browser unchanged, native `random()` included, which the seed does
   not reach; `@r()` and `random()` in `$()` follow it.

**Contents.** 1 [Tokens](#1-tokens) · 2 [Statements](#2-statements) · 3
[Selectors](#3-selectors) · 4 [Conditional
blocks](#4-conditional-blocks) · 5 [Values](#5-values) · 6
[Functions](#6-functions) · 7 [Arguments](#7-arguments) · 8
[Expressions](#8-expressions) · 9 [Embedded
languages](#9-embedded-languages) · 10 [Directive
values](#10-directive-values) · 11 [Error recovery](#11-error-recovery)

**Notation.** `[ a ]` is optional, `{ a }` repeats zero or more times,
`a | b` is a choice, `'x'` is literal text. *Top level* is outside
parentheses and quotes; *adjacent* is with no whitespace between. In
examples, `a ≡ b` reads `a` as `b`, and `a ⇒ b` gives `b` for `a`.

## 1. Tokens

```
number = ( '0x' | '0X' ) hex-digits
       | [ '-' ] ( digits [ '.' [ digits ] ] | '.' digits ) [ ( 'e' | 'E' ) [ '+' | '-' ] digits ]
symbol = one of  : ; , ( ) [ ] { } + - * / % ^ = < > & | ! ? ~ _ @ " ' ` π ± ß ≤ ≥ ≠ ∆
word   = run of characters that are not whitespace, digits or symbols
```

- A `-` before a digit is a sign unless a number, word, `)` or `]`
  precedes it: `a -1` is two tokens, `a-1` three.
- A digit ends a word, as does a `.` before a digit; a number ends where
  it cannot continue. `h1`, `a.5` and `10px` are two tokens each.
- Quotes keep whitespace as written; calls inside them still run.
- Whitespace collapses to one space, dropped around `;` `,` `{` `}`,
  after `:` `(` `[` and before `)` `]`. `a (b)` and `a(b)` differ.
- `/* … */` is whitespace and the only comment; a `//` that starts a
  line or follows `;`, `{` or `}` is reported.

## 2. Statements

```
doodle           = { top-statement }
top-statement    = declaration | at-statement | keyframes | definition
                 | selector-block | conditional-block | ';'
nested-statement = declaration | keyframes | selector-block | conditional-block | ';'
```

A statement is a block when its first top-level `{` comes before any
top-level `;` or `}`.

### Declarations

```
declaration = property { ',' property } ':' value [ ';' ]
```

The property runs to the first top-level `:`, the value to the next
top-level `;` or `}`, which only a custom property may hold, inside
parentheses. A property starting with `@` is a directive:
`@grid`, `@size`, `@place`, `@gap`, `@shape`, `@content`, `@seed` or
`@use`. Every other property is emitted as CSS. Several properties take
one comma-separated part of the value each when the counts match, else
the whole value each: `--x, --y: 1, 2` ≡ `--x: 1; --y: 2`.

`@use: var(--rule)` inserts the statements stored in a custom property;
a name, `@use: gradient-2d`, first loads that addon from
`@css-doodle/addons`. Inserted text calls the sheet's functions, and
the ones it defines stay inside it. A property that reads empty warns:
a browser with CSS `@function` empties a page property that holds
`--name(`, so define functions in the doodle.

### Function definitions

```css
--twice(x): $(x * 2);
--dot(r, c = red): circle { r: $r; fill: $c }
--dots(): { $dot(1) $dot(2, blue) }

width: $twice(3)px;
background: @svg(viewBox: 0 0 10 10; $dots());
```

```
definition = '--' name '(' [ param { ',' param } ] ')' ':' body
param      = name [ '=' text ]
body       = '{' text '}' | statement
```

A `--name(params):` at the top level or in a block defines a function
for the whole doodle and emits nothing. The body is the text in braces,
else one statement. The name is letters,
digits, `_`, and `-` between words, read whole. A definition inside
`@svg()` is local to it.

`$name(args)` pastes the body before parsing, so the body works wherever
its text would. In the body `$p` is the argument for `p`; a missing one
takes its default, which may read the parameters before it,
`--box(w, h = $w)`. Arguments paste as written, except:

- A whole argument in parentheses with a comma inside is one list, and
  the parentheses drop, as for built-ins (§7).
- Inside `$()` and `@match()` tests, a bare `p` is the argument too, each
  argument is parenthesized, and a bare `inc(3)` calls `--inc()` unless
  a built-in has the name.
- In the arguments of a `$name()` call and in a default, a bare `p` is
  the argument unless a `:` follows it, a number comes right before it,
  or a dash joins it to a word.
- An argument with a random or picking call is worked out once, where
  the call is.

A body of `result` declarations alone gives the last one's value, as a
CSS `@function` does. In `@paint`, `@scene` and a body kept in
parentheses, `--w: ( … )`, a call passes values instead: see
[Paint](languages.md#3-paint).

```text
--g(s): linear-gradient($s)
--inc(x): x + 1
--seg(k): $(k * 10)px
--row(k): $seg(k + 1)
--double(x): { result: $(x * 2); }

$g((red, blue))     ≡  linear-gradient(red, blue)
$(2 * $inc(3))      ⇒  8
$row(3)             ⇒  40px
$dot(@r(5))         /* the same radius for every $r */
$double(2)          ⇒  4
```

### At-statements

A statement starting with `@` with no top-level `:`, such as
`@import url(fonts.css);`, ends at the first top-level `;` and is
emitted with whitespace collapsed and comments removed. Inside a block
it is dropped.

### Keyframes

```css
@keyframes spin {
  from { rotate: 0deg }
  to   { rotate: @r(360deg) }
}
```

```
keyframes = '@keyframes' name '{' { step } '}'
step      = value '{' { declaration } '}'
```

Steps are values and may call functions.

## 3. Selectors

```css
:hover  { background: red; }
::after { content: ''; }
span    { color: blue; }
.dark & { opacity: .5; }
```

A block whose head does not start with `@` is a selector block, its
subject the current cell, `&`. Each selector resolves against the
enclosing block's: a leading `:` is appended, anything else becomes a
descendant, and `&` is replaced by the outer selector. `:doodle`, the
component, and `:container`, the grid container, are not nested under
the cell, and a rule of only those is generated once, not per cell.

```text
:hover               ≡  &:hover
span                 ≡  & span
:doodle.dark:hover   ≡  :doodle(.dark:hover)
```

## 4. Conditional blocks

```css
@nth(2n + 1)   { background: #000; }
@random(.3)    { opacity: .5; }
@match(x > y)  { border-radius: 50%; }
@media (hover) { :hover { color: red; } }
```

```
conditional-block = '@' name { segment } '{' { nested-statement } '}'
segment           = keyword | '(' arguments ')'
keyword           = run of tokens without whitespace or parentheses
```

- **Cell selectors** apply to the cells they match: `@at(x, y)`,
  `@nth(an+b)`, `@row(an+b)`, `@col(an+b)`, `@depth(an+b)`, `@even`,
  `@odd`, `@random(ratio)`, `@match(expression)`, `@cell(…)`. `not`
  before the arguments inverts the test, `@cell not (x = y)`; selectors
  in a row must all match, `@row(1) @col(2)`; a pseudo after applies to
  the cell, `@nth(1)::after`; a comma lists alternatives, the first
  match winning. `@odd` and `@even` are a checkerboard: `@odd` matches
  where `x + y` is even.
- **CSS group rules**, `@media`, `@supports`, `@container`, `@layer`,
  `@scope`, `@starting-style` and `@document`, wrap their statements as
  in CSS.
- **Other names**, such as `@font-face`, are copied unchanged to the top
  level.

## 5. Values

```
value = group { ',' group }
group = { text | function-call }
```

A value is a comma-separated list of groups of CSS text and function
calls. Text is emitted as written, except that a `π` outside quotes
becomes pi unless a letter or digit is adjacent before it or a digit
after: `2π` stays, and only expressions (§8) multiply it.

## 6. Functions

```css
background: @p(red, blue);
rotate: @r(360deg);
width: $(@i * 10)px;
```

```
function-call  = ( '@' | '$' ) ( fname [ '(' arguments ')' ] | '(' arguments ')' )
fname          = name-start { name-character }
name-start     = letter | digit | '_' | '%' | '-'
name-character = letter | digit | '_' | '.' | '%' | '-'
```

`@` or `$` starts a call only when a name or `(` is adjacent to it.
Digits in a name split off as the first argument; `Math` names keep
them, and `@doodle`, `@paint` and `@scene` read them as a size. A `.`
before a letter composes calls, rightmost first, or calls a variant,
`@plot.scatter()`; a single name there that is no function is text.
`$(expr)` evaluates an expression (§8), and a unit adjacent after it is
appended. `$name()` calls the function `--name()` (§2) and composes as a
built-in does; `$name` reads the variable `name` (§8). Neither `@name`
nor `$name` ends in `-`: `@i-$b` is `@i - $b`.

```text
--s: 50
--list(): red, blue

@m3(a)              ≡  @m(3, a)
@log2(8)            ⇒  3
@doodle100x50(…)    /* 100 wide, 50 high */
@a.b(x)             ≡  @a(@b(x))
@a.5(x)             ≡  @a(.5, x)
@i.png              ⇒  1.png
$(1+1)px            ⇒  2px
$.hypot(3, 4)       ⇒  5
$(sin.$k)           ≡  $(sin($k))
$s%                 ⇒  50%
@p.$list()          ≡  @p(red, blue)
```

## 7. Arguments

```
arguments = [ argument { ',' argument } ]
argument  = { text | function-call | variable }
```

Arguments split at top-level commas, and whitespace belongs to the
argument: `@p(a b, c)` has two.

- `(…)`, `"…"` or `'…'` around a whole argument is removed and the
  content passed as one unit.
- An argument starting with `--x` refers to that custom property.
- `±x` expands into two arguments, `-x` and `x`.
- In a pick, `@p`, `@P`, `@pn` and the rest, ` xN` after an argument
  stands for N copies: `@p(red x3, blue)` picks red three times in four.
- Backticks read as double quotes, so a doodle fits in an HTML
  attribute.
- In `@p`, `k:` before the arguments picks item `k`, counted from 1 and
  wrapping: `@p(@i: red, blue)` alternates. A lone item is composed and
  picked from: `@p(@i: @palette(5))`.
- In `@r` and `@ri`, `k:` before the arguments keys the draw: the same
  key gives the same number and takes nothing from the seed's stream,
  so `@r(@i: 10, 50)` is one number per cell.

`@doodle`, `@paint` and `@scene` take a raw body up to the matching
`)`; `@svg` reads an SVG body (§9.1); `@raw` keeps its text as written,
its functions run.

## 8. Expressions

One language serves `$(…)`, `@match`, `@cell`, `@random`, the `k:` of
`@p` and `@r`, and the `@shape` commands. `@paint` and `@scene` use a
GLSL-oriented one (§9.3).

```
expression = operand { operator operand }
operand    = { '+' | '-' | '!' | 'not' } ( number | name | call | '(' expression ')' )
call       = name { '.' name } '(' [ expression { ( ',' | ':' ) expression } ] ')'
name       = letter or '_', then letters, digits or '_'
```

| Operators, highest precedence first         | Meaning                     | Associativity |
| ------------------------------------------- | --------------------------- | ------------- |
| `!`                                         | not (prefix)                | right         |
| `^` `**`                                    | power                       | right         |
| adjacent values, `2x`                       | multiply                    | left          |
| `-` `+`                                     | sign (prefix)               | right         |
| `*` `/` `%`                                 | multiply, divide, remainder | left          |
| `+` `-`                                     | add, subtract               | left          |
| `<<` `>>`                                   | shift                       | left          |
| `&`                                         | bitwise and                 | left          |
| `\|`                                        | bitwise or                  | left          |
| `<` `>` `<=` `>=` `≤` `≥`                   | order, gives `1` or `0`     | left          |
| `=` `==` `!=` `≠`                           | equal, gives `1` or `0`     | left          |
| `not`                                       | not (prefix)                | right         |
| `&&` `and`                                  | and, short-circuit          | right         |
| `\|\|` `or`                                 | or, short-circuit           | right         |

- **Everything is a number.** A variable's unit drops; a unit written on
  a number is kept as CSS math, and is `0` where only a number fits,
  except a percentage, which reads its number. `&&` and `||` return the
  deciding operand, `%` takes the sign of the left operand, and
  comparisons chain: `0 < x < 1`.
- **Adjacent values multiply**: `2x`, `2(3)`, `2π`. A space ends the
  product and makes a list, which reads as its first value.
- **Names** are looked up in the context, then among `π`, `random`,
  `gcd`, `match` and the GLSL functions `mod`, `fract`, `clamp`, `mix`,
  `step`, `smoothstep`, `radians`, `degrees` and `atan`, then in
  JavaScript's `Math`. `a-b` is one name if the context defines it, else
  `a - b`. Inside a call, `deg`, `turn` and `rad` are radians.
- **Calls chain** right to left. `match(t1: v1, t2: v2, …, else: v)`
  gives the value after the first test that holds, else the last value
  or `0`, and evaluates only that branch; `else:` may be left out.
  `pick(k: a, b, …)` is the indexed `@p`.
- **`random()`** draws from the doodle's seed each time the formula
  runs, as at every point of a shape; elsewhere write `@r`, which runs
  first. In a selector it is the draw `@random` makes.
- **No errors.** Unknown names, cycles and missing operands read as
  `0`, and comparisons take a difference below `1e-9` as none.

```text
--w: 10px

$(w * 2)                 ⇒  20
$((@i - 4.5) * 12deg)    ⇒  calc(-3.5 * 12deg)   /* cell 1 */
$(100% - 10%)            ⇒  calc(100% - 10%)
$(7%3)                   ⇒  1
$(.1 + .2 == .3)         ⇒  1
$(2 x)                   ⇒  2
$(-2^2)                  ⇒  -4
2x^2                     ≡  2(x^2)
1/2π                     ≡  1/(2π)
cos(60deg)               ≡  cos(radians(60))
tan.cos.sin(x)           ≡  tan(cos(sin(x)))
```

**Live values.** Math around a `var()`, such as `@t`, is written out as
CSS math. Shifts, bitwise operators and functions other than CSS's,
the GLSL set, `match` and `pick` read as `0`; a live value where a
number is required is dropped.

```text
$(@t / 10)deg            ⇒  calc((var(--cssd-utime) / 10) * 1deg)
@r(@t)                   ≡  @r()
```

**Contexts.**

- **`$(…)`** sees the custom properties without `--` declared above it
  and those of `:doodle` and `:container`, the `--name` rows of an
  enclosing `@svg`, then the cell variables below, and in a copy or
  `@m` its `n`, `nx`, `ny` and `N`. The result is rounded to 12
  significant digits. A lone name, `$c`, passes a value that is not
  arithmetic through: with `--c: tomato`, `$c` is `tomato`.
- **`Math` functions**, `@abs(…)` or `@sin(…)`, see what `$(…)` sees.
- **`@match`, `@cell` and `@random`** see the custom properties and the
  cell variables. `@random(ratio)` defaults to `.5`; below `1` it is a
  probability, from `1` up a count of cells.
- **`@up(…)`** reads its arguments one `@m` out:
  `@m3(@m2(@up.n))` ⇒ `1,1,2,2,3,3`.
- **`@shape`** sees the shape commands.

| Name       | Value                                |
| ---------- | ------------------------------------ |
| `x`, `y`   | column and row, from 1               |
| `X`, `Y`   | number of columns and rows           |
| `z`, `Z`   | depth from 1, number of depth levels |
| `i`, `I`   | cell index from 1, cell count        |
| `dx`, `dy` | offset from the grid center          |

## 9. Embedded languages

`@svg`, `@shape`, `@scene` and `@paint` share the tokens of §1 and one
body:

```
body  = { row | block | match | ';' }
row   = name { ',' name } ':' value [ ';' ]
block = head '{' ( body | raw ) '}'
match = 'match' '(' expression ')' '{' body '}'
      | 'match' '{' { expression '{' body '}' } [ 'else' '{' body '}' ] '}'
```

Each language defines its heads, values and expressions, and which
block bodies stay raw, as `style { … }` in SVG.

- **Several names** take a part of the value each when it has as many
  parts as names, else the whole value each. Each language splits a
  value its own way.
- **`match`** runs its body where the test holds, or the first arm
  whose test holds, else `else`. `@svg` writes `@match(test)`, without
  arms.
- **A row nothing reads** is reported in `@shape`, `@scene` and
  `@paint`.

### 9.1 SVG

```css
@svg(
  viewBox: 0 0 16 16;
  circle*4 {
    cx: @n(4); cy: 8; r: 1;
    fill: defs radialGradient { stop { offset: 0; stop-color: red; } };
  }
)
```

```
svg-body        = { svg-block | svg-match | svg-element | svg-row }
svg-block       = selector { ',' selector } '{' svg-body '}'
svg-match       = '@match' '(' expression ')' '{' svg-body '}'
svg-element     = name [ ';' ]
selector        = element { [ '>' ] element }
element         = name [ '#' id ] { '.' class } [ '*' count ]
count           = number | number 'x' number | number '-' number
svg-row         = attribute { ',' attribute } ':' ( value | svg-block ) [ ';' ]
                | 'style' [ property ] ':' ( value | '{' css '}' ) [ ';' ]
                | 'animate' attribute ':' value { ';' value } [ '/' timing ] [ ';' ]
                | 'draw' ':' timing [ ';' ]
                | 'stops' ':' stop { ',' stop } [ ';' ]
timing          = { duration | delay | repeat-count | easing | fill | calc-mode }
stop            = color [ number ]
```

A block is an element and its rows are its attributes; `g circle` and
`g > circle` both nest. Names are case-sensitive, as in SVG. A bare
name, `feMergeNode;`, is an empty element, except right after a row,
where it continues the value: `values: 1; 2; 3`. Several names split a
value at spaces or commas: `x, y: 1 2`.

### 9.2 Shapes

```css
clip-path: @shape(
  subtract {
    union {
      circle { r: .72 }
      polygon*12 {
        points: -.11 0, .11 0, .07 .22, -.07 .22;
        move: 0 .66;
        rotate: n * 30;
      }
    }
    circle { r: .26 }
  }
  round: .03;
);
```

```
shape-property = preset | 'none'
body           = { row | shape | match }
row            = [ '-' ] name { ',' [ '-' ] name } ':' value [ ';' ]
shape          = head [ '{' body '}' ] [ ';' ]
head           = kind [ '#' id ] [ copies ] | kind copies '#' id | '#' id [ copies ]
               | group head
kind           = group | shape-name { value } | '(' body ')'
group          = 'union' | 'subtract' | 'intersect' | 'exclude'
copies         = '*' integer [ 'x' integer ]
```

`@shape`, `@plot`, `@tile` and `@svg-polygon` read this body as 2D
outlines, `@scene` as a 3D model. An id goes right after the name,
before or after a count; a space before `#` starts a new shape. A group
name before a shape holds it. A call pastes its function's body (§2),
so a function meant as one shape wraps it in parentheses; such a body,
or a custom property holding one, takes a count and a block as a name
does. The parts of `move` and `scale` split at spaces or commas, an
operator keeping its operands, and several names split a value the
same way: `x, y: cos(t) sin(t)`. A `match` body holds rows and `match`
blocks only. A quoted `text:` keeps its commas, `;` and parentheses.

```text
exclude circle*8 { … }       ≡  exclude { circle*8 { … } }
--leg(r): (capsule { … r: $r })
$leg(.1)*4 { rotate: y n * 90 }
                             ≡  union*4 { capsule { … r: .1 } rotate: y n * 90 }
move: .5 -.25                /* two parts */
```

### 9.3 Paint

```css
@paint(
  grid: 20;
  fill: #000;
  match(x == y) { fill: #fff; }
)
```

```
paint-body    = { targets assign value [ ';' ] | match | repeat-block | texture-block }
targets       = target { ',' target }
target        = name [ '.' swizzle ]
assign        = [ '+' | '-' | '*' | '/' ] ':'
texture-block = texture-name '{' doodle '}'
repeat-block  = ( 'repeat' '(' count [ 'as' name ] { ',' expression } ')'
                | name '*' count { name '*' count } ) '{' repeat-body '}'
count         = ( integer | name ) [ '-' ( integer | name ) ]
repeat-body   = { targets assign value [ ';' ] | 'stop' ':' expression [ ';' ]
                | match | repeat-block }
value         = css-color | expression { ',' expression }
```

**Names.** `grid`, `shape`, `size`, `fill`, `marks` and `place` are
built in. Any other name is a variable, typed by its first assignment:
a number is a float, a color a `vec3`, or a `vec4` with alpha. The cell
variables, `pos` and `du` among them, may be assigned too. `v.xz:`
writes those channels; several targets split the value at commas;
`a+: x` is `a: a + (x)`, and `-`, `*` and `/` likewise. `stop: test`
ends the innermost loop once the test holds.

**Expressions** use GLSL syntax and the operators of §8, `^` and `**`
being power. There are no units or `?:`: `2px` is 2 times `px`, `deg`
is π/180 and `turn` 2π. A color name, `#rgb` or a CSS color function,
`oklch(from #5a8cda l c h)` too, is a `vec3`, with alpha a `vec4`. A
number adjacent to a name, a call or `(` multiplies, `2t`, `2sin(t)`;
other values side by side are reported. Inside a call a space separates
arguments like a comma, `hsl(h .75 .65)`, except in `gradient()` stops.

**`$name`** inserts the text of the cell's custom property `--name` when
the `@paint` is generated, so `--k: @i` gives each cell its own value; a
number declared on `:doodle` is read live, as `var(--name)`, also from
a stored value, `--a: ($k * 2)`, except where a plain number is needed:
a count (`grid`, `marks`, `repeat()`, `name*$n`), a `gradient()` stop's
position, a CSS colour, `rgb($n 0 0)`, a `place` point, a 2D shape inside
`polygon` or `lathe`, or a texture body takes the number declared.
`$()` and `@` functions in a stored value compute once: `--a: $(k * 2)`
stays still. An undefined name skips the `@paint`.

## 10. Directive values

### @grid

```css
@grid: 8x8 / 200px +1.1 _10px ß1px solid #000;
```

```
grid-value = { flag } grid { flag | modifier }
grid       = number [ sep number [ sep number ] ]   columns, rows, depth
sep        = 'x' | 'X' | ',' | '，'
flag       = 'row' | 'col' | 'p3d' | 'noclip' | 'border' [ ':' color ]
modifier   = '/' size [ '/' fill ]                  @size, then a fill
           | '+' value                              scale
           | '~' value                              translate
           | '*' value                              rotate
           | '*h' value                             hue-rotate
           | '^' value                              enlarge
           | '∆' value                              perspective
           | '_' value                              gap, as @gap
           | '|' value                              backdrop-filter
           | 'ß' value                              border
```

A modifier's value runs to the next modifier symbol, spaces included;
`*h` takes its value after a space, `*h 30`. Flags are whole words,
allowed anywhere; `border` is `ß 1px solid`. The `grid` attribute and
the `grid:` and `marks:` of a `@paint` read the dimensions alone.

### @size

```
size-value  = width [ height [ aspect-ratio ] ]
            | preset [ orientation ]
preset      = 'a0' | … | 'a6' | 'postcard' | 'poster'
orientation = 'portrait' | 'landscape'
```

Height defaults to width; the aspect ratio applies when the width or
height is `auto`. Paper presets are landscape by default.

### @gap, @place

`@gap` takes one or two lengths, then optionally a rule drawn in the
gap, written as a border shorthand; a rule with no width fills the gap.

`@place` reads `left`, `right`, `top` and `bottom` as `0%` or `100%` on
their axis and `center` as `50%`; the remaining values fill x, then y,
both `50%` by default. A `@tile` piece reads as its center. `safe` sets `place-self` to `center`. A list of
points, `x y, x y, …`, puts the nth cell on the nth point and hides the
cells past its end.

### Others

```
an-plus-b = [ '+' | '-' ] term { ( '+' | '-' ) term } | 'even' | 'odd'
term      = number | [ number [ '*' ] ] 'n'
direction = [ 'auto' | 'reverse' ] [ expression [ 'deg' | 'rad' | 'grad' | 'turn' ] ]
dimension = number [ unit ]
```

`@nth`, `@row`, `@col` and `@depth` match a cell that satisfies any of
their `an-plus-b`. `direction` is used by `@shape` and `@arc`.

## 11. Error recovery

No error is fatal: every input produces a doodle, unknown properties
and at-rules pass through, and an unknown function emits as `@name`.
Each problem is reported once per component: an unclosed `(`, a
function that calls itself, an undefined `$name()`, or `$name` in
`@paint`, a `@use` cycle or empty property, an unknown or unused name,
a misplaced statement, or an expression part that cannot be placed. In `@paint`
and `@scene` an undeclared name reads 0.
