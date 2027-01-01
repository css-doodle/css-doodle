# css-doodle Language Reference

css-doodle is CSS for drawing on a grid: one rule set, evaluated for
every cell, emits plain CSS. This document specifies the language and
how it is evaluated. Its companion, [Embedded Languages](languages.md),
describes `@svg`, `@shape`, `@scene` and `@paint`, whose grammar is in
§9.

```css
@grid: 8 / 200px;
background: @p(#f00, #00f);
@cell(2n) {
  rotate: @r(360deg);
}
```

**Contents**

1. [Tokens](#1-tokens)
2. [Statements](#2-statements)
3. [Selectors](#3-selectors)
4. [Conditional blocks](#4-conditional-blocks)
5. [Values](#5-values)
6. [Functions](#6-functions)
7. [Arguments](#7-arguments)
8. [Expressions](#8-expressions)
9. [Embedded languages](#9-embedded-languages): [SVG](#91-svg),
   [Shapes](#92-shapes), [Paint](#93-paint)
10. [Directive values](#10-directive-values)
11. [Error recovery](#11-error-recovery)

## Principles

1. **Cells are elements.** One rule set runs once for each cell.
2. **Counting starts at 1**, as in CSS `sibling-index()`: `@i`, `@n`,
   and `n`, `i` and `k*n` in the embedded languages.
3. **`@` belongs to the doodle.** In `@svg`, `@shape` and `@scene`, `@`
   functions run per cell and per copy before the language reads its
   body; bare names belong to the language. `@paint` takes no `@` and
   reads the cell through `$name`.
4. **One body.** The embedded languages share rows, blocks, `match` and
   `name*N` copies (§9).
5. **Same code and seed, same picture.**
6. **The rest is CSS.** What css-doodle does not define reaches the
   browser unchanged. This includes native `random()`, which the seed
   does not reach; `@r()` and `random()` in `$()` follow the seed.

## Notation

The grammar is written in Extended Backus–Naur Form: `a = b` defines
`a`, `'x'` is literal text, `a | b` is a choice, `[ a ]` is optional,
`{ a }` repeats zero or more times, and `( a )` groups. A name that no
production defines is described in the text or has its usual meaning in
CSS or SVG. `text` is any run of tokens the production around it does
not claim, and `raw-text` a run the language does not parse.

*Top level* is outside parentheses, lookup brackets and quotes;
*adjacent* is with no whitespace between. In examples, `a ≡ b` reads `a`
as `b`, and `a ⇒ b` gives `b` for `a`.

## 1. Tokens

```
number    = ( '0x' | '0X' ) hex-digit { hex-digit }
          | [ '-' ] decimal [ exponent ]
decimal   = digits [ '.' [ digits ] ] | '.' digits
exponent  = ( 'e' | 'E' ) [ '+' | '-' ] digits
digits    = digit { digit }
symbol    = one of  : ; , ( ) [ ] { } + - * / % ^ = < > & | ! ? ~ _ @ " ' ` π ± ß ≤ ≥ ≠ ∆
word      = run of characters that are not whitespace, digits or symbols
```

- **Signs.** A `-` before a digit is a sign unless a number, word, `)`
  or `]` directly precedes it: `a -1` is two tokens, `a-1` three.
- **Boundaries.** A digit ends a word, as does a `.` before a digit; a
  number ends where it cannot continue. `h1`, `a.5` and `10px` are two
  tokens each.
- **Quotes** keep whitespace as written; calls inside them still run.
- **Whitespace** collapses to one space, dropped around `;` `,` `{` `}`,
  after `:` `(` `[` and before `)` `]`. `a (b)` and `a(b)` differ.
- **Comments.** `/* … */` is whitespace and the only comment. A `//`
  that starts a line or follows `;`, `{` or `}` is reported.

## 2. Statements

```
doodle           = { top-statement }
top-statement    = declaration | at-statement | keyframes | definition
                 | selector-block | conditional-block | ';'
nested-statement = declaration | keyframes | definition
                 | selector-block | conditional-block | ';'
```

A statement is a block when its first top-level `{` comes before any
top-level `;` or `}`.

### Declarations

```
declaration = property { ',' property } ':' value [ ';' ]
property    = directive | css-property
directive   = '@grid' | '@size' | '@gap' | '@place'
            | '@shape' | '@content' | '@seed' | '@use'
```

The property runs to the first top-level `:`, the value to the next
top-level `;` or `}`. A directive is read by css-doodle itself, and §10
specifies the values of `@grid`, `@size`, `@gap` and `@place`; every
other property is emitted as CSS. Outside a function call (§6), braces
in parentheses, `(box { size: 1 })`, work only in a custom property.

Several properties take one comma-separated part of the value each when
the counts match, else the whole value each: `--x, --y: 1, 2` ≡
`--x: 1; --y: 2`.

**`@use`** inserts the statements stored in a custom property,
`@use: var(--rule)`; `@use: addon/vines` first loads that addon from
`@css-doodle/addons`, and `@use: addon@2.0.0/vines` loads it from that
release, with a version of one to three numbers. Inserted text calls the
sheet's functions, and the ones it defines stay inside it. A property
that reads empty is reported: a browser with CSS `@function` empties a
page property that holds `--name(`, so define functions in the doodle.

### Function definitions

```css
--twice(x): $(x * 2);
--dot(r, c = red): circle { r: $r; fill: $c }
--dots(): { $dot(1) $dot(2, blue) }

width: $twice(3)px;
background: @svg(viewBox: 0 0 10 10; $dots());
```

```
definition    = '--' name '(' [ parameter { ',' parameter } ] ')' ':' function-body
parameter     = name [ '=' text ]
function-body = '{' text '}' | nested-statement
```

**Definition.** `--name(params):` at the top level or in a block defines
a function for the whole doodle and emits nothing; inside `@svg()` it is
local to that image. The body is the text in braces, else one statement.
The name is letters, digits, `_`, and `-` between words, read whole.

**Call.** `$name(args)` pastes the body before parsing, so the body
works wherever its text would. In the body `$p` is the argument for `p`;
a missing one takes its default, which may read the parameters before
it, `--box(w, h = $w)`.

**Arguments** paste as written, except:

- A whole argument in parentheses with a comma inside is one list, and
  the parentheses drop, as for built-ins (§7).
- Inside `$()` and `@match()` tests, a bare `p` is the argument too,
  each argument is parenthesized, and a bare `inc(3)` calls `--inc()`
  unless a built-in has the name.
- In the arguments of a `$name()` call and in a default, a bare `p` is
  the argument unless a `:` follows it, a number comes right before it,
  or a dash joins it to a word.
- An argument with a random or picking call is worked out once, where
  the call is.

**Result.** A body of `result` declarations alone gives the last one's
value, as a CSS `@function` does. In `@paint`, `@scene` and a body kept
in parentheses, `--w: ( … )`, a call passes values instead: see
[User functions](languages.md#user-functions).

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

```
at-statement = '@' text ';'
```

A statement that starts with `@` and has no top-level `:`, such as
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
keyframes = '@keyframes' name '{' { keyframe } '}'
keyframe  = value '{' { declaration } '}'
```

The value that heads a keyframe may call functions.

## 3. Selectors

```css
:hover  { background: red; }
::after { content: ''; }
span    { color: blue; }
.dark & { opacity: .5; }
```

```
selector-block = selector { ',' selector } '{' { nested-statement } '}'
```

A block whose head does not start with `@` is a selector block. Its
subject is the current cell, `&`, and each of its selectors resolves
against the selector of the enclosing block:

| Selector                | Resolves to                                     |
| ----------------------- | ----------------------------------------------- |
| `:doodle`, `:container` | the component, the grid container; never nested |
| contains `&`            | itself, each `&` replaced by the outer selector |
| starts with `:`         | the outer selector with it appended             |
| any other               | a descendant of the outer selector              |

A rule of only `:doodle` and `:container` is generated once, not per
cell.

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
conditional-block = condition '{' { nested-statement } '}'
condition         = cell-condition { ',' cell-condition }
                  | '@' name { segment }
cell-condition    = cell-selector { cell-selector } [ pseudo ]
cell-selector     = '@' name [ 'not' ] [ '(' arguments ')' ]
segment           = keyword | '(' arguments ')'
keyword           = run of tokens without whitespace or parentheses
```

### Cell selectors

A cell selector applies its statements to the cells it matches.

| Selector                                   | Matches                             |
| ------------------------------------------ | ----------------------------------- |
| `@at(x, y)`                                | the cell in column `x` and row `y`  |
| `@nth(an+b)`                               | cells by index                      |
| `@row(an+b)`, `@col(an+b)`, `@depth(an+b)` | cells by row, column or depth level |
| `@odd`, `@even`                            | a checkerboard: `@odd` where `x + y` is even, `@even` the other cells |
| `@random(ratio)`                           | cells drawn at random               |
| `@match(expression)`                       | cells where the expression holds    |
| `@cell(test, …)`                           | cells that pass any test: `even`, `odd`, `an+b`, `random .3` or an expression, `@cell(1, x > y)`; with no test, every cell |

- `not` before the arguments inverts the test: `@cell not (x = y)`.
- Selectors in a row must all match: `@row(1) @col(2)`.
- A pseudo-class or pseudo-element after them applies to the cell:
  `@nth(1)::after`.
- A comma lists alternatives, the first match winning.

### At-rules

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
function-call  = ( '@' | '$' ) fname [ '(' arguments ')' | '.' function-call ]
               | '$' [ '.' fname ] '(' arguments ')'
fname          = name-start { name-character }
name-start     = letter | digit | '_' | '%' | '-'
name-character = letter | digit | '_' | '.' | '%' | '-'
```

`@` or `$` starts a call only when a name is adjacent to it, or, for
`$`, a `(`.

- **Expressions.** `$(expr)` evaluates an expression (§8), and a unit
  adjacent after it is appended.
- **Variables.** `$name` reads the variable `name` (§8).
- **User functions.** `$name()` calls the function `--name()` (§2) and
  composes as a built-in does.
- **Digits** in a name split off as the first argument. `Math` names
  keep them, and `@doodle`, `@paint` and `@scene` read them as a size.
- **Composition.** A `.` before a letter composes calls, rightmost
  first, or calls a variant, `@plot.scatter()`; a single name there that
  is no function is text.
- **Trailing dashes.** Neither `@name` nor `$name` ends in `-`: `@i-$b`
  is `@i - $b`.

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
argument  = { text | function-call | custom-property }
```

Arguments split at top-level commas, and whitespace belongs to the
argument: `@p(a b, c)` has two.

- **Grouping.** `(…)`, `"…"` or `'…'` around a whole argument is removed
  and the content passed as one unit.
- **Custom properties.** An argument starting with `--x` refers to that
  custom property.
- **Plus or minus.** `±x` expands into two arguments, `-x` and `x`.
- **Backticks** read as double quotes, so a doodle fits in an HTML
  attribute.
- **Weights.** In a pick, `@p`, `@P`, `@pn` and the rest, ` xN` after an
  argument stands for N copies: `@p(red x3, blue)` picks red three times
  in four.
- **Indexed picks.** In `@p`, `k:` before the arguments picks item `k`,
  counted from 1 and wrapping: `@p(@i: red, blue)` alternates. A lone
  item is composed and picked from: `@p(@i: @palette(5))`.
- **Keyed draws.** In `@r` and `@ri`, `k:` before the arguments keys the
  draw: the same key gives the same number and takes nothing from the
  seed's stream, so `@r(@i: 10, 50)` is one number per cell.
- **Raw bodies.** `@doodle`, `@paint` and `@scene` take a raw body up to
  the matching `)`; `@svg` reads an SVG body (§9.1); `@raw` keeps its
  text as written, its functions run.

## 8. Expressions

One language serves `$(…)`, `@match`, `@cell`, `@random`, the `k:` of
`@p` and `@r`, and the `@shape` commands. `@paint` and `@scene` use a
GLSL-oriented one (§9.3).

```
expression = operand { operator operand }
operand    = { '+' | '-' | '!' | 'not' } ( number | identifier | lookup | call | '(' expression ')' )
lookup     = identifier '[' expression [ ',' expression ] ']'
call       = identifier { '.' identifier } '(' [ expression { ( ',' | ':' ) expression } ] ')'
identifier = 'π' | ( letter | '_' ) { letter | digit | '_' }
```

### Operators

| Level | Operators                 | Operation                   |
| ----: | ------------------------- | --------------------------- |
|     1 | `!`                       | not (prefix)                |
|     2 | `^` `**`                  | power                       |
|     3 | adjacent values, `2x`     | multiply                    |
|     4 | `-` `+`                   | sign (prefix)               |
|     5 | `*` `/` `%`               | multiply, divide, remainder |
|     6 | `+` `-`                   | add, subtract               |
|     7 | `<<` `>>`                 | shift                       |
|     8 | `&`                       | bitwise and                 |
|     9 | `\|`                      | bitwise or                  |
|    10 | `<` `>` `<=` `>=` `≤` `≥` | order, gives `1` or `0`     |
|    11 | `=` `==` `!=` `≠`         | equality, gives `1` or `0`  |
|    12 | `not`                     | not (prefix)                |
|    13 | `&&` `and`                | and, short-circuit          |
|    14 | `\|\|` `or`               | or, short-circuit           |

An `operator` is any of these that is not a prefix. Level 1 binds
tightest. Operators of one level run left to right, `^` right to left.
`&&` and `||` return the deciding operand, `%` takes the sign of the
left operand, and comparisons chain: `0 < x < 1`.

### Evaluation

- **Everything is a number.** A variable's unit drops; a unit written on
  a number is kept as CSS math, and is `0` where only a number fits,
  except a percentage, which reads its number.
- **Adjacent values multiply**: `2x`, `2(3)`, `2π`. A space ends the
  product and makes a list, which reads as its first value.
- **Names** are looked up in the context, then among `π`, `random`,
  `gcd`, `match` and the GLSL functions `mod`, `fract`, `clamp`, `mix`,
  `step`, `smoothstep`, `radians`, `degrees` and `atan`, then in
  JavaScript's `Math`. `a-b` is one name if the context defines it, else
  `a - b`. Inside a call, `deg`, `grad`, `turn` and `rad` are
  radians.
- **Calls chain** right to left: `tan.cos.sin(x)`.
- **Branches.** `match(t1: v1, t2: v2, …, else: v)` gives the value
  after the first test that holds, else the last value or `0`, and
  evaluates only that branch; `else:` may be left out.
  `pick(k: a, b, …)` is the indexed `@p`.
- **`random()`** draws from the doodle's seed each time the formula
  runs, as at every point of a shape; elsewhere write `@r`, which runs
  first. In a selector it is the draw `@random` makes.
- **No errors.** Unknown names, cycles and missing operands read as `0`,
  and comparisons take a difference below `1e-9` as none.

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

### Live values

Math around a `var()`, such as `@t`, is written out as CSS math. Shifts,
bitwise operators and functions other than CSS's, the GLSL set, `match`
and `pick` read as `0`; a live value where a number is required is
dropped.

```text
$(@t / 10)deg            ⇒  calc((var(--cssd-utime) / 10) * 1deg)
@r(@t)                   ≡  @r()
```

### Lookups

`name[x, y]` is the `--name` of the cell in that column and row, and
`name[i]` that of the cell with that index. Here each cell adds the one
on its left and the one above:

```css
@grid: 5x4;
:doodle { --num: 1; }
--num: $(num[x - 1, y] + num[x, y - 1]);
```

- **Order.** Cells are composed in reading order, so a lookup reaches the
  cells before this one. For a later cell, and past the edge of the grid,
  it gives the value `:doodle` sets, else `0`.
- **The value** is worked out in the cell it belongs to, with the `x`, `y`
  and live values of that cell.
- **Positions** count from 1 and are rounded. In a grid with depth, `x, y`
  is a cell of the same level.

A lookup in `@paint` or `@scene` reads a [state](languages.md#state).

### Contexts

The context of an expression is the set of names it sees.

- **`$(…)`** sees the custom properties without `--` declared above it
  and those of `:doodle` and `:container`, the `--name` rows of an
  enclosing `@svg`, then the cell variables below, and in a copy or `@m`
  its `n`, `nx`, `ny` and `N`. The result is rounded to 12 significant
  digits. A lone name, `$c`, passes a value that is not arithmetic
  through: with `--c: tomato`, `$c` is `tomato`.
- **`Math` functions**, `@abs(…)` or `@sin(…)`, see what `$(…)` sees.
- **`@match`, `@cell` and `@random`** see the custom properties and the
  cell variables. `@random(ratio)` defaults to `.5`; below `1` it is a
  probability, from `1` up a count of cells.
- **`@up(…)`** reads its arguments one `@m` out: `@m3(@m2(@up.n))` ⇒
  `1,1,2,2,3,3`.
- **`@shape`** sees the shape commands.

| Cell variable | Value                                |
| ------------- | ------------------------------------ |
| `x`, `y`      | column and row, from 1               |
| `X`, `Y`      | number of columns and rows           |
| `z`, `Z`      | depth from 1, number of depth levels |
| `i`, `I`      | cell index from 1, cell count        |
| `dx`, `dy`    | offset from the grid center          |

## 9. Embedded languages

`@svg`, `@shape`, `@scene` and `@paint` share the tokens of §1 and one
body:

```
body  = { row | block | match | ';' }
row   = name { ',' name } ':' value [ ';' ]
block = head '{' ( body | raw-text ) '}'
match = 'match' '(' expression ')' '{' body '}'
      | 'match' '{' { expression '{' body '}' } [ 'else' '{' body '}' ] '}'
```

Each language defines its heads, values and expressions, and which block
bodies stay raw text, as `style { … }` in SVG. The body of a `match` is
that of the language around it. The grammars follow;
[Embedded Languages](languages.md) says what they mean.

- **Several names** take a part of the value each when it has as many
  parts as names, else the whole value each. Each language splits a
  value its own way.
- **`match`** runs its body where the test holds, or the first arm whose
  test holds, else `else`. `@svg` writes `@match(test)`, without arms.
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
svg-body     = { svg-block | svg-match | svg-style | svg-element | svg-row }
svg-block    = svg-selector { ',' svg-selector } '{' svg-body '}'
svg-match    = '@match' '(' expression ')' '{' svg-body '}'
svg-style    = 'style' [ css-selector ] '{' raw-text '}'
svg-element  = name [ ';' ]
svg-selector = element { [ '>' ] element }
element      = name { '#' id | '.' class } [ '*' count ]
count        = number | number 'x' number | number '-' number
svg-row      = attribute { ',' attribute } ':' ( value | svg-block ) [ ';' ]
             | 'style' [ css-property ] ':' ( value | '{' raw-text '}' ) [ ';' ]
             | 'animate' attribute ':' value { ';' value } [ '/' timing ] [ ';' ]
             | 'draw' ':' timing [ ';' ]
             | 'stops' ':' stop { ',' stop } [ ';' ]
timing       = { duration | delay | repeat-count | easing | fill | calc-mode }
stop         = css-color [ number ]
```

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
shape-directive = shape-preset | 'none'
shape-body      = { shape-row | shape | match }
shape-row       = [ '-' ] name { ',' [ '-' ] name } ':' value [ ';' ]
shape           = shape-head [ '{' shape-body '}' ] [ ';' ]
shape-head      = kind [ '#' id ] [ copies ]
                | kind copies '#' id
                | '#' id [ copies ]
                | shape-group shape-head
kind            = shape-group | shape-name { value } | '(' shape-body ')'
shape-group     = 'union' | 'subtract' | 'intersect' | 'exclude'
copies          = '*' integer [ 'x' integer ]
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
paint-body  = { paint-row | loop | match | texture | state }
paint-row   = target { ',' target } [ '+' | '-' | '*' | '/' ] ':' paint-value [ ';' ]
target      = name [ '.' swizzle ]
loop        = name '*' loop-count { name '*' loop-count } '{' paint-body '}'
loop-count  = ( integer | name ) [ '-' ( integer | name ) ]
texture     = name '{' doodle '}'
state       = 'state' [ copies ] '{' { from | paint-row | loop | match } '}'
from        = 'from' '{' paint-body '}'
paint-value = css-color | expression { ',' expression }
```

## 10. Directive values

### @grid

```css
@grid: 8x8 / 200px +1.1 _10px ß1px solid #000;
```

```
grid-value = { flag } grid { flag | modifier }
grid       = number [ separator number [ separator number ] ]
separator  = 'x' | 'X' | ',' | '，'
flag       = 'row' | 'col' | 'p3d' | 'noclip' | 'border' [ ':' css-color ]
modifier   = '/' size-value [ '/' value ]
           | ( '+' | '~' | '*' | '*h' | '^' | '∆' | '_' | '|' | 'ß' ) value
```

The numbers of `grid` are the columns, rows and depth.

| Modifier  | Sets                                                 |
| --------- | ---------------------------------------------------- |
| `/ a / b` | `@size` to `a`, then a fill `b`                      |
| `+`       | `scale`                                              |
| `~`       | `translate`                                          |
| `*`       | `rotate`                                             |
| `*h`      | `hue-rotate()`                                       |
| `^`       | the size of the grid, by a factor or an added length |
| `∆`       | `perspective`                                        |
| `_`       | the gap, as `@gap`                                   |
| `\|`      | `backdrop-filter`                                    |
| `ß`       | the border                                           |

A modifier's value runs to the next modifier symbol, spaces included;
`*h` takes its value after a space, `*h 30`.

| Flag     | Effect                                          |
| -------- | ----------------------------------------------- |
| `row`    | lays the cells out in one row                   |
| `col`    | lays the cells out in one column                |
| `p3d`    | sets `transform-style: preserve-3d` on the grid |
| `noclip` | lets cells draw outside the doodle              |
| `border` | is `ß 1px solid`, in the color given            |

Flags are whole words, allowed anywhere. The `grid` attribute and the
`grid:` and `marks:` of a `@paint` read the dimensions alone.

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

```
gap-value   = length [ length ] [ rule ] | rule
place-value = position { ',' position }
```

**`@gap`** takes one or two lengths, then optionally a rule drawn in the
gap, written as a border shorthand; a rule with no width fills the gap.

**`@place`** reads `left`, `right`, `top` and `bottom` as `0%` or `100%`
on their axis and `center` as `50%`; the remaining values fill x, then
y, both `50%` by default. A `@tile` piece reads as its center. `safe`
sets `place-self` to `center`. A list of points, `x y, x y, …`, puts the
nth cell on the nth point and hides the cells past its end.

### Others

```
an-plus-b = [ '+' | '-' ] term { ( '+' | '-' ) term } | 'even' | 'odd'
term      = number | [ number [ '*' ] ] 'n'
dir       = [ 'auto' | 'reverse' ] [ expression [ 'deg' | 'rad' | 'grad' | 'turn' ] ]
```

`@nth`, `@row`, `@col` and `@depth` match a cell that satisfies any of
their `an-plus-b`. `dir` turns the cells of a
[`@plot`](languages.md#plot).

## 11. Error recovery

No error is fatal: every input produces a doodle, unknown properties and
at-rules pass through, and an unknown function emits as `@name`. In
`@paint` and `@scene` an undeclared name reads 0.

Problems are reported once per component. Among them are an unclosed
`(`, `{` or quote, a missing part, an unknown or unused name, a
misplaced statement, a value that cannot be read, an expression part
that cannot be placed, a `//` comment, a `@use` of an empty property,
and a function, `@use` or shape `#id` that reaches itself.
