<a href="https://css-doodle.com"><img src="docs/images/hero-v5.webp" alt="a row of flowers and their leaves drawn in one unbroken line over watercolour washes, the big red one being the css-doodle logo, drawn with css-doodle"></a>

<h1>css-doodle</h1>

A web component for visual art and creative coding with CSS.
Write CSS rules for a grid of cells, mix in randomness and math,
and draw generative patterns, backgrounds, icons and decorations.

<p>
  <a href="https://www.npmjs.com/package/css-doodle"><img alt="npm" src="https://img.shields.io/npm/v/css-doodle?color=72bbf9&label=npm"></a>
  <a href="LICENSE"><img alt="MPL-2.0 license" src="https://img.shields.io/github/license/css-doodle/css-doodle?color=7657ff"></a>
  <a href="https://opencollective.com/css-doodle"><img alt="Open Collective backers" src="https://img.shields.io/opencollective/backers/css-doodle?color=f2a6fa"></a>
</p>

<p>
  <a href="https://css-doodle.com">Website</a> ·
  <a href="https://css-doodle.com/getting-started/">Getting started</a> ·
  <a href="https://css-doodle.com/reference/">Reference</a> ·
  <a href="https://css-doodle.com/new/">Playground</a> ·
  <a href="https://css-doodle.com/discover/">Discover</a>
</p>

## Example

Thirty circles twisting into a spiral:

```html
<css-doodle>
  @grid: 30x1 / 600px;
  @place: @plot(r: .07; turn: 1.5);
  @size: @i(*3%);
  border: 2px solid;
  border-radius: 50%;
</css-doodle>
```

[Open it in the playground](https://css-doodle.com/new/?code=%40grid%3A%2030x1%20%2F%20600px%3B%0A%40place%3A%20%40plot%28r%3A%20.07%3B%20turn%3A%201.5%29%3B%0A%40size%3A%20%40i%28*3%25%29%3B%0Aborder%3A%202px%20solid%3B%0Aborder-radius%3A%2050%25%3B)

## Tools

* [Playground](https://css-doodle.com/new/): write and share doodles in the browser
* [Shapes](https://css-doodle.com/shapes/): discover new CSS polygon shapes
* [SVG playground](https://css-doodle.com/svg/): generate SVG code with the same syntax
* [cssd](https://github.com/css-doodle/cli): command-line preview and image/video export

## Articles and talks

* **[An Introduction to css-doodle](https://yuanchuan.dev/an-introduction-to-css-doodle)**<br>
  Article by Yuan Chuan, 2024. How the project started, from recreating a Dribbble
  pattern with a grid of elements to a tool for generative art. Written up from a
  Groove meetup talk; the [slides](https://github.com/yuanchuan/intro-to-css-doodle) are on GitHub.
* **[Experimenting A New Syntax To Write SVG](https://yuanchuan.dev/experimenting-a-new-syntax-to-write-svg)**<br>
  Article by Yuan Chuan, 2022. The idea behind `@svg`: writing SVG with CSS syntax.
* **[Arte generativo con CSS](https://www.youtube.com/watch?v=KKg6Uo1pVLU)**<br>
  Talk by Sonia Ruiz, 2020, in Spanish (31 min). An introduction to generative
  art, where algorithms produce the work, made with CSS.
* **[How to Draw Patterns with CSS Using CSS Doodle](https://webdesign.tutsplus.com/how-to-draw-patterns-with-css-using-css-doodle--cms-33110t)**<br>
  Tutorial by Adi Purdila on Envato Tuts+, 2019. Installs css-doodle, then builds
  four demos step by step with `@grid`, `@size` and random values from `@r()`.

## Who uses css-doodle

* [Tabbied](https://tabbied.com): generated patterns for prints and wallpapers

## Support

If css-doodle is useful to you, consider supporting it on
[Open Collective](https://opencollective.com/css-doodle). Thank you to everyone who does! 🙏

<a href="https://opencollective.com/css-doodle"><img alt="Sponsors of css-doodle" src="https://opencollective.com/css-doodle/sponsors.svg?avatarHeight=48&button=false&width=60"><img alt="Backers of css-doodle" src="https://opencollective.com/css-doodle/backers.svg?avatarHeight=48&button=false&width=760"></a>
