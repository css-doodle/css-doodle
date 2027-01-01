<a href="https://css-doodle.com"><img src="docs/images/hero-v5.webp" alt="a row of flowers and their leaves drawn in one unbroken line over watercolour washes, the big red one being the css-doodle logo, drawn with css-doodle"></a>

<h1>css-doodle</h1>

A web component for visual art & creative coding.
Write CSS rules for one cell, and they run for every cell of a grid,
with values that can change from cell to cell. The same CSS-like syntax also draws
[shapes](https://css-doodle.com/reference/function-shape/), [SVG](https://css-doodle.com/reference/function-svg/),
[shaders](https://css-doodle.com/reference/function-paint/) and [3D scenes](https://css-doodle.com/reference/function-scene/),
still or moving.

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

<a href="https://css-doodle.com/new/?code=%40grid%3A%204%20%2F%20480px%20%2F%20%23fafafa%20%2B.75%3B%0Aborder-radius%3A%20%40pn(100%25%200%2C%200%20100%25%2C%2050%25)%3B%0Aborder%3A%208px%20solid%3B"><img src="docs/images/example-v2.webp" alt="The code &lt;css-doodle&gt; @grid: 4 / 480px / #fafafa +.75; border-radius: @pn(100% 0, 0 100%, 50%); border: 8px solid; &lt;/css-doodle&gt; next to its result, a 4 by 4 grid of leaf shapes and circles in black outline on pale grey"></a>

## Usage

```html
<script src="https://cdn.jsdelivr.net/npm/css-doodle"></script>
```

Or run `npm install css-doodle`, then `import 'css-doodle'`.
After that, `<css-doodle>` works anywhere in your HTML.

## Tools

* [Playground](https://css-doodle.com/new/): write and share doodles in the browser
* [Shapes](https://css-doodle.com/shapes/): edit CSS shapes and copy them as a `clip-path`
* [SVG playground](https://css-doodle.com/svg/): write SVG with the same CSS-like syntax
* [CLI](https://github.com/css-doodle/cli): preview a file as you edit it, export images and videos
* [Addons](https://css-doodle.com/addons/): extra functions, such as vine ornaments and wallpaper tiles
* [MCP server](https://css-doodle.com/mcp-server/): let an AI assistant read the docs and check its code

## Articles and talks

* **[An Introduction to css-doodle](https://yuanchuan.dev/an-introduction-to-css-doodle)**<br>
  Article by Yuan Chuan, 2024. How the project started, from recreating a Dribbble
  pattern with a grid of elements to a tool for generative art. Written up from a
  Groove meetup talk; the [slides](https://github.com/yuanchuan/intro-to-css-doodle) are on GitHub.
* **[Experimenting A New Syntax To Write SVG](https://yuanchuan.dev/experimenting-a-new-syntax-to-write-svg)**<br>
  Article by Yuan Chuan, 2022. The idea behind `@svg`: writing SVG with CSS syntax.
* **[Arte generativo con CSS](https://www.youtube.com/watch?v=KKg6Uo1pVLU)**<br>
  Talk by [Sonia Ruiz](https://yunevk.github.io/) at Front Fest 2020, in Spanish (31 min).
  An introduction to generative art made with CSS, then the css-doodle basics.
* **[How to Draw Patterns with CSS Using CSS Doodle](https://webdesign.tutsplus.com/how-to-draw-patterns-with-css-using-css-doodle--cms-33110t)**<br>
  Tutorial by Adi Purdila on Envato Tuts+, 2019. Installs css-doodle, then builds
  four demos step by step with `@grid`, `@size` and random values from `@r()`.

## Who uses css-doodle

* [Tabbied](https://tabbied.com): generated patterns for prints and wallpapers

## Support

If css-doodle is useful to you, consider supporting it on
[Open Collective](https://opencollective.com/css-doodle). Thank you to everyone who does! 🙏

<a href="https://opencollective.com/css-doodle"><img alt="Sponsors of css-doodle" src="https://opencollective.com/css-doodle/sponsors.svg?avatarHeight=48&button=false&width=60"><img alt="Backers of css-doodle" src="https://opencollective.com/css-doodle/backers.svg?avatarHeight=48&button=false&width=760"></a>
