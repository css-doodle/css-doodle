import test from 'node:test';
import assert from 'node:assert/strict';

import { loadGoogleFontEmbed } from '../../src/component/google-font.js';

const face = (weight, file, range) => `/* latin */
@font-face {
  font-family: 'Some Font';
  font-style: normal;
  font-weight: ${weight};
  font-display: swap;
  src: url(https://fonts.gstatic.com/${file}.woff2) format('woff2');
  unicode-range: ${range};
}
`;

async function embed(name, css) {
    let asked = [], warned = [], { fetch } = globalThis, { warn } = console;
    globalThis.fetch = async url => {
        asked.push(url);
        return { ok: true, text: async () => css, bytes: async () => ({ toBase64: () => url.match(/(\w+)\.woff2/)[1] }) };
    };
    console.warn = (...args) => warned.push(args);
    try {
        return { css: await loadGoogleFontEmbed([name]), asked: asked.slice(1), warned };
    } finally {
        Object.assign(globalThis, { fetch });
        console.warn = warn;
    }
}

test('weights that share a file are embedded once, as a range', async () => {
    let { css, asked } = await embed('A', face(400, 'latin', 'U+0-FF') + face(700, 'latin', 'U+0-FF') + face(400, 'greek', 'U+370-3FF'));
    assert.deepEqual(asked, ['https://fonts.gstatic.com/latin.woff2', 'https://fonts.gstatic.com/greek.woff2']);
    let [latin, greek, ...rest] = css.split(/(?=@font-face)/);
    assert.equal(rest.length, 0);
    assert.match(latin, /font-weight:400 700;[^]*url\(data:font\/woff2;base64,latin\)[^]*unicode-range: U\+0-FF;/);
    assert.match(greek, /font-weight:400 400;[^]*url\(data:font\/woff2;base64,greek\)/);
    assert.match(css, /font-family: 'Some Font';/);
    assert.doesNotMatch(css, /gstatic|font-display/);
});

test('a variable font keeps its weight range', async () => {
    let { css } = await embed('B', face('100 900', 'latin', 'U+0-FF'));
    assert.match(css, /font-weight:100 900;/);
});

test('a stylesheet without fonts warns and embeds nothing', async () => {
    let { css, warned } = await embed('C', '/* nothing */');
    assert.equal(css, '');
    assert.equal(warned.length, 1);
});
