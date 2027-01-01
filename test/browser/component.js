import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, mount, settle, decode, colorAt, hex, near, painted, within, frames, difference } from './chrome.js';

let chrome;
before(async () => chrome = await launch());
after(() => chrome?.close());

async function shot(page, el) {
    let { png } = await settle(page, el);
    return { png, image: await decode(page, png) };
}

function assertColor(image, x, y, color) {
    let actual = colorAt(image, x, y);
    assert.ok(near(actual, hex(color)), `${x},${y} is rgb(${actual}), not ${color}`);
}

const next = (el, name) => el.evaluate((el, name) => {
    el.next = new Promise(resolve => el.addEventListener(name, resolve, { once: true }));
}, name);

// stands in for @css-doodle/addons@2 on jsDelivr
const sweep = `customElements.whenDefined('css-doodle').then(() => {
    customElements.get('css-doodle').use('sweep', {
        value: ([from, to]) => 'linear-gradient(90deg, ' + from + ', ' + to + ')',
    });
});`;

async function serveAddons(page, { down = [], hung = [] } = {}) {
    let asked = [];
    await page.route(/\/@css-doodle\/addons@\d+\/[^/]+\.js$/, route => {
        let [, host, name] = route.request().url().match(/\/\/([^/]+).*\/([^/]+)\.js$/);
        asked.push(`${host}/${name}`);
        if (hung.includes(host)) return;
        return ['sweep', 'sweeps'].includes(name) && !down.includes(host)
            ? route.fulfill({ body: sweep, contentType: 'text/javascript' })
            : route.fulfill({ status: 404 });
    });
    return asked;
}

// raw GLSL reaches a doodle through a shader addon: @stripes(alpha), 10px stripes at dpr 2
const stripes = page => page.evaluate(() => customElements.whenDefined('css-doodle').then(CSSDoodle => CSSDoodle.use('stripes', {
    shader: alpha => `void main() { FragColor = vec4(vec3(step(.5, fract(gl_FragCoord.x / 20.))), ${alpha}); }`,
})));

const arrived = el => within(el.evaluate(el => el.next.then(() => {})), 10000, 'no event');

// two screenshots some frames apart
async function moving(page, el) {
    let a = await el.screenshot();
    await page.waitForTimeout(300);
    return !a.equals(await el.screenshot());
}

describe('component', { concurrency: 4 }, () => {
    test('a new seed redraws, and the old one draws the same picture again', () => chrome.withPage(async page => {
        let el = await mount(page, '@grid: 6 / 120px; background: @p(red, gold, teal, #333);', { seed: 1 });
        let first = await shot(page, el);
        await next(el, 'update');
        await el.evaluate(el => el.seed = 2);
        await arrived(el);
        let second = await shot(page, el);
        assert.ok(!first.png.equals(second.png), 'seed 2 drew the seed 1 picture');
        await next(el, 'update');
        await el.evaluate(el => el.seed = 1);
        await arrived(el);
        assert.ok(first.png.equals((await shot(page, el)).png), 'seed 1 drew a different picture');
    }));

    test('the grid attribute rebuilds the grid', () => chrome.withPage(async page => {
        let el = await mount(page, '@size: 10px; background: #09f;', { grid: 5 });
        assert.equal(await el.evaluate(el => el.shadowRoot.querySelectorAll('cell').length), 25);
        await next(el, 'update');
        await el.evaluate(el => el.grid = '3x2');
        await arrived(el);
        assert.equal(await el.evaluate(el => el.shadowRoot.querySelectorAll('cell').length), 6);
    }));

    test('the grid, export() and addons keep the names the docs give', () => chrome.withPage(async page => {
        await page.evaluate(() => customElements.whenDefined('css-doodle').then(CSSDoodle => CSSDoodle.use('names', {
            value: (args, api) => (window.names = Object.keys(api).sort(), window.parts = api.parse('a, b: 1, 2; c; d { e: 3 }'), '1px'),
        })));
        let el = await mount(page, '@grid: 3x2 / 120px; border-width: @names();');
        assert.deepEqual(await el.evaluate(el => el.grid), { x: 3, y: 2, z: 1, count: 6, ratio: 1.5 });
        assert.deepEqual(await el.evaluate(async el => Object.keys(await el.export({ detail: true })).sort()), ['blob', 'height', 'source', 'svg', 'width']);
        assert.deepEqual(await (await mount(page, ':doodle { --n: @tween(wave) }')).evaluate(el => el.diagnostics), [{ message: 'invalid --n', index: 15 }]);
        assert.deepEqual(await page.evaluate(() => names), ['I', 'X', 'Y', 'color', 'i', 'parse', 'random', 'seed', 'split', 'state', 'stream', 'wait', 'warn', 'words', 'x', 'y']);
        assert.deepEqual(await page.evaluate(() => parts), [{ name: 'a', value: '1' }, { name: 'b', value: '2' }, { name: 'c' }, { name: 'd', body: 'e:3' }]);
    }));

    test('update() swaps a @pattern without leaving the old image behind', () => chrome.withPage(async page => {
        let el = await mount(page, '@grid: 2 / 120px; background: @pattern(fill: #f00);');
        assertColor((await shot(page, el)).image, 30, 30, '#f00');
        await next(el, 'update');
        await el.evaluate(el => el.update('@grid: 2 / 120px; background: @pattern(fill: #00f);'));
        await arrived(el);
        assertColor((await shot(page, el)).image, 30, 30, '#00f');
        await next(el, 'update');
        await el.evaluate(el => el.update('@grid: 2 / 120px; background: #0c0;'));
        await arrived(el);
        assertColor((await shot(page, el)).image, 30, 30, '#0c0');
        let left = await el.evaluate(el => [...el.style].filter(name => name.startsWith('--')));
        assert.deepEqual(left, []);
    }));

    test('two update() calls in one task draw the second shader', () => chrome.withPage(async page => {
        let el = await mount(page, '@grid: 1 / 120px; background: #0c0;');
        await next(el, 'update');
        await el.evaluate(el => {
            el.update('@grid: 1 / 120px; background: @paint(fill: #f00);');
            el.update('@grid: 1 / 120px; background: @paint(fill: #00f);');
        });
        await arrived(el);
        assertColor((await shot(page, el)).image, 30, 30, '#00f');
    }));

    test('an addon that loads late redraws the doodles that call it, with the same seed', () => chrome.withPage(async page => {
        let el = await mount(page, '@grid: 1 / 120px; background: @addon-split(1, 0, 0);', {});
        let other = await mount(page, '@grid: 1 / 120px; background: #0c0;');
        let seed = await el.evaluate(el => el.seed);
        await other.evaluate(el => el.before = el.compiled);
        assert.deepEqual(await el.evaluate(el => el.warnings), ['unknown @addon-split()']);
        await page.evaluate(() => customElements.get('css-doodle').use('addon-split', {
            shader: code => `void main() { FragColor = gl_FragCoord.x < u_resolution.x / 2.0 ? vec4(${code}, 1) : vec4(0, 0, 1, 1); }`,
        }));
        let { image } = await shot(page, el);
        assertColor(image, 30, 60, '#f00');
        assertColor(image, 90, 60, '#00f');
        assert.equal(await el.evaluate(el => el.seed), seed);
        assert.ok(await other.evaluate(el => el.before === el.compiled), 'an unrelated doodle redrew');
    }));

    test('a doodle addon that loads late redraws the doodles that call it with a size', () => chrome.withPage(async page => {
        let el = await mount(page, '@grid: 1 / 120px; background: @doodle60.addon-tile(@grid: 1 / 100%; background: #f00;);');
        await page.evaluate(() => customElements.get('css-doodle').use('doodle.addon-tile', {
            doodle: (code, { size }) => ({ code: code + ':doodle { background: #00f; } @size: 50%;', size: size + 'x' + size }),
        }));
        let { image } = await shot(page, el);
        // the 60px tile it gave, repeated: a red cell in the corner of each, on blue
        for (let [x, y] of [[15, 15], [75, 15], [75, 75]]) assertColor(image, x, y, '#f00');
        for (let [x, y] of [[45, 45], [105, 45], [105, 105]]) assertColor(image, x, y, '#00f');
    }));

    test('a value addon registered first draws without a warning', () => chrome.withPage(async page => {
        await page.evaluate(() => customElements.get('css-doodle').use('addon-fill', {
            value: ([color], { i }) => i == 1 ? color : '#00f',
        }));
        let el = await mount(page, '@grid: 2x1 / 120px; background: @addon-fill(#0c0);');
        assert.deepEqual(await el.evaluate(el => el.warnings), []);
        let { image } = await shot(page, el);
        assertColor(image, 30, 60, '#0c0');
        assertColor(image, 90, 60, '#00f');
    }));

    test('a value addon reads a var() the page sets, and warns about one it cannot see', () => chrome.withPage(async page => {
        await page.addStyleTag({ content: 'css-doodle { --brand: #0c0 }' });
        await page.evaluate(() => customElements.get('css-doodle').use('addon-rgb', {
            value: ([name], { color, warn }) => color(name)?.slice(0, 3).join(' ') ?? (warn(`invalid color ${name}`), ''),
        }));
        let el = await mount(page, '@grid: 1 / 120px; --a: #0c0; --b: @addon-rgb(var(--brand)); --c: @addon-rgb(var(--a));');
        assert.deepEqual(await el.evaluate(el => el.warnings), ['invalid color var(--a)']);
        let b = await el.evaluate(el => getComputedStyle(el.shadowRoot.querySelector('cell')).getPropertyValue('--b').trim());
        assert.equal(b, '0 0.8 0');
    }));

    test('a value addon that waits draws again, with the same seed, when the promise settles', () => chrome.withPage(async page => {
        await page.evaluate(() => {
            let color, ready = new Promise(resolve => window.finish = resolve);
            ready.then(value => color = value);
            customElements.get('css-doodle').use('addon-wait', {
                value: (args, { wait }) => color ?? (wait(ready), '#00f'),
            });
        });
        let el = await mount(page, '@grid: 1 / 120px; background: @addon-wait(); --r: @r(1);');
        assertColor((await shot(page, el)).image, 60, 60, '#00f');
        let read = el => [el.seed, getComputedStyle(el.shadowRoot.querySelector('cell')).getPropertyValue('--r')];
        let before = await el.evaluate(read);
        assert.notEqual(before[1], '');
        await page.evaluate(() => window.finish('#0c0'));
        await page.waitForFunction(el => getComputedStyle(el.shadowRoot.querySelector('cell')).backgroundColor == 'rgb(0, 204, 0)', el);
        assertColor((await shot(page, el)).image, 60, 60, '#0c0');
        assert.deepEqual(await el.evaluate(read), before);
    }));

    test('export() has what an addon waits for, also when that waits again or its code is replaced', () => chrome.withPage(async page => {
        await page.evaluate(() => {
            let done = {};
            customElements.get('css-doodle').use('addon-slow', {
                value: ([key, color], { wait }) => done[key] ? color : (wait(new Promise(resolve => setTimeout(() => resolve(done[key] = true), 200))), '#00f'),
            });
        });
        let read = (code, change) => page.evaluate(async ([code, change]) => {
            let el = document.createElement('css-doodle');
            el.textContent = '@grid: 1 / 120px; background: ' + code;
            document.body.append(el);
            await new Promise(resolve => el.addEventListener('render', resolve, { once: true }));
            let pending = el.export();
            if (change) el.update('@grid: 1 / 120px; background: ' + change);
            let { svg } = await pending;
            el.remove();
            return svg.match(/background:\s*(#\w+)/)[1];
        }, [code, change]);
        assert.equal(await read('@addon-slow(a, #0c0);'), '#0c0');
        assert.equal(await read('@addon-slow(b, @addon-slow(c, #0c0));'), '#0c0');
        assert.equal(await read('@addon-slow(d, #f00);', '@addon-slow(e, #0c0);'), '#0c0');
        assert.equal(await read('#0c0;'), '#0c0');
    }));

    test('a shader variant draws with its own shader', () => chrome.withPage(async page => {
        await page.evaluate(() => {
            let CSSDoodle = customElements.get('css-doodle');
            CSSDoodle.use('addon-tint', { shader: () => 'void main() { FragColor = vec4(1, 0, 0, 1); }' });
            CSSDoodle.use('addon-tint.blue', { shader: () => 'void main() { FragColor = vec4(0, 0, 1, 1); }' });
        });
        let el = await mount(page, '@grid: 1 / 120px; background: @addon-tint.blue(1);');
        assertColor((await shot(page, el)).image, 60, 60, '#00f');
    }));

    test('a shader addon that throws warns once, with its own message', () => chrome.withPage(async page => {
        await page.evaluate(() => customElements.get('css-doodle').use('addon-throws', {
            shader: () => { throw new Error('bad input'); },
        }));
        let el = await mount(page, '@grid: 1 / 120px; background: @addon-throws(1);');
        await settle(page, el);
        assert.deepEqual(await el.evaluate(el => el.warnings), ['bad input']);
    }));

    test('@use: addon/name loads an addon once, before the first render', () => chrome.withPage(async page => {
        let asked = await serveAddons(page);
        let code = '@grid: 1 / 120px; @use: addon/sweep; background: @sweep(#f00, #00f);';
        let first = await mount(page, code);
        let second = await mount(page, code);
        for (let el of [first, second]) {
            assert.deepEqual(await el.evaluate(el => el.warnings), []);
            let { image } = await shot(page, el);
            assertColor(image, 4, 60, '#f00');
            assertColor(image, 115, 60, '#00f');
        }
        assert.deepEqual(asked, ['cdn.jsdelivr.net/sweep']);
    }));

    test('@use: addon/name loads a file whose functions have other names, once and without a warning', () => chrome.withPage(async page => {
        let asked = await serveAddons(page);
        let code = '@grid: 1 / 120px; @use: addon/sweeps; background: @sweep(#f00, #00f);';
        for (let el of [await mount(page, code), await mount(page, code)]) {
            assert.deepEqual(await el.evaluate(el => el.warnings), []);
            assertColor((await shot(page, el)).image, 4, 60, '#f00');
        }
        assert.deepEqual(asked, ['cdn.jsdelivr.net/sweeps']);
    }));

    test('update() to code with an addon still draws with a new seed', () => chrome.withPage(async page => {
        await serveAddons(page);
        let el = await mount(page, '@grid: 1 / 120px; background: #0c0;', {});
        let seed = await el.evaluate(el => el.seed);
        await next(el, 'update');
        await el.evaluate(el => el.update('@grid: 1 / 120px; @use: addon/sweep; background: @sweep(#f00, #00f);'));
        await arrived(el);
        assertColor((await shot(page, el)).image, 4, 60, '#f00');
        assert.notEqual(await el.evaluate(el => el.seed), seed);
    }));

    test('code that overflows the stack warns instead of throwing, and update() keeps the old picture', () => chrome.withPage(async page => {
        let deep = await mount(page, `@grid: 1 / 120px; width: ${'@r('.repeat(50000)}1${')'.repeat(50000)};`);
        assert.equal((await deep.evaluate(el => el.warnings)).length, 1);
        let el = await mount(page, '@grid: 1 / 120px; background: #00f;');
        await el.evaluate(el => el.update(`@grid: 1 / 120px; background: #0c0; width: $(${Array(200000).fill(1).join('+')})px;`));
        assert.equal((await el.evaluate(el => el.warnings)).length, 1);
        assertColor((await shot(page, el)).image, 60, 60, '#00f');
    }));

    test('@use loads addons by addon/name only, and warns about one it cannot load', () => chrome.withPage(async page => {
        let asked = await serveAddons(page);
        let el = await mount(page, '@grid: 1 / 120px; @use: addon/gradient2d, sweep, ../x; background: #0c0;');
        assert.deepEqual(await el.evaluate(el => el.warnings), ['unknown @gradient2d']);
        assertColor((await shot(page, el)).image, 60, 60, '#0c0');
        assert.deepEqual(asked, ['cdn.jsdelivr.net/gradient2d', 'unpkg.com/gradient2d']);
        assert.deepEqual(page.errors.splice(0), ['Failed to load resource: the server responded with a status of 404 (Not Found)', 'Failed to load resource: the server responded with a status of 404 (Not Found)']);
    }));

    test('the use attribute takes the names of addons, next to variables or alone, and still takes code', () => chrome.withPage(async page => {
        let asked = await serveVersions(page, { 2: '#0000ff', '2.0.0': '#ff0000' });
        await page.addStyleTag({ content: ':root { --rule: (--b: 1;) }' });
        for (let [use, color, b] of [
            ['addon/probe', '#0000ff', ''],
            ['addon@2.0.0/probe', '#ff0000', ''],
            ['addon/probe, var(--rule)', '#0000ff', '1'],
            ['var(--rule), addon/probe;', '#0000ff', '1'],
            ['@use: addon/probe;', '#0000ff', ''],
            ['--b: 2; @use: addon/probe;', '#0000ff', '2'],
        ]) {
            let el = await mount(page, '--a: @probe(); @grid: 1 / 120px;', { seed: 1, use });
            assert.deepEqual(await el.evaluate(el => {
                let style = getComputedStyle(el.shadowRoot.querySelector('cell'));
                return [style.getPropertyValue('--a'), style.getPropertyValue('--b'), ...el.warnings];
            }), [color, b], use);
        }
        let el = await mount(page, '--a: @probe(); @grid: 1 / 120px;', { seed: 1, use: '../x' });
        assert.deepEqual(await el.evaluate(el => [el.shadowRoot.querySelectorAll('cell').length, el.offsetWidth]), [1, 120]);
        assert.deepEqual(asked, ['2', '2.0.0'].map(v => `cdn.jsdelivr.net/npm/@css-doodle/addons@${v}/probe`));
    }));

    test('@use falls back to the next host when one is down', () => chrome.withPage(async page => {
        let asked = await serveAddons(page, { down: ['cdn.jsdelivr.net'] });
        let el = await mount(page, '@grid: 1 / 120px; @use: addon/sweep; background: @sweep(#f00, #00f);');
        assert.deepEqual(await el.evaluate(el => el.warnings), []);
        assertColor((await shot(page, el)).image, 4, 60, '#f00');
        assert.deepEqual(asked, ['cdn.jsdelivr.net/sweep', 'unpkg.com/sweep']);
        assert.deepEqual(page.errors.splice(0), ['Failed to load resource: the server responded with a status of 404 (Not Found)']);
    }));

    test('@use passes over a host that hangs', () => chrome.withPage(async page => {
        let asked = await serveAddons(page, { hung: ['cdn.jsdelivr.net'] });
        let el = await mount(page, '@grid: 1 / 120px; @use: addon/sweep; background: @sweep(#f00, #00f);');
        assert.deepEqual(await el.evaluate(el => el.warnings), []);
        assertColor((await shot(page, el)).image, 4, 60, '#f00');
        assert.deepEqual(asked, ['cdn.jsdelivr.net/sweep', 'unpkg.com/sweep']);
    }));

    test('CSSDoodle.addonBase takes the place of the CDNs', () => chrome.withPage(async page => {
        let asked = await serveAddons(page);
        await page.route('https://mirror.test/sweep.js', route => {
            asked.push('mirror.test/sweep');
            return route.fulfill({ body: sweep, contentType: 'text/javascript' });
        });
        await page.evaluate(() => { customElements.get('css-doodle').addonBase = 'https://mirror.test/'; });
        let el = await mount(page, '@grid: 1 / 120px; @use: addon/sweep; background: @sweep(#f00, #00f);');
        assertColor((await shot(page, el)).image, 4, 60, '#f00');
        assert.deepEqual(asked, ['mirror.test/sweep']);
    }));

    test('an addon missing from CSSDoodle.addonBase is not asked of the CDNs', () => chrome.withPage(async page => {
        let asked = await serveAddons(page);
        await page.route('https://mirror.test/*.js', route => route.fulfill({ status: 404 }));
        await page.evaluate(() => { customElements.get('css-doodle').addonBase = 'https://mirror.test/'; });
        let el = await mount(page, '@grid: 1 / 120px; @use: addon/sweep; background: #0c0;');
        assert.deepEqual(await el.evaluate(el => el.warnings), ['unknown @sweep']);
        assertColor((await shot(page, el)).image, 60, 60, '#0c0');
        assert.deepEqual(asked, []);
        assert.deepEqual(page.errors.splice(0), ['Failed to load resource: the server responded with a status of 404 (Not Found)']);
    }));

    test('CSSDoodle.addonBase = null loads no addon', () => chrome.withPage(async page => {
        let asked = await serveAddons(page);
        await page.evaluate(() => { customElements.get('css-doodle').addonBase = null; });
        let el = await mount(page, '@grid: 1 / 120px; @use: addon/sweep; background: #0c0;');
        assert.deepEqual(await el.evaluate(el => el.warnings), ['unknown @sweep']);
        assertColor((await shot(page, el)).image, 60, 60, '#0c0');
        assert.deepEqual(asked, []);
    }));

    test('an addonBase on Object.prototype is not read', () => chrome.withPage(async page => {
        let asked = await serveAddons(page);
        await page.evaluate(() => { Object.prototype.addonBase = 'https://mirror.test/'; });
        await mount(page, '@grid: 1 / 120px; @use: addon/sweep; background: @sweep(#f00, #00f);');
        assert.deepEqual(asked, ['cdn.jsdelivr.net/sweep']);
    }));

    async function serveVersions(page, colors) {
        let asked = [];
        await page.route(/^https:\/\/[^/]+\/.*\.js$/, route => {
            let [, at, version, name] = route.request().url().match(/^https:\/\/(.*?addons(?:@([\d.@]+))?)\/([^/]+)\.js$/);
            asked.push(`${at}/${name}`);
            let color = colors[version ?? ''];
            return color ? route.fulfill({ contentType: 'text/javascript', body: `customElements.whenDefined('css-doodle').then(() => {
                let CSSDoodle = customElements.get('css-doodle');
                CSSDoodle.use('${name}', '${name}' == 'glow' ? { shader: () => 'void main() { FragColor = vec4(${hex(color).map(n => (n / 255).toFixed(3))}, 1); }' }
                    : { value: (args, { stream, random }) => args[0] == 'random' ? stream('k')(9) + '-' + random(9) : '${color}' });
                CSSDoodle.use('${name}.kind', { value: () => '${color}' });
                CSSDoodle.use('doodle.${name}-tile', { doodle: () => '@grid: 1; background: ${color};' });
            });` }) : route.fulfill({ status: 404 });
        });
        return asked;
    }

    async function assertDraws(page, code, color, warnings = []) {
        let el = await mount(page, '@grid: 1 / 120px; ' + code);
        if (/@doodle|glow/.test(code)) assertColor((await shot(page, el)).image, 60, 60, color);
        else assert.equal(await el.evaluate(el => getComputedStyle(el.shadowRoot.querySelector('cell')).backgroundColor), `rgb(${hex(color).join(', ')})`, code);
        assert.deepEqual(await el.evaluate(el => el.warnings), warnings);
        await el.evaluate(el => el.remove());
    }

    test('@use: addon@2.0.0/name keeps each version apart on one page', () => chrome.withPage(async page => {
        let asked = await serveVersions(page, { 2: '#0000ff', '2.0.0': '#ff0000', 3: '#00cc00' });
        await assertDraws(page, '@use: addon/probe; background: @probe();', '#0000ff');
        await assertDraws(page, '@use: addon@2.0.0/probe; background: @probe();', '#ff0000');
        await assertDraws(page, '@use: addon@3/probe; background: @probe();', '#00cc00');
        await assertDraws(page, '@use: addon/probe; background: @probe();', '#0000ff');
        await assertDraws(page, 'background: @probe(); @use: addon@2.0.0/probe;', '#ff0000');
        assert.deepEqual(asked, ['2', '2.0.0', '3'].map(v => `cdn.jsdelivr.net/npm/@css-doodle/addons@${v}/probe`));
    }));

    test('@use: addon@2.0.0/name reaches variants, calls in calls, nested doodles, shaders and kinds of @doodle', () => chrome.withPage(async page => {
        await serveVersions(page, { 2: '#0000ff', '2.0.0': '#ff0000' });
        await page.addStyleTag({ content: ':root { --rule: (@use: addon@2.0.0/probe;) }' });
        await assertDraws(page, '@use: addon/probe, addon/glow; background: @probe();', '#0000ff');
        for (let code of [
            'background: @probe.kind();',
            'background: @p(@probe());',
            'background: @p.probe();',
            '--a: ±@probe(); background: @probe();',
            '--f(): @probe(); background: $f();',
            'background: @doodle(@grid: 1; background: @probe(););',
            'background: @doodle(@grid: 1; background: @doodle(@grid: 1; background: @probe();););',
            'background: @doodle.probe-tile(x);',
        ]) await assertDraws(page, '@use: addon@2.0.0/probe; ' + code, '#ff0000');
        await assertDraws(page, '@use: var(--rule); background: @probe();', '#ff0000');
        await assertDraws(page, '@use: addon@2.0.0/glow; background: @glow(1);', '#ff0000');
        await assertDraws(page, '@use: addon/glow; background: @glow(1);', '#0000ff');
        await assertDraws(page, '@use: addon/probe; background: @doodle.probe-tile(x);', '#0000ff');
    }));

    test('an addon draws the same random numbers with its version written or not', () => chrome.withPage(async page => {
        await serveVersions(page, { 2: '#0000ff', '2.1.0': '#0000ff' });
        let read = async name => {
            let el = await mount(page, `@grid: 1 / 120px; @use: ${name}; --a: @probe(random); --b: @r(9); --c: @p(a, b, c, d);`);
            return el.evaluate(el => ['--a', '--b', '--c'].map(name => getComputedStyle(el.shadowRoot.querySelector('cell')).getPropertyValue(name)));
        };
        let [plain, pinned] = [await read('addon/probe'), await read('addon@2.1.0/probe')];
        assert.match(plain[0], /^[\d.]+-[\d.]+$/);
        assert.deepEqual(pinned, plain);
    }));

    test('CSSDoodle.addonBase has its other versions beside it, and one that names a version keeps to it', () => chrome.withPage(async page => {
        let asked = await serveVersions(page, { '': '#0000ff', '2.0.0': '#ff0000', '1.1.0': '#00cc00' });
        let base = url => page.evaluate(url => { customElements.get('css-doodle').addonBase = url; }, url);
        await base('https://mirror.test/addons/');
        await assertDraws(page, '@use: addon/probe; background: @probe();', '#0000ff');
        await assertDraws(page, '@use: addon@2.0.0/probe; background: @probe();', '#ff0000');
        await base('https://mirror.test/addons@1.1.0');
        await assertDraws(page, '@use: addon@1.1.0/probe; background: @probe();', '#00cc00');
        await assertDraws(page, '@use: addon@2.0.1/probe; background: #0c0;', '#00cc00', ['unknown @addon@2.0.1/probe']);
        assert.deepEqual(asked, ['addons', 'addons@2.0.0', 'addons@1.1.0', 'addons@1.1.0@2.0.1'].map(at => `mirror.test/${at}/probe`));
        page.errors.length = 0;
    }));

    test('the version of an addon stays out of the host name of a CSSDoodle.addonBase', () => chrome.withPage(async page => {
        let asked = [];
        await page.route('**/*.js', route => {
            asked.push(route.request().url());
            return route.fulfill({ contentType: 'text/javascript', body: '' });
        });
        for (let [i, base] of ['https://mirror.test', 'https://mirror.test/', 'https://mirror.test/lib', 'https://mirror.test/lib/'].entries()) {
            await page.evaluate(base => { customElements.get('css-doodle').addonBase = base; }, base);
            await mount(page, `@grid: 1 / 120px; @use: addon/a${i}, addon@16843009/b${i};`);
        }
        assert.deepEqual(asked, ['', '', '/lib', '/lib'].flatMap((at, i) => [`https://mirror.test${at}/a${i}.js`, `https://mirror.test${at || '/'}@16843009/b${i}.js`]));
    }));

    test('an addon of a set version cannot take the name of a built-in function', () => chrome.withPage(async page => {
        await serveVersions(page, { '2.0.0': '#ff0000' });
        let el = await mount(page, '@grid: 1 / 120px; @use: addon@2.0.0/r; --a: @r(5, 5);');
        assert.equal(await el.evaluate(el => getComputedStyle(el.shadowRoot.querySelector('cell')).getPropertyValue('--a')), '5');
    }));

    test('@use draws again with an addon that registers some time after its script loads', () => chrome.withPage(async page => {
        await page.route('https://mirror.test/sweep.js', route => route.fulfill({ body: `window.later = () => { ${sweep} }`, contentType: 'text/javascript' }));
        await page.evaluate(() => { customElements.get('css-doodle').addonBase = 'https://mirror.test'; });
        let el = await mount(page, '@grid: 1 / 120px; @use: addon/sweep; background: @sweep(#f00, #00f);');
        await page.evaluate(() => later());
        await page.waitForFunction(el => getComputedStyle(el.shadowRoot.querySelector('cell')).backgroundImage !== 'none', el, { timeout: 5000 });
        assertColor((await shot(page, el)).image, 4, 60, '#f00');
    }));

    test('@use does not fetch an addon that registers right after the first draw, as one imported after css-doodle does', () => chrome.withPage(async page => {
        let asked = await serveAddons(page);
        let el = await page.evaluateHandle(() => {
            let el = document.createElement('css-doodle');
            el.warnings = [];
            el.addEventListener('warn', e => el.warnings.push(e.detail.message));
            el.rendered = new Promise(resolve => el.addEventListener('render', resolve, { once: true }));
            el.textContent = '@grid: 1 / 120px; @use: addon/bundled; background: @bundled(#f00);';
            document.body.append(el);
            customElements.whenDefined('css-doodle').then(() => {
                customElements.get('css-doodle').use('bundled', { value: ([color]) => color });
            });
            return el;
        });
        await within(el.evaluate(el => el.rendered), 10000, 'no render event');
        assertColor((await shot(page, el)).image, 60, 60, '#f00');
        assert.deepEqual(await el.evaluate(el => el.warnings), []);
        assert.deepEqual(asked, []);
    }));

    test('@use still loads an addon when a page script only shares its file name', () => chrome.withPage(async page => {
        let asked = await serveAddons(page);
        await page.route('https://site.test/js/sweep.js', route => route.fulfill({ body: '', contentType: 'text/javascript' }));
        await page.evaluate(() => new Promise(resolve => {
            let tag = document.createElement('script');
            tag.src = 'https://site.test/js/sweep.js';
            tag.onload = resolve;
            document.head.append(tag);
        }));
        let el = await mount(page, '@grid: 1 / 120px; @use: addon/sweep; background: @sweep(#f00, #00f);');
        assertColor((await shot(page, el)).image, 4, 60, '#f00');
        assert.deepEqual(asked, ['cdn.jsdelivr.net/sweep']);
    }));

    test('click:update draws a new picture on each click', () => chrome.withPage(async page => {
        let el = await mount(page, '@grid: 6 / 120px; background: @p(red, gold, teal, #333);', { 'click:update': '' });
        let first = await shot(page, el);
        await next(el, 'update');
        await el.click();
        await arrived(el);
        assert.ok(!first.png.equals((await shot(page, el)).png));
    }));

    test('click:cell names the cell of its own grid when the click lands in a nested doodle', () => chrome.withPage(async page => {
        let el = await mount(page, '@grid: 2 / 200px; @nth(2) { @content: @doodle(@grid: 4 / 100px; background: #09f;); }');
        await el.evaluate(el => el.addEventListener('click:cell', e => el.clicked = [e.detail.x, e.detail.y, e.detail.element.id]));
        await el.click({ position: { x: 190, y: 90 } });
        assert.deepEqual(await el.evaluate(el => el.clicked), [2, 1, 'c-2-1-1']);
    }));

    test('a doodle moved in the document draws the same picture again', () => chrome.withPage(async page => {
        let code = '@grid: 2 / 120px; background: @pn(#f00, #fc0); :after { content: ""; position: absolute; inset: 20px; background: @pattern(fill: #00f); }';
        let el = await mount(page, code);
        let before = await shot(page, el);
        assertColor(before.image, 30, 30, '#00f');
        await next(el, 'render');
        await el.evaluate(el => {
            el.remove();
            document.body.append(el);
        });
        await arrived(el);
        let after = await shot(page, el);
        assert.ok(before.png.equals(after.png), 'the picture changed');
    }));

    test('loading="lazy" holds its place and draws once it comes within a screen of the viewport', () => chrome.withPage(async page => {
        await page.setViewportSize({ width: 400, height: 400 });
        const place = top => page.evaluateHandle(top => {
            let el = document.createElement('css-doodle');
            el.setAttribute('loading', 'lazy');
            el.setAttribute('seed', 1);
            el.style.cssText = `position:absolute;top:${top}px;left:0;width:100px;height:100px`;
            el.renders = 0;
            el.addEventListener('render', () => el.renders++);
            el.textContent = '@grid: 1 / 100px; background: #09f;';
            document.body.append(el);
            return el;
        }, top);
        let near = await place(100), ahead = await place(700), far = await place(3000), asked = await place(3000);
        const drawn = el => within(el.evaluate(el => new Promise(resolve => {
            (function check() { el.renders ? resolve() : setTimeout(check, 20); })();
        })), 10000, 'no render event');
        // in view, and within one screen below it
        await drawn(near);
        await drawn(ahead);
        await page.waitForTimeout(300);
        // out of reach: not drawn, but a block of the page's size
        assert.deepEqual(await far.evaluate(el => [el.renders, !!el.compiled, getComputedStyle(el).display, el.offsetHeight]), [0, false, 'block', 100]);
        // update() before the first draw reads the source
        await asked.evaluate(el => el.update());
        await drawn(asked);
        assertColor((await shot(page, asked)).image, 50, 50, '#09f');
        await page.evaluate(() => window.scrollTo(0, 2500));
        await drawn(far);
        assertColor((await shot(page, far)).image, 50, 50, '#09f');
        await page.waitForTimeout(300);
        // nothing draws twice
        assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('css-doodle')].map(el => el.renders)), [1, 1, 1, 1]);
    }));

    test('a doodle drawn while hidden takes its size when shown out of view', () => chrome.withPage(async page => {
        await page.setViewportSize({ width: 400, height: 400 });
        await page.evaluate(() => document.body.innerHTML = '<div style="height:2000px"></div><div id="box" hidden></div>');
        let el = await mount(page, '@grid: 4; width: 30px; height: 30px; background: #09f;', { seed: 1 }, '#box');
        await page.waitForTimeout(300);
        await page.evaluate(() => document.getElementById('box').hidden = false);
        await page.waitForTimeout(300);
        assert.deepEqual(await el.evaluate(el => [el.offsetWidth, el.offsetHeight]), [120, 120]);
    }));

    test('doodles out of view are parked without a layout for each', () => chrome.withPage(async page => {
        let client = await page.context().newCDPSession(page);
        await client.send('Performance.enable');
        const layouts = async () => (await client.send('Performance.getMetrics')).metrics.find(m => m.name === 'LayoutCount').value;
        let start = await layouts();
        await page.evaluate(() => {
            document.body.innerHTML = '<div style="height:3000px"></div>' + '<css-doodle>@grid: 2 / 40px; background: #09f;</css-doodle>'.repeat(60);
        });
        await page.waitForTimeout(500);
        assert.equal(await page.evaluate(() => document.querySelectorAll('[cssd-offscreen]').length), 60);
        let count = await layouts() - start;
        assert.ok(count < 20, `${count} layouts`);
    }));

    test('a nested doodle keeps its render event to itself', () => chrome.withPage(async page => {
        let events = await page.evaluate(code => new Promise(resolve => {
            let el = document.createElement('css-doodle');
            let events = [];
            el.addEventListener('render', e => {
                let own = e.composedPath()[0] === el;
                events.push(own ? 'host' : 'nested');
                if (own) resolve(events);
            });
            el.textContent = code;
            document.body.append(el);
        }), '@grid: 2 / 120px; @content: @doodle(@grid: 1; background: red;);');
        assert.deepEqual(events, ['host']);
    }));

    test('a doodle inside a shadow root sends its render event out to the document', () => chrome.withPage(async page => {
        await within(page.evaluate(() => new Promise(resolve => {
            document.addEventListener('render', () => resolve(), { once: true });
            let outer = document.createElement('div');
            outer.attachShadow({ mode: 'open' }).innerHTML = '<css-doodle>@grid: 1 / 40px; background: red;</css-doodle>';
            document.body.append(outer);
        })), 5000, 'no render event on the document');
    }));

    describe('pause() and resume()', () => {
        let code = `@grid: 2 / 160px;
            @nth(1) { animation: spin 1s linear infinite; background: #09f; }
            @keyframes spin { to { transform: rotate(1turn) } }
            @nth(2) { background: @pattern(fill: vec3(fract(t))); }
            @nth(3) { @content: @svg(viewBox: 0 0 10 10; circle { cx: 5; cy: 5; r: 3; animate { attributeName: r; from: 1; to: 4; dur: 1s; repeatCount: indefinite; } }); }
            @nth(4) { @content: @doodle(@grid: 1; animation: spin 1s linear infinite; background: red;); }`;

        // CSS animations, SMIL, nested doodles and the shader loop
        const state = el => el.evaluate(el => ({
            attribute: el.hasAttribute('cssd-paused'),
            css: [...new Set(el.shadowRoot.getAnimations().map(a => a.playState))],
            smil: [...el.shadowRoot.querySelectorAll('svg')].map(svg => svg.animationsPaused()),
            nested: [...el.shadowRoot.querySelectorAll('css-doodle')].map(d => d.hasAttribute('cssd-paused')),
        }));

        test('stop and restart every kind of motion', () => chrome.withPage(async page => {
            let el = await mount(page, code);
            assert.deepEqual(await state(el), { attribute: false, css: ['running'], smil: [false], nested: [false] });
            assert.ok(await moving(page, el), 'nothing moves before pausing');

            await el.evaluate(el => el.pause());
            assert.deepEqual(await state(el), { attribute: true, css: ['paused'], smil: [true], nested: [true] });
            assert.ok(!(await moving(page, el)), 'still moving after pause()');

            await el.evaluate(el => el.resume());
            assert.deepEqual(await state(el), { attribute: false, css: ['running'], smil: [false], nested: [false] });
            assert.ok(await moving(page, el), 'nothing moves after resume()');
        }));

        test('pause() before the first render holds what the render draws, nested doodles too', () => chrome.withPage(async page => {
            let el = await page.evaluateHandle(code => {
                let el = document.createElement('css-doodle');
                el.textContent = code;
                el.rendered = new Promise(resolve => el.addEventListener('render', resolve, { once: true }));
                el.pause();
                document.body.append(el);
                return el;
            }, code);
            await within(el.evaluate(el => el.rendered), 10000, 'no render event');
            await shot(page, el);
            assert.deepEqual(await state(el), { attribute: true, css: ['paused'], smil: [true], nested: [true] });
            assert.ok(!(await moving(page, el)), 'moves although paused');
        }));

        test('reduced motion pauses unless ignore-reduced-motion is set', () => chrome.withPage(async page => {
            await page.emulateMedia({ reducedMotion: 'reduce' });
            let el = await mount(page, code);
            let kept = await mount(page, code, { seed: 1, 'ignore-reduced-motion': '' });
            assert.equal((await state(el)).attribute, true);
            assert.ok(!(await moving(page, el)), 'moves under reduced motion');
            assert.equal((await state(kept)).attribute, false);

            await page.emulateMedia({ reducedMotion: 'no-preference' });
            await page.waitForFunction(el => !el.hasAttribute('cssd-paused'), el);
            assert.ok(await moving(page, el), 'nothing moves once motion is allowed');
        }));

        let timed = code.replace('background: red;', 'background: red; --t: @t;') + ':doodle { --t: @t; }';
        const clocks = el => el.evaluate(el => [
            el.currentTime,
            ...[...el.getAnimations(), ...el.shadowRoot.getAnimations()]
                .filter(a => a.animationName !== 'cssd-U-ani').map(a => a.currentTime),
            ...[...el.shadowRoot.querySelectorAll('svg')].map(svg => svg.getCurrentTime() * 1000),
            ...[...el.shadowRoot.querySelectorAll('css-doodle')].map(d => d.currentTime),
        ].map(Math.round));

        test('currentTime seeks every kind of motion to one time', () => chrome.withPage(async page => {
            let seeked = await mount(page, timed);
            await seeked.evaluate(el => { el.pause(); el.currentTime = 1250; });
            let ran = await mount(page, timed);
            await page.waitForTimeout(700);
            await ran.evaluate(el => { el.pause(); el.currentTime = 1250; });
            assert.deepEqual(await clocks(seeked), Array(6).fill(1250));
            assert.deepEqual(await clocks(ran), Array(6).fill(1250));
            let a = await shot(page, seeked), b = await shot(page, ran);
            assert.ok(a.png.equals(b.png), 'the same time draws a different picture');
            assertColor(a.image, 120, 40, '#404040');
        }));

        test('currentTime set before the doodle draws applies when it does', () => chrome.withPage(async page => {
            let els = [];
            for (let before of [true, false]) {
                let el = await page.evaluateHandle(({ code, before }) => {
                    let el = document.createElement('css-doodle');
                    el.setAttribute('seed', 1);
                    el.textContent = code;
                    el.rendered = new Promise(resolve => el.addEventListener('render', resolve, { once: true }));
                    el.pause();
                    if (before) el.currentTime = 1250;
                    document.body.append(el);
                    if (!before) el.currentTime = 1250;
                    return el;
                }, { code: timed, before });
                assert.equal(await el.evaluate(el => el.currentTime), 1250);
                await within(el.evaluate(el => el.rendered), 10000, 'no render event');
                els.push(el);
            }
            let a = await shot(page, els[0]), b = await shot(page, els[1]);
            for (let el of els) {
                assert.deepEqual(await clocks(el), Array(6).fill(1250));
            }
            assert.ok(a.png.equals(b.png), 'the same time draws a different picture');
            assertColor(a.image, 120, 40, '#404040');
        }));

        test('update() starts @t over with the rest of the motion, while @T keeps the time of day', () => chrome.withPage(async page => {
            let el = await mount(page, timed);
            await page.waitForTimeout(600);
            await frames(page, 1);
            let before = await clocks(el);
            assert.ok(before.every(t => t >= 500), `clocks at ${before} before update()`);
            await next(el, 'update');
            await el.evaluate(el => { window.updatedAt = document.timeline.currentTime; el.update(); });
            await arrived(el);
            let times = await clocks(el);
            let took = await page.evaluate(() => performance.now() - window.updatedAt);
            assert.ok(times.every(t => t < took + 100), `clocks at ${times}, ${Math.round(took)} ms after update()`);
            let [T, day] = await el.evaluate(el => [
                el.getAnimations().find(a => a.animationName === 'cssd-U-ani').currentTime,
                Date.now() - new Date().setHours(0, 0, 0, 0),
            ]);
            assert.ok(Math.abs(T - day) < 1000, `@T at ${T}, the day at ${day}`);
        }));

        test('a paused time holds through a redraw the doodle makes itself', () => chrome.withPage(async page => {
            await page.evaluate(() => {
                let ready = new Promise(resolve => window.finish = resolve);
                customElements.get('css-doodle').use('addon-hold', {
                    value: (args, { wait }) => window.done ? '#0c0' : (wait(ready.then(() => window.done = true)), '#00f'),
                });
            });
            let el = await mount(page, '@grid: 1 / 40px; background: @addon-hold(); animation: k 10s infinite; @keyframes k { to { opacity: .5 } }');
            await el.evaluate(el => { el.pause(); el.currentTime = 1250; });
            await page.evaluate(() => window.finish());
            await page.waitForFunction(el => getComputedStyle(el.shadowRoot.querySelector('cell')).backgroundColor == 'rgb(0, 204, 0)', el);
            assert.deepEqual(await el.evaluate(el => [el.currentTime, ...el.shadowRoot.getAnimations().map(a => a.currentTime)]), [1250, 1250]);
        }));

        test('currentTime set while running runs on from there', () => chrome.withPage(async page => {
            let el = await mount(page, timed);
            // clocks stamped before and after the seek's shader draw drift
            // apart by its length, which passes 100 ms on a loaded CI runner
            let took = await el.evaluate(el => {
                let start = performance.now();
                el.currentTime = 5000;
                return performance.now() - start;
            });
            await page.waitForTimeout(300);
            await frames(page, 1);
            let times = await clocks(el);
            assert.ok(times.every(t => t > 5200 && t < 6000), `clocks at ${times}`);
            let spread = group => Math.max(...group) - Math.min(...group);
            assert.ok(spread([times[0], times.at(-1)]) < 100 + took, `clocks at ${times}, seek took ${took} ms`);
            assert.ok(spread(times.slice(1, -1)) < 100 + took, `clocks at ${times}, seek took ${took} ms`);
        }));

        test('currentTime seeks :doodle::before and the cells of a cells doodle', () => chrome.withPage(async page => {
            let code = ':doodle::before { content: ""; animation: k 10s infinite; } animation: k 10s infinite; @keyframes k { to { opacity: .5 } }';
            await page.evaluate(() => document.body.innerHTML = '<p><i>a</i><i>b</i></p>');
            let els = [await mount(page, '@grid: 1 / 40px;' + code), await mount(page, code, { seed: 1, cells: 'i' })];
            for (let el of els) await el.evaluate(el => el.pause());
            await frames(page);
            for (let el of els) await el.evaluate(el => el.currentTime = 1250);
            let times = await page.evaluate(() => document.getAnimations().map(a => Math.round(a.currentTime)));
            assert.deepEqual(times, Array(4).fill(1250));
        }));
    });

    test('a shader redraws at the new size when the host resizes', () => chrome.withPage(async page => {
        // stripes in device pixels: stretching the old image would widen them
        await stripes(page);
        let el = await mount(page, '@grid: 1 / 60px; background: @stripes(1.);');
        let { image } = await shot(page, el);
        assertColor(image, 5, 30, '#000');
        assertColor(image, 15, 30, '#fff');
        await el.evaluate(el => el.style.width = el.style.height = '120px');
        await page.waitForFunction(el => el.getBoundingClientRect().width === 120, el);
        await page.waitForTimeout(300);
        ({ image } = await shot(page, el));
        assert.equal(image.width, 120);
        assertColor(image, 15, 60, '#fff');
        assertColor(image, 25, 60, '#000');
        assertColor(image, 115, 60, '#fff');
    }));

    test('each step of a state has its own time and pointer', () => chrome.withPage(async page => {
        let el = await mount(page, '@grid: 1 / 120px; @content: @paint(state { steps: 4; from { gap, was: 0; } gap: t - was; was: t; } fill: step(abs(gap[1] - 1 / 240), .0004), 0, 0);');
        assertColor((await shot(page, el)).image, 60, 60, '#f00');
        await el.evaluate(el => el.remove());
        el = await mount(page, '@grid: 1 / 120px; @content: @paint(state*8 { steps: 8; from { on: 0; } match(mouse && abs(pos.x - mouse.x) < .07) { on: 1; } } fill: on[x], 0, 0);');
        await shot(page, el);
        await page.mouse.move(5, 30);
        await page.waitForTimeout(200);
        assertColor((await shot(page, el)).image, 60, 60, '#000');
        await page.mouse.move(115, 30);
        await page.waitForTimeout(200);
        let { image } = await shot(page, el);
        for (let x of [7, 22, 37, 52, 67, 82, 97, 112]) assertColor(image, x, 60, '#f00');
    }));

    test('a state takes three steps in a late frame', () => chrome.withPage(async page => {
        let el = await mount(page, '@grid: 1 / 120px; @content: @paint(state { from { was, n, many: 0; } match { t - was > .03 { many: n; n: 1; } else { n: n + 1; } } was: t; } fill: step(abs(many[1] - 3), .1), 0, 0);');
        await shot(page, el);
        await el.evaluate(el => new Promise(done => {
            let n = 0;
            requestAnimationFrame(function late() {
                let from = performance.now();
                while (performance.now() - from < 100);
                n++ < 8 ? requestAnimationFrame(late) : done(el.pause());
            });
        }));
        assertColor((await shot(page, el)).image, 60, 60, '#f00');
    }));

    test('a state draws again at its next step, or sooner when the picture reads t or a moving pointer, or a variable changes', () => chrome.withPage(async page => {
        for (let [next, fill, times] of [['h', '0', 10], ['h', '0 * t', 20], ['h + 0 * mouse.x', '0', 10], ['h', '0 * mouse.x', 20]]) {
            let el = await mount(page, `@grid: 1 / 60px; @content: @paint(state { from { h: 1; } h: ${next}; } fill: h[1], 0, ${fill} + var(--k: 0));`);
            await shot(page, el);
            assert.equal(await el.evaluate(el => {
                let P = OffscreenCanvas.prototype, { transferToImageBitmap } = P, [animation] = el.animations, n = 0;
                el.pause();
                animation.seek(1e4);
                P.transferToImageBitmap = function () {
                    n++;
                    return transferToImageBitmap.call(this);
                };
                for (let i = 1; i <= 20; i++) {
                    el.frame.dispatchEvent(new PointerEvent('pointermove', { clientX: i, clientY: i }));
                    animation.seek(1e4 + i * 1000 / 120);
                }
                P.transferToImageBitmap = transferToImageBitmap;
                return n;
            }), times);
            await el.evaluate(el => el.style.setProperty('--k', 1));
            await page.waitForTimeout(300);
            assertColor((await shot(page, el)).image, 30, 30, '#f0f');
        }
    }));

    test('a background with a state is a still unless something reads t, and each scene keeps its own picture', () => chrome.withPage(async page => {
        let scene = (size, fill = 1) => `@scene(state { from { k: 0; } k: ${fill}; } eye: 0 0 9; look: 0 0 0; light: 1 1 1; box { size: ${size} * k[1]; fill: #f00 })`;
        let el = await mount(page, `@grid: 2x1 / 120px 60px; @nth(1) { background: ${scene(2)}; } @nth(2) { background: ${scene(.2)}; }`);
        let { image } = await shot(page, el);
        assert.notDeepEqual(colorAt(image, 20, 30), colorAt(image, 80, 30));
        assert.equal(await el.evaluate(el => el.animations.length), 0);
        for (let code of [scene(1, 't'), '@paint(state { from { k: 0; } k: t; } fill: k[1])']) {
            el = await mount(page, `@grid: 1 / 60px; background: ${code};`);
            await settle(page, el);
            assert.equal(await el.evaluate(el => el.animations.length), 1);
        }
    }));

    test('a moving background starts its state over at each drawing', () => chrome.withPage(async page => {
        let el = await mount(page, '@grid: 1 / 60px; background: @paint(state { from { n: n + 1; } n: n; } fill: step(abs(n[1] - 1), .1), 0, 0 * t);');
        await page.waitForTimeout(400);
        assertColor((await shot(page, el)).image, 30, 30, '#f00');
    }));

    test('u_mouse in a shader addon is in pixels from the bottom left', () => chrome.withPage(async page => {
        await page.evaluate(() => customElements.get('css-doodle').use('addon-mouse', {
            shader: () => 'uniform vec2 u_mouse; void main() { FragColor = vec4(u_mouse / u_resolution, 0.0, 1.0); }',
        }));
        let el = await mount(page, '@grid: 1 / 120px; background: @addon-mouse(1);');
        assertColor((await shot(page, el)).image, 60, 60, '#808000');
        await page.mouse.move(30, 30);
        assertColor((await shot(page, el)).image, 60, 60, '#40bf00');
    }));

    test('eye and ray of a state meet under the pointer, in a parallel view and a turned one too', () => chrome.withPage(async page => {
        for (let rows of ['perspective: none;', 'perspective: -1;', 'perspective: 2;', 'view: 40 20;', 'view: random() * 40 20;', 'view: 20 0; look: .5 0 0; orbit: turn tilt zoom;']) {
            let el = await mount(page, `@grid: 1 / 120px; background: @scene(state { from { at: vec3(0); } at: eye - ray * eye.z / ray.z; } eye: 0 0 4; light: none; sky: #000; ${rows} box { size: .4; move: at[1].x at[1].y 0; fill: #f00 });`);
            assertColor((await shot(page, el)).image, 60, 60, '#f00');
            await page.mouse.move(60, 60);
            await page.mouse.down();
            await page.mouse.move(80, 70);
            await page.mouse.up();
            await page.mouse.move(90, 30);
            let { image } = await shot(page, el);
            assertColor(image, 90, 30, '#f00');
            assertColor(image, 60, 60, '#000');
            await el.evaluate(el => el.remove());
            await page.mouse.move(300, 300);
        }
    }));

    test('a state keeps what it holds when the host resizes', () => chrome.withPage(async page => {
        let errors = [];
        page.on('console', m => /INVALID/.test(m.text()) && errors.push(m.text()));
        let past = 'state { from { k: 100px; } }', scene = 'eye: 0 0 9; look: 0 0 0; light: none;';
        for (let code of [`@paint(${past} fill: step(100px + .1, k[1]), 0, 0)`, `@scene(${past} ${scene} box { size: 20; fill: step(1.2, k[1]), 0, 0 })`]) {
            let el = await mount(page, `@grid: 1 / 60px; @content: ${code};`);
            await shot(page, el);
            await el.evaluate(el => el.style.width = el.style.height = '180px');
            await page.waitForFunction(el => el.shadowRoot.querySelector('canvas').width > 60, el);
            let { image } = await shot(page, el);
            assertColor(image, 60, 60, '#f00');
            assertColor(image, 110, 110, '#f00');
        }
        assert.deepEqual(errors, []);
    }));

    test('filter: @paint() draws the doodle through its shader, then the CSS filters after it', () => chrome.withPage(async page => {
        let el = await mount(page, ':doodle { @grid: 2 / 120px; gap: 20px; background: #00f; filter: @paint(fill: texture(source, uv).bgra) opacity(.5); } background: #f00;');
        let live = await page.evaluate(() => !!CanvasRenderingContext2D.prototype.drawElementImage);
        let { image } = await shot(page, el);
        assertColor(image, 20, 20, live ? '#8080ff' : '#ff8080');
        assertColor(image, 60, 60, live ? '#ff8080' : '#8080ff');
        assert.deepEqual(await el.evaluate(el => el.warnings), []);
    }));

    test('a texture of only url() is that image file, and one that fails to load warns', () => chrome.withPage(async page => {
        await page.route('https://img.test/**', route => route.request().url().endsWith('/halves.svg')
            ? route.fulfill({
                body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="50" height="100" fill="#f00"/><rect x="50" width="50" height="100" fill="#00f"/></svg>',
                contentType: 'image/svg+xml',
                headers: { 'access-control-allow-origin': '*' },
            })
            : route.fulfill({ body: 'not an image', contentType: 'image/png', headers: { 'access-control-allow-origin': '*' } }));
        let el = await mount(page, '@grid: 1 / 120px; background: @paint(texture_0 { url(https://img.test/halves.svg) } fill: texture(texture_0, uv););');
        let { image } = await shot(page, el);
        assertColor(image, 20, 60, '#f00');
        assertColor(image, 100, 60, '#00f');
        assert.deepEqual(await el.evaluate(el => el.warnings), []);
        el = await mount(page, '@grid: 1 / 120px; background: @paint(texture_0 { url("https://img.test/broken.png"); } fill: texture(texture_0, uv););');
        await page.waitForFunction(el => el.warnings.length, el, { timeout: 5000 });
        assert.deepEqual(await el.evaluate(el => el.warnings), ['url failed']);
    }));

    test('texture() samples url(), $name and @doodle(…) written in place of a name', () => chrome.withPage(async page => {
        await page.route('https://img.test/**', route => route.fulfill({
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="50" height="100" fill="#f00"/><rect x="50" width="50" height="100" fill="#00f"/></svg>',
            contentType: 'image/svg+xml',
            headers: { 'access-control-allow-origin': '*' },
        }));
        let el = await mount(page, '@grid: 1 / 120px; --k: 1; background: @paint(fill: texture(url(https://img.test/halves.svg), uv););');
        let { image } = await shot(page, el);
        assertColor(image, 20, 60, '#f00');
        assertColor(image, 100, 60, '#00f');
        el = await mount(page, '@grid: 1 / 120px; --c: #0f0; --plate: @doodle(:doodle { background: #ff0; }); background: @paint(fill: mix(texture($plate, uv), texture(@doodle(background: var(--c)), uv), step(.5, uv.x)););');
        ({ image } = await shot(page, el));
        assertColor(image, 20, 60, '#ff0');
        assertColor(image, 100, 60, '#0f0');
        assert.deepEqual(await el.evaluate(el => el.warnings), []);
    }));

    test('filter: @paint() below the fold waits for its cells to paint, then draws once scrolled to', () => chrome.withPage(async page => {
        await page.evaluate(() => document.body.append(Object.assign(document.createElement('div'), { style: 'height: 3000px' })));
        let el = await mount(page, ':doodle { @grid: 2 / 120px; filter: @paint(fill: texture(source, uv).bgra); } background: #f00;');
        let live = await page.evaluate(() => !!CanvasRenderingContext2D.prototype.drawElementImage);
        await frames(page, 10);
        assert.deepEqual(page.errors, []);
        await el.scrollIntoViewIfNeeded();
        let { image } = await shot(page, el);
        assertColor(image, 30, 30, live ? '#00f' : '#f00');
    }));

    test('a still pattern reads the pointer over the doodle as mouse, from each cell, and from the center until it moves', () => chrome.withPage(async page => {
        // red within 10px of mouse, green while mouse is right of the cell
        let el = await mount(page, '@grid: 2x1 / 120px 60px; background: @pattern(fill: 1 - step(10px, length(pos - mouse)), step(.5, mouse.x), 0);');
        let { image } = await shot(page, el);
        assertColor(image, 30, 30, '#f00');
        assertColor(image, 90, 30, '#f00');
        assertColor(image, 10, 10, '#000');
        let box = await el.boundingBox();
        await page.mouse.move(box.x + 70, box.y + 10);
        ({ image } = await shot(page, el));
        assertColor(image, 10, 10, '#0f0');
        assertColor(image, 30, 30, '#0f0');
        assertColor(image, 70, 10, '#f00');
        assertColor(image, 90, 30, '#000');
    }));

    test('var() in a pattern reads the custom property of the element it draws on, and draws again without an update when the doodle style changes it', () => chrome.withPage(async page => {
        let el = await mount(page, ':doodle { --k: 1 } @grid: 2x1 / 120px 60px; @nth(2) { --j: 1 } background: @pattern(fill: var(--k), var(--j), 0);');
        let { image } = await shot(page, el);
        assertColor(image, 30, 30, '#f00');
        assertColor(image, 90, 30, '#ff0');
        let updates = await el.evaluate(el => {
            let count = 0;
            el.addEventListener('update', () => count++);
            el.style.setProperty('--k', '0');
            return new Promise(resolve => setTimeout(() => resolve(count), 300));
        });
        ({ image } = await shot(page, el));
        assertColor(image, 30, 30, '#000');
        assertColor(image, 90, 30, '#0f0');
        assert.equal(updates, 0);
        assert.deepEqual(await el.evaluate(el => el.warnings), []);
    }));

    test('var() in a scene draws again when a class changes it', () => chrome.withPage(async page => {
        await page.addStyleTag({ content: '.lit { --k: 1 }' });
        let el = await mount(page, ':doodle { --k: 0 } @grid: 1 / 120px; @content: @scene(sphere { r: .5; fill: vec3(var(--k), 0., 0.) });');
        let { image } = await shot(page, el);
        assert.ok(colorAt(image, 60, 60)[0] < 10, 'black before');
        await el.evaluate(el => el.classList.add('lit'));
        ({ image } = await shot(page, el));
        assert.ok(colorAt(image, 60, 60)[0] > 100, 'red after');
    }));

    test('var() draws again when page CSS changes it: :doodle:hover, a class on an ancestor, an animation', () => chrome.withPage(async page => {
        let el = await mount(page, ':doodle { --k: 0 } :doodle:hover { --k: 1 } @grid: 1 / 60px; background: @pattern(fill: var(--k), 0, 0);');
        await el.hover();
        let { image } = await shot(page, el);
        assertColor(image, 30, 30, '#f00');
        await page.evaluate(() => document.body.append(Object.assign(document.createElement('div'), { className: 'wrap' })));
        await page.addStyleTag({ content: '.lit css-doodle { --k: 1 }' });
        el = await mount(page, ':doodle { --k: 0 } @grid: 1 / 60px; background: @pattern(fill: var(--k), 0, 0);', { seed: 1 }, '.wrap');
        await page.evaluate(() => document.querySelector('.wrap').classList.add('lit'));
        ({ image } = await shot(page, el));
        assertColor(image, 30, 30, '#f00');
        el = await mount(page, `@property --k { syntax: '<number>'; inherits: true; initial-value: 0 } :doodle { animation: a .2s .5s forwards } @keyframes a { to { --k: 1 } } @grid: 1 / 60px; background: @pattern(fill: var(--k), 0, 0);`);
        await page.waitForTimeout(900);
        ({ image } = await shot(page, el));
        assertColor(image, 30, 30, '#f00');
    }));

    test('var() draws again in the one cell whose own rules change it, also after a resize and next to another image', () => chrome.withPage(async page => {
        for (let code of [
            '--k: 0; &:hover { --k: 1 } @content: @pattern(fill: var(--k), 0, 0);',
            '--k: @tween(0); transition: --k .2s; &:hover { --k: 1 } background: @pattern(fill: var(--k), 0, 0);',
            '--k: 0; &:hover { --k: 1 } ::after { content: ""; position: absolute; inset: 0; background: @pattern(fill: var(--k), 0, 0) }',
            '--k: 0; &:hover { --k: 1 } background: @pattern(fill: var(--k), 0, 0); @content: @pattern(fill: vec4(0));',
        ]) {
            let el = await mount(page, `@grid: 2x1 / 100% 60px; ${code}`);
            await el.evaluate(el => el.style.cssText = 'display: block; width: 160px');
            await settle(page, el);
            await el.evaluate(el => el.style.width = '120px');
            await page.waitForTimeout(300);
            await el.hover({ position: { x: 90, y: 30 } });
            await page.waitForTimeout(400);
            let { image } = await shot(page, el);
            assertColor(image, 30, 30, '#000');
            assertColor(image, 90, 30, '#f00');
            await el.evaluate(el => el.remove());
            await page.mouse.move(399, 399);
        }
        let el = await mount(page, '@grid: 1 / 60px; --k: @tween(0); animation: a .2s .5s forwards; @keyframes a { to { --k: 1 } } background: @pattern(fill: var(--k), 0, 0);');
        await page.waitForTimeout(900);
        assertColor((await shot(page, el)).image, 30, 30, '#f00');
    }));

    test('a color in a shader draws again when it changes: a @tween() by $name, any by var(), and inside other colors', () => chrome.withPage(async page => {
        let D = ':doodle { --c: @tween(#f00) } @grid: 1 / 60px;', P = '@content: @pattern', S = '@content: @scene';
        for (let [code, before, after] of [
            [`${D} ${P}(fill: $c);`, '#f00', '#00f'],
            [`${D} background: @pattern(fill: var(--c));`, '#f00', '#00f'],
            [`:doodle { --c: #f00 } @grid: 1 / 60px; ${P}(fill: var(--c));`, '#f00', '#00f'],
            [`:doodle { --c: #f00 } @grid: 1 / 60px; ${P}(fill: $c);`, '#f00', '#f00'],
            [`@grid: 1 / 60px; ${P}(fill: mix($c, #000, .5)); :doodle { --c: @tween(rgb(255, 0, 0)) }`, '#800000', '#000080'],
            [`${D} --a: mix($c, #000, .5); ${P}(fill: $a);`, '#800000', '#000080'],
            [`${D} ${P}(fill: color-mix(in srgb, $c, #fff));`, '#ff8080', '#8080ff'],
            [`${D} ${P}(fill: oklch(from $c .5 c h));`, '#cf0000', '#002eff'],
            [`${D} ${P}(fill: #fff; fill: $c, .5);`, '#ff8080', '#8080ff'],
            [`${D} ${S}(sphere { r: 3; fill: $c });`, '#b20000', '#0000b2'],
            [`${D} ${S}(light: 1 1 1 $c; ambient: 0; sphere { r: 3; fill: #fff });`, '#930000', '#000093'],
        ]) {
            let el = await mount(page, code);
            assertColor((await shot(page, el)).image, 30, 30, before);
            await el.evaluate(el => el.style.setProperty('--c', '#00f'));
            await page.waitForTimeout(200);
            assertColor((await shot(page, el)).image, 30, 30, after);
            assert.deepEqual(await el.evaluate(el => el.warnings), []);
            await el.evaluate(el => el.remove());
        }
        let el = await mount(page, ':doodle { --c: @tween(#f00) } @grid: 2x1 / 120px 60px; &:hover { --c: #00f } @content: @pattern(fill: $c);');
        await el.hover({ position: { x: 90, y: 30 } });
        await page.waitForTimeout(200);
        let { image } = await shot(page, el);
        assertColor(image, 30, 30, '#f00');
        assertColor(image, 90, 30, '#00f');
        el = await mount(page, ':doodle { --c: @tween(#f00); animation: a 1s linear -.5s paused } @keyframes a { to { --c: #00f } } @grid: 1 / 60px; @content: @pattern(fill: $c);');
        assertColor((await shot(page, el)).image, 30, 30, '#800080');
    }));

    test('a color set on the cell draws in its shader, and again when the cell changes it', () => chrome.withPage(async page => {
        for (let code of [
            '--c: #f00; &:hover { --c: #00f } @content: @pattern(fill: var(--c));',
            '--c: #f00; &:hover { --c: #00f } ::after { content: ""; position: absolute; inset: 0; background: @pattern(fill: var(--c)) }',
            '--h: 0; --c: hsl(var(--h) 100% 50%); &:hover { --h: 240 } background: @pattern(fill: var(--c));',
        ]) {
            let el = await mount(page, `@grid: 2x1 / 120px 60px; ${code}`);
            await el.hover({ position: { x: 90, y: 30 } });
            await page.waitForTimeout(300);
            let { image } = await shot(page, el);
            assertColor(image, 30, 30, '#f00');
            assertColor(image, 90, 30, '#00f');
            assert.deepEqual(await el.evaluate(el => el.warnings), []);
            await el.evaluate(el => el.remove());
            await page.mouse.move(399, 399);
        }
    }));

    test('@tween(0) moves a var() through the values between in an animation, on the doodle or on each cell', () => chrome.withPage(async page => {
        for (let code of [
            ':doodle { --k: @tween(0); animation: a 1s linear -.25s paused } @grid: 1 / 60px;',
            '@grid: 1 / 60px; --k: @tween(0); animation: a 1s linear -.25s paused;',
        ]) {
            let el = await mount(page, code + ' @keyframes a { to { --k: 1 } } background: @pattern(fill: var(--k), 0, 0);');
            let { image } = await shot(page, el);
            assertColor(image, 30, 30, '#400000');
            assert.deepEqual(await el.evaluate(el => el.warnings), []);
        }
        let el = await mount(page, ':doodle { --a: @tween(.5turn) } @grid: 1 / 60px;');
        assert.equal(await el.evaluate(el => getComputedStyle(el).getPropertyValue('--a')), '180deg');
    }));

    test('var() reads the style an update writes, the cells of a transition, and the pseudo-element it draws on', () => chrome.withPage(async page => {
        let el = await mount(page, ':doodle { --k: 0 } @grid: 1 / 60px; background: @pattern(fill: var(--k), 0, 0);');
        await el.evaluate(el => el.update(':doodle { --k: 1 } @grid: 1 / 60px; background: @pattern(fill: var(--k), 0, 0);'));
        let { image } = await shot(page, el);
        assertColor(image, 30, 30, '#f00');
        el = await mount(page, '@grid: 1 / 60px; transition: .2s; --k: 1; background: @pattern(fill: var(--k), 0, 0);');
        ({ image } = await shot(page, el));
        assertColor(image, 30, 30, '#f00');
        el = await mount(page, '@grid: 1 / 60px; ::after { content: ""; position: absolute; inset: 0; --k: 1; background: @pattern(fill: var(--k), 0, 0) }');
        ({ image } = await shot(page, el));
        assertColor(image, 30, 30, '#f00');
    }));

    test('a var() that keeps changing draws a slow image smaller, and sharp once it rests, unless others change with it', () => chrome.withPage(async page => {
        await page.evaluate(() => {
            let P = WebGL2RenderingContext.prototype, fence = P.fenceSync, get = P.getSyncParameter, made = new WeakMap();
            P.fenceSync = function (...a) {
                let sync = fence.apply(this, a);
                made.set(sync, performance.now());
                return sync;
            };
            P.getSyncParameter = function (sync, name) {
                return performance.now() - made.get(sync) < 80 ? this.UNSIGNALED : get.call(this, sync, name);
            };
        });
        let widths = async (grid, change) => {
            let el = await mount(page, `:doodle { --k: @tween(0); transition: --k ${change} linear } @grid: ${grid}; @content: @pattern(fill: var(--k), 0, 0);`);
            await settle(page, el);
            return el.evaluate(async el => {
                let canvas = el.shadowRoot.querySelector('canvas'), seen = [], end = performance.now() + 1600;
                el.style.setProperty('--k', 1);
                while (performance.now() < end) {
                    await new Promise(requestAnimationFrame);
                    seen.push(canvas.width);
                }
                return [Math.min(...seen), seen.at(-1)];
            });
        };
        let [least, last] = await widths('1 / 100px', '.8s');
        assert.ok(least < 100, `${least}`);
        assert.equal(last, 100);
        assert.deepEqual(await widths('1 / 100px', '0s'), [100, 100]);
        assert.deepEqual(await widths('2x1 / 200px 100px', '.8s'), [100, 100]);
    }));

    test('a var() that changes out of view waits to draw until it rests or comes back into view', () => chrome.withPage(async page => {
        await page.evaluate(() => {
            document.body.style.height = '5000px';
            let P = WebGL2RenderingContext.prototype, draw = P.drawArrays;
            window.draws = 0;
            P.drawArrays = function (...a) {
                window.draws++;
                return draw.apply(this, a);
            };
        });
        const scroll = async (el, y, away) => {
            await page.evaluate(y => window.scrollTo(0, y), y);
            await within(el.evaluate((el, away) => new Promise(resolve => {
                (function check() { el.hasAttribute('cssd-offscreen') === away ? resolve() : setTimeout(check, 20); })();
            }), away), 5000, 'the viewport was not seen to change');
            await frames(page, 4);
        };
        const drawn = async ms => {
            let start = await page.evaluate(() => window.draws);
            await page.waitForTimeout(ms);
            return await page.evaluate(() => window.draws) - start;
        };
        const moves = async () => {
            let start = await page.evaluate(() => window.draws);
            await page.waitForFunction(n => window.draws > n, start + 3, { timeout: 5000 });
        };
        let el = await mount(page, ':doodle { --k: @tween(0); transition: --k .6s linear } @grid: 1 / 60px; @content: @pattern(fill: var(--k), 0, 0);');
        await settle(page, el);
        await scroll(el, 3000, true);
        await el.evaluate(el => el.style.setProperty('--k', 1));
        assert.equal(await drawn(300), 0);
        assert.equal(await drawn(900), 1);
        assertColor((await shot(page, el)).image, 30, 30, '#f00');
        await el.evaluate(el => el.remove());

        el = await mount(page, ':doodle { --k: @tween(0); animation: a 1s infinite alternate } @keyframes a { to { --k: 1 } } @grid: 1 / 60px; @content: @pattern(fill: var(--k), 0, 0);');
        await scroll(el, 0, false);
        await moves();
        await scroll(el, 3000, true);
        await page.waitForTimeout(500);
        assert.equal(await drawn(400), 0);
        await scroll(el, 0, false);
        await moves();
    }));

    test('var() holding something other than a number is reported', () => chrome.withPage(async page => {
        let el = await mount(page, ':doodle { --c: wave; --a: 30deg; --p: .5 .3 } @grid: 1 / 60px; background: @pattern(fill: var(--c), var(--a), var(--p));');
        await shot(page, el);
        assert.deepEqual(await el.evaluate(el => [...new Set(el.warnings)]), ['invalid --c', 'invalid --a', 'invalid --p']);
    }));

    test('@mouse is where a still pointer is when the page scrolls under it, or it taps', () => chrome.withPage(async page => {
        let el = await mount(page, '@grid: 4 / 200px; --m: @mouse;');
        await el.evaluate(el => el.style.margin = '600px 0');
        let at = (x, y) => page.waitForFunction(([el, x, y]) => {
            let [left, top] = ['x', 'y'].map(n => el.vars.getPropertyValue('--cssd-umouse' + n));
            return left == x && top == y;
        }, [el, x, y], { timeout: 5000 });
        await at(0, 0);
        await page.mouse.move(130, 80);
        await page.mouse.wheel(0, 540);
        await at(130, 20);
        await page.evaluate(() => scrollTo(0, 600));
        await page.touchscreen.tap(30, 170);
        await at(30, 170);
    }, { hasTouch: true }));

    test('a pointer move just before an update does not bring the old pattern back', () => chrome.withPage(async page => {
        let el = await mount(page, '@grid: 1 / 60px; background: @pattern(fill: step(.5, mouse.x), 0, 0);');
        await shot(page, el);
        let left = await el.evaluate(el => new Promise(resolve => {
            let box = el.getBoundingClientRect();
            el.frame.dispatchEvent(new PointerEvent('pointermove', { clientX: box.x + 50, clientY: box.y + 10 }));
            el.update('@grid: 1 / 60px; background: #00f;');
            requestAnimationFrame(() => requestAnimationFrame(() => resolve([...el.vars].filter(name => name.startsWith('--pattern')))));
        }));
        assert.deepEqual(left, []);
    }));

    test('a pattern that sets place draws cells as marks, painted in the order of i, size across, and to makes one a stroke', () => chrome.withPage(async page => {
        // four 36px dots pulled halfway to the center: the last, blue, covers its red neighbor
        let el = await mount(page, '@grid: 1 / 120px; background: #000; @content: @pattern(grid: 2; place: pos * .5; size: 36px; fill: #f00; match(i == I) { fill: #00f; });');
        let { image } = await shot(page, el);
        assertColor(image, 15, 15, '#000');
        assertColor(image, 40, 40, '#f00');
        assertColor(image, 40, 80, '#f00');
        assertColor(image, 60, 80, '#00f');
        // sixteen dots at the center, as one 90px square, in a background
        el = await mount(page, '@grid: 1 / 120px; background: @pattern(grid: 4; place: vec2(0); size: .75; fill: #0f0;) #000;');
        ({ image } = await shot(page, el));
        assertColor(image, 20, 60, '#0f0');
        assertColor(image, 8, 60, '#000');
        assert.deepEqual(await el.evaluate(el => el.warnings), []);
        // one 12px stroke across the middle, from 24px to 96px, square ends reaching 6px past them
        el = await mount(page, '@grid: 1 / 120px; background: #000; @content: @pattern(place: vec2(-.3, 0), vec2(.3, 0); size: 12px; shape: square; fill: #f00;);');
        ({ image } = await shot(page, el));
        assertColor(image, 60, 60, '#f00');
        assertColor(image, 20, 60, '#f00');
        assertColor(image, 12, 60, '#000');
        assertColor(image, 60, 50, '#000');
        assert.deepEqual(await el.evaluate(el => el.warnings), []);
    }));

    test('stroke() draws the line of an arc where it runs through the middle of a pixel quad', () => chrome.withPage(async page => {
        // the line is at x = 91, between pixels 90 and 91, where |d| folds and its slope reads 0
        for (let d of ['arc(pos, 31 / 120, -1, 1)', 'abs(length(vec2(du, dv)) - 31 / 120)']) {
            let el = await mount(page, `@grid: 1 / 120px; @content: @paint(fill: #000; fill: #fff, stroke(${d}, 2px););`);
            let { image } = await shot(page, el);
            assertColor(image, 90, 60, '#fff');
            assertColor(image, 91, 60, '#fff');
            assertColor(image, 94, 60, '#000');
        }
    }));

    test('a turned cell draws its shader at its own size, not its turned bounding box', () => chrome.withPage(async page => {
        let el = await mount(page, '@grid: 1 / 120px 200px; rotate: 3deg; @content: @paint(fill: #f00);');
        await settle(page, el);
        let size = await el.evaluate(el => {
            let { width, height } = el.shadowRoot.querySelector('canvas');
            return [width, height];
        });
        assert.deepEqual(size, [120, 200]);
    }));

    test('random() in a scene\'s copies draws from the seed: the same seed, the same picture', () => chrome.withPage(async page => {
        let code = '@grid: 1 / 160px; background: @scene(sphere*6 { r: .1; move: (random() - .5) (random() - .5) 0; fill: #09f });';
        let draw = async seed => (await shot(page, await mount(page, code, { seed }))).image;
        let [a, b, c] = [await draw(1), await draw(1), await draw(2)];
        assert.ok(painted(a) > 500);
        assert.equal(difference(a, b), 0);
        assert.ok(difference(a, c) > .01);
    }));

    test('random() gives the first 1024 copies the same numbers when there are more', () => chrome.withPage(async page => {
        let draw = async count => (await shot(page, await mount(page, `@grid: 1 / 160px; background: @scene(sphere*${count} { r: .015 * step(n, 1024.); move: (fract((n - 1.) / 32.) - .5) (floor(mod(n - 1., 1024.) / 32.) / 32. - .5) 0; fill: hsl(random(), .8, .5) });`))).image;
        let a = await draw(1024);
        assert.ok(painted(a) > 5000);
        assert.ok(difference(a, await draw(1025)) < .002);
    }));

    test('a new seed draws a scene without compiling it again', () => chrome.withPage(async page => {
        await page.evaluate(() => {
            let P = WebGL2RenderingContext.prototype, source = P.shaderSource;
            window.sources = new Set();
            P.shaderSource = function (shader, text) {
                window.sources.add(text);
                return source.call(this, shader, text);
            };
        });
        let el = await mount(page, '@grid: 1 / 160px; background: @scene(view: (90 * random()) 20; box*6 { size: .2; move: (random() - .5) (random() - .5) 0; fill: #09f });', { seed: 1 });
        let { image: first } = await shot(page, el), count = await page.evaluate(() => window.sources.size);
        let redraw = async seed => {
            await next(el, 'update');
            await el.evaluate((el, seed) => el.seed = seed, seed);
            await arrived(el);
            return (await shot(page, el)).image;
        };
        assert.ok(difference(first, await redraw(2)) > .01);
        assert.equal(difference(first, await redraw(1)), 0);
        assert.equal(await page.evaluate(() => window.sources.size), count);
    }));

    test('random() in a light draws from the seed', () => chrome.withPage(async page => {
        let draw = async seed => (await shot(page, await mount(page, '@grid: 1 / 160px; background: @scene(light: (2 * random() - 1) .5 .5; sphere { r: .5; fill: #09f });', { seed }))).image;
        assert.ok(difference(await draw(1), await draw(2)) > .01);
    }));

    test('random(place) in a repeated shape gives its size and its fill the same value', () => chrome.withPage(async page => {
        let el = await mount(page, `@grid: 1 / 960px 540px; background: @scene(
            eye: 26 44 58; look: 0 0 0; light: 0 1 0;
            sdf {
                y: 2 * floor(5 * random(place));
                d: min(1.9, max(abs(p.x) - 2, abs(p.z) - 2, p.y - y));
                fill: mix(pick((1 + floor(5 * random(place + 3))): #fff, #0ff, #ff0, #0f0, #00f), #f00, step(.3, abs(p.y - y)) * step(.9, normal.y));
                repeat: 4 0 4;
            }
        );`, { seed: 'a' });
        let { image: { data } } = await shot(page, el), red = 0;
        for (let i = 0; i < data.length; i += 4) red += data[i] > 90 && data[i + 1] < 12 && data[i + 2] < 12;
        assert.ok(red < 200, `${red} red pixels`);
    }, { viewport: { width: 960, height: 540 } }));

    test('scenes with and without random() draw side by side without a WebGL error', () => chrome.withPage(async page => {
        let errors = [];
        page.on('console', m => /INVALID/.test(m.text()) && errors.push(m.text()));
        let el = await mount(page, '@grid: 1 / 160px; background: @scene(box { size: .4; fill: #09f }), @scene(box { size: .4; move: random() 0 0; fill: #f90 }), @scene(sphere { r: .3; fill: #0a5 });');
        await shot(page, el);
        assert.deepEqual(errors, []);
    }));

    test('moving scenes with parts share a page with still ones and resize without a WebGL error', () => chrome.withPage(async page => {
        let errors = [];
        page.on('console', m => /INVALID/.test(m.text()) && errors.push(m.text()));
        let parts = 'eye: 0 4 (9 + t); light: 1 1 0; shadow: 1 0; sdf { d: p.y; fill: #0c0 }';
        let el = await mount(page, `@grid: 1 / 100%; background: @scene(${parts} box { size: 1; fill: #f00 }), @scene(sphere { r: .3; fill: #0a5 }), @scene(${parts} sphere*2 { r: .5; move: n 0 0 });`);
        for (let size of ['200px', '90px', '140px']) {
            await el.evaluate((el, size) => Object.assign(el.style, { width: size, height: size }), size);
            await shot(page, el);
        }
        assert.deepEqual(errors, []);
    }));

    test('a big still shader draws in bands, and every band lands', () => chrome.withPage(async page => {
        await page.evaluate(() => {
            let P = WebGL2RenderingContext.prototype, draw = P.drawArrays;
            window.draws = 0;
            P.drawArrays = function (...a) {
                window.draws++;
                return draw.apply(this, a);
            };
        });
        let el = await mount(page, '@grid: 1 / 1100px 1000px; @content: @paint(fill: #0c0);');
        let { image } = await shot(page, el);
        for (let y of [0, 31, 32, 33, 250, 500, 750, 999]) assertColor(image, 550, y, '#0c0');
        // the warm-up and at least two bands
        assert.ok(await page.evaluate(() => window.draws) > 2);
    }, { viewport: { width: 1100, height: 1000 } }));

    test('an orbit shader turned away while a still paints in bands draws when the paint ends', () => chrome.withPage(async page => {
        let el = await mount(page, '@grid: 1 / 1100px 1000px; @content: @scene(orbit: turn; sky: vec3(.8, 0., 0.); sphere { r: .01 });');
        await shot(page, el);
        // the still's first band holds every fence a while, and the orbit one renders again then with its program ready
        await el.evaluate(el => {
            let P = WebGL2RenderingContext.prototype, scissor = P.scissor, sync = P.getSyncParameter, hold = false;
            el.shadowRoot.querySelector('canvas').old = true;
            P.getSyncParameter = function (...a) {
                return hold ? this.UNSIGNALED : sync.apply(this, a);
            };
            P.scissor = function (...a) {
                if (a[3] === 32 && !el.held) {
                    el.held = hold = true;
                    setTimeout(() => el.update(), 0);
                    setTimeout(() => hold = false, 500);
                }
                return scissor.apply(this, a);
            };
        });
        await mount(page, '@grid: 1 / 1100px 1000px; @content: @paint(fill: #0c0);');
        await page.waitForFunction(el => {
            let c = el.shadowRoot.querySelector('canvas');
            return el.held && c && !c.old && c.width === 1100;
        }, el, { timeout: 10000 });
        assertColor((await shot(page, el)).image, 550, 20, '#c00');
    }, { viewport: { width: 1100, height: 2000 } }));

    test('an orbit shader whose frame throws draws again on the next move', () => chrome.withPage(async page => {
        let el = await mount(page, '@grid: 1 / 300px; @content: @scene(orbit: turn; sky: vec3(.8, 0., 0.); sphere { r: .3 });');
        await settle(page, el);
        await page.evaluate(() => {
            let P = WebGL2RenderingContext.prototype, draw = P.drawArrays;
            window.fail = true;
            window.draws = 0;
            P.drawArrays = function (...a) {
                if (window.fail) {
                    window.fail = false;
                    throw new Error('boom');
                }
                window.draws++;
                return draw.apply(this, a);
            };
        });
        let box = await el.boundingBox(), x = box.x + 150, y = box.y + 150;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 10, y);
        await page.waitForFunction(() => !window.fail);
        await page.mouse.move(x + 20, y);
        await page.waitForFunction(() => window.draws, null, { timeout: 5000 });
        assert.deepEqual(page.errors.splice(0), ['boom']);
    }));

    test('animated shaders of more sizes than the browser has contexts share surfaces, and none is lost', () => chrome.withPage(async page => {
        // u_time keeps each one animated, so it holds on to its surface
        await stripes(page);
        let els = [];
        for (let k = 0; k < 20; k++) {
            els.push(await mount(page, `@grid: 1 / ${40 + k}px; background: @stripes(min(1., u_time + 2.));`));
        }
        await page.waitForTimeout(500);
        for (let el of els) {
            assert.deepEqual(await el.evaluate(el => el.warnings || []), []);
        }
        for (let el of [els[0], els.at(-1)]) {
            let { image } = await shot(page, el);
            assertColor(image, 5, 20, '#000');
            assertColor(image, 15, 20, '#fff');
        }
    }));

    describe('a slow animation', () => {
        const run = async (page, cost, code = '@grid: 1 / 200px; @content: @paint(fill: .5 + .5sin(t + 9pos.x););') => {
            await page.evaluate(cost => {
                let clock = 0, id = 0, waiting = new Map();
                window.cost = eval(cost);
                window.requestAnimationFrame = fn => (waiting.set(++id, fn), id);
                window.cancelAnimationFrame = id => waiting.delete(id);
                let tick = () => {
                    clock += window.cost();
                    let now = [...waiting.values()];
                    waiting.clear();
                    now.forEach(fn => fn(clock));
                    setTimeout(tick, 1);
                };
                window.wide = () => document.querySelector('css-doodle')?.shadowRoot.querySelector('canvas')?.width ?? 200;
                tick();
            }, cost);
            return mount(page, code);
        };
        const wide = page => page.evaluate(() => window.wide());
        const heavy = '() => 40 * (window.wide() / 200) ** 2';

        test('is drawn smaller, and full size when paused, sought or exported', () => chrome.withPage(async page => {
            let el = await run(page, heavy);
            await page.waitForFunction(() => window.wide() < 140);
            assert.ok(await wide(page) >= 100);
            let size = await el.evaluate(async el => {
                let { svg } = await el.export(), image = new Image();
                image.src = svg.match(/src="(data:image\/png[^"]+)"/)[1];
                await image.decode();
                return image.width;
            });
            assert.equal(size, 200);
            await page.waitForFunction(() => window.wide() < 140);
            assert.equal(await el.evaluate(el => (el.currentTime = 900, window.wide())), 200);
            await page.waitForFunction(() => window.wide() < 140);
            assert.equal(await el.evaluate(el => (el.pause(), window.wide())), 200);
            await el.evaluate(el => el.resume());
            await page.waitForFunction(() => window.wide() < 140);
        }));

        test('is exported at full size as a background', () => chrome.withPage(async page => {
            let el = await run(page, '() => 40', '@grid: 1 / 200px; background: @paint(fill: .5 + .5sin(t + 9pos.x););');
            let widths = await el.evaluate(async el => {
                let width = async text => {
                    let image = new Image();
                    image.src = text.match(/data:image\/png[^")]+/)[0];
                    await image.decode();
                    return image.width;
                };
                let shown = () => width(getComputedStyle(el.shadowRoot.querySelector('cell')).backgroundImage);
                while (await shown() === 200) await new Promise(requestAnimationFrame);
                return [await shown(), await width((await el.export()).svg)];
            });
            assert.ok(widths[0] < 200);
            assert.equal(widths[1], 200);
        }));

        test('grows back once it is fast', () => chrome.withPage(async page => {
            await run(page, heavy);
            await page.waitForFunction(() => window.wide() < 140);
            await page.evaluate(() => window.cost = () => 16);
            await page.waitForFunction(() => window.wide() === 200, null, { timeout: 60000 });
        }));

        test('stays full size when an addon draws it', () => chrome.withPage(async page => {
            await stripes(page);
            await run(page, '() => 40', '@grid: 1 / 200px; @content: @stripes(min(1., u_time + 2.));');
            await page.waitForFunction(() => document.querySelector('css-doodle').shadowRoot.querySelector('canvas'));
            let least = await page.evaluate(async () => {
                let least = 200;
                for (let n = 0; n < 100; n++) {
                    await new Promise(requestAnimationFrame);
                    least = Math.min(least, window.wide());
                }
                return least;
            });
            assert.equal(least, 200);
        }));

        test('keeps its size when the page is what is slow, or was hidden', () => chrome.withPage(async page => {
            await run(page, '() => 16');
            await page.evaluate(() => {
                window.least = 200;
                let n = 0;
                window.cost = () => (window.least = Math.min(window.least, window.wide()), ++n % 40 ? 16 : 60000);
                window.turns = () => n;
            });
            await page.waitForFunction(() => window.turns() > 200);
            assert.equal(await page.evaluate(() => window.least), 200);

            await page.evaluate(() => {
                let n = 0, small = 0;
                window.cost = () => (small += window.wide() < 200, ++n, 40);
                window.share = () => n > 900 && small / n;
            });
            await page.waitForFunction(() => window.share(), null, { timeout: 60000 });
            assert.ok(await page.evaluate(() => window.share()) < .15);
        }));
    });

    describe('export()', () => {
        async function exported(page, el, options) {
            let result = await el.evaluate(async (el, options) => {
                let { width, height, svg, blob } = await el.export(options);
                let png = '';
                if (blob) {
                    let bytes = new Uint8Array(await blob.arrayBuffer());
                    for (let i = 0; i < bytes.length; i += 0x8000) {
                        png += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
                    }
                }
                return { width, height, svg, png: btoa(png) };
            }, options);
            return { ...result, image: result.png && await decode(page, Buffer.from(result.png, 'base64')) };
        }

        test('gives an SVG, and a PNG at the asked scale', () => chrome.withPage(async page => {
            let el = await mount(page, '@grid: 2 / 100px; background: @pn(#f00, #00f, #00f, #f00);');
            let { width, height, svg } = await exported(page, el);
            assert.deepEqual([width, height], [100, 100]);
            assert.match(svg, /^\s*<svg[\s\S]*<foreignObject/);

            let { image } = await exported(page, el, { detail: true, scale: 2 });
            assert.deepEqual([image.width, image.height], [200, 200]);
            assertColor(image, 50, 50, '#f00');
            assertColor(image, 150, 50, '#00f');
            assertColor(image, 150, 150, '#f00');
        }));

        test('an empty doodle downloads nothing and does not throw', () => chrome.withPage(async page => {
            let el = await mount(page, 'background: red;');
            await el.evaluate(el => el.style.cssText = 'display: block; width: 0; height: 0');
            assert.equal(await el.evaluate(el => el.export({ download: true }).then(() => 'done')), 'done');
        }));

        test('keeps @pattern and @scene images', () => chrome.withPage(async page => {
            let el = await mount(page, '@grid: 2 / 120px; @nth(1) { background: @pattern(fill: #0c0); } @nth(2) { background: @scene(sphere { r: .5; fill: #09f }); }');
            let live = (await shot(page, el)).image;
            let { image } = await exported(page, el, { detail: true });
            assertColor(image, 30, 30, '#0c0');
            assert.deepEqual(colorAt(image, 90, 25), colorAt(live, 90, 25));
            assert.ok(painted(image) >= painted(live) * .99);
        }));
    });
    test('cells: the elements it selects are its cells, and follow the list', () => chrome.withPage(async page => {
        await page.evaluate(() => document.body.innerHTML = '<ul>' + '<li>x</li>'.repeat(4) + '</ul>');
        let el = await mount(page, `
            @grid: 5;
            :doodle { --c: @p(#f00) }
            rotate: @r(-9deg, 9deg);
            @nth(2) { color: var(--c) }
            ::after { content: "@i/@I" }
        `, { seed: 1, cells: 'li' });
        let read = () => page.evaluate(() => [...document.querySelectorAll('li')].map(li => [
            getComputedStyle(li).rotate, getComputedStyle(li).color, getComputedStyle(li, '::after').content,
        ]));
        let first = await read();
        assert.equal(new Set(first.map(([rotate]) => rotate)).size, 4);
        assert.equal(first[1][1], 'rgb(255, 0, 0)');
        assert.deepEqual(first.map(([, , after]) => after), ['"1/4"', '"2/4"', '"3/4"', '"4/4"']);
        assert.equal(await el.evaluate(el => el.getAttribute('role')), null);
        assert.equal(await page.evaluate(() => getComputedStyle(document.body).boxSizing), 'content-box');

        // a longer list draws again with the same seed
        await page.evaluate(() => document.querySelector('ul').append(document.createElement('li')));
        await page.waitForFunction(() => getComputedStyle(document.querySelector('li:last-child'), '::after').content == '"5/5"');
        let second = await read();
        assert.deepEqual(second.slice(0, 4).map(([rotate]) => rotate), first.map(([rotate]) => rotate));

        // without the attribute it is a doodle of its own again
        await next(el, 'update');
        await el.evaluate(el => el.removeAttribute('cells'));
        await arrived(el);
        assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('li')].map(li => getComputedStyle(li).rotate)), Array(5).fill('none'));
        assert.equal(await el.evaluate(el => [el.shadowRoot.querySelectorAll('cell').length, el.children.length].join()), '25,0');
    }));

    test('cells: one cell with a filter is a doodle of its own again without the attribute', () => chrome.withPage(async page => {
        await page.evaluate(() => document.body.innerHTML = '<p>x</p>');
        let el = await mount(page, 'background: red; filter: @svg-filter(feTurbulence { baseFrequency: .1 });', { seed: 1, cells: 'p' });
        await next(el, 'update');
        await el.evaluate(el => el.removeAttribute('cells'));
        await arrived(el);
        assert.equal(await el.evaluate(el => el.shadowRoot.querySelectorAll('cell').length), 1);
    }));

    test('cells: its rules weigh one id against the page\'s own styles', () => chrome.withPage(async page => {
        await page.evaluate(() => document.body.innerHTML =
            '<style>ul li.k.k { color: blue } #u li { background-color: blue }</style><ul id="u"><li class="k">x</li><li class="k">x</li></ul>');
        await mount(page, 'color: red; background-color: red; @nth(2) { color: lime; background-color: lime }', { seed: 1, cells: 'li' });
        assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('li')].map(li =>
            [getComputedStyle(li).color, getComputedStyle(li).backgroundColor])), [
            ['rgb(255, 0, 0)', 'rgb(0, 0, 255)'],
            ['rgb(0, 255, 0)', 'rgb(0, 0, 255)'],
        ]);
    }));

    test('cells: @grid gives the columns, :doodle is their parent, and images, clicks and pause reach them', () => chrome.withPage(async page => {
        await page.evaluate(() => document.body.innerHTML =
            '<div id="p" style="display:grid;grid-template-columns:repeat(3,40px)">' + '<i style="height:40px"></i>'.repeat(6) + '</div>');
        let el = await mount(page, `
            @grid: 3;
            :doodle { --c: #0c0; outline: 2px solid }
            :doodle::before { content: ''; animation: k 1s infinite }
            @row(1) { background: var(--c) }
            @row(2) { background: @pattern(fill: #00f) }
            animation: k 1s infinite; @keyframes k { to { opacity: .5 } }
        `, { seed: 1, cells: 'i' });
        await page.waitForFunction(() => getComputedStyle(document.querySelectorAll('i')[4]).backgroundImage.startsWith('url("data:image/png'));
        assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('p')).outlineStyle), 'solid');
        assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('i')].map(i => getComputedStyle(i).backgroundColor).slice(0, 3)), Array(3).fill('rgb(0, 204, 0)'));
        assert.match(await page.evaluate(() => getComputedStyle(document.querySelector('i')).animationName), /^k-\w+$/);

        await el.evaluate(el => el.pause());
        assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('i')).animationPlayState), 'paused');
        assert.doesNotMatch(await page.evaluate(() => getComputedStyle(document.getElementById('p'), '::before').animationPlayState), /running/);
        await el.evaluate(el => el.resume());
        assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('i')).animationPlayState), 'running');
        assert.doesNotMatch(await page.evaluate(() => getComputedStyle(document.getElementById('p'), '::before').animationPlayState), /paused/);

        await el.evaluate(el => el.addEventListener('click:cell', e => el.clicked = [e.detail.x, e.detail.y]));
        await page.click('i:nth-child(5)');
        assert.deepEqual(await el.evaluate(el => el.clicked), [2, 2]);
    }));

    test('cells: ::letters and ::words split the text once, keep its markup, and read whole to screen readers', () => chrome.withPage(async page => {
        await page.evaluate(() => document.body.innerHTML = '<h1>Hi, <em>new</em> café 👩‍👩‍👧</h1><p>我们喜欢生成艺术，也喜欢写代码。</p>');
        await mount(page, 'display: inline-block; --i: @i', { seed: 1, cells: 'h1::letters' });
        await mount(page, '--n: @I', { seed: 1, cells: 'h1::words, p::words' });
        let got = await page.evaluate(() => {
            let words = el => [...el.querySelectorAll('[cssd-split=word]')].map(w => w.textContent);
            let letters = [...document.querySelectorAll('h1 [cssd-split=letter]')];
            return {
                h1: words(document.querySelector('h1')),
                p: words(document.querySelector('p')),
                letters: letters.length,
                last: getComputedStyle(letters.at(-1)).getPropertyValue('--i'),
                n: getComputedStyle(document.querySelector('[cssd-split=word]')).getPropertyValue('--n'),
                em: document.querySelector('em [cssd-split=word]').textContent,
                read: [...document.querySelectorAll('h1 [cssd-split=text]')].map(t => t.textContent).join(''),
                hidden: document.querySelector('[cssd-split=run]').getAttribute('aria-hidden'),
            };
        });
        assert.deepEqual(got.h1, ['Hi,', 'new', 'café', '👩‍👩‍👧']);
        assert.ok(got.p.includes('艺术，') && got.p.includes('也'), got.p.join('|'));
        assert.equal(got.letters, 11);
        assert.equal(got.last, '11');
        assert.equal(got.n, String(got.h1.length + got.p.length));
        assert.equal(got.em, 'new');
        assert.equal(got.read, 'Hi, new café 👩‍👩‍👧');
        assert.equal(got.hidden, 'true');
    }));

    test('cells: with ::letters and ::words, :doodle is the element they split', () => chrome.withPage(async page => {
        await page.evaluate(() => document.body.innerHTML = '<h1>Hi <em>new</em> café</h1><p>One two</p>');
        let el = await mount(page, ':doodle { outline: 2px solid; animation: k 1s infinite } @keyframes k { to { opacity: .5 } }', { seed: 1, cells: 'h1::letters' });
        await mount(page, ':doodle { outline: 2px dotted }', { seed: 1, cells: 'p::words' });
        let outlines = () => page.evaluate(() => [...document.querySelectorAll('h1, h1 *, p, p *')]
            .filter(el => getComputedStyle(el).outlineStyle !== 'none').map(el => el.localName));
        assert.deepEqual(await outlines(), ['h1', 'p']);
        await el.evaluate(el => el.pause());
        assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('h1')).animationPlayState), 'paused');
        await el.evaluate(el => el.removeAttribute('cells'));
        assert.deepEqual(await outlines(), ['p']);
    }));

    test('cells: ::letters gives the text back when the doodle goes', () => chrome.withPage(async page => {
        await page.evaluate(() => document.body.innerHTML = '<h1>Hi <em>new</em> café</h1>');
        let el = await mount(page, 'color: red;', { seed: 1, cells: 'h1::letters' });
        await el.evaluate(el => el.remove());
        assert.deepEqual(await page.evaluate(() => [document.querySelector('h1').innerHTML, document.querySelectorAll('[cssd-split]').length]),
            ['Hi <em>new</em> café', 0]);
    }));

    test('cells: rows and columns come from the page, follow a resize, and @udx measures from each element',() => chrome.withPage(async page => {
        await page.evaluate(() => document.body.innerHTML =
            '<div id="p" style="display:flex;flex-wrap:wrap;width:180px">' + '<i style="width:60px;height:40px"></i>'.repeat(7) + '</div>');
        await mount(page, '--at: @x @y @X @Y; --r: @r(1000); --d: $(@udx) $(@udy);', { seed: 1, cells: 'i' });
        let read = name => page.evaluate(name => [...document.querySelectorAll('i')].map(i => getComputedStyle(i).getPropertyValue(name)), name);
        assert.deepEqual(await read('--at'), ['1 1 3 3', '2 1 3 3', '3 1 3 3', '1 2 3 3', '2 2 3 3', '3 2 3 3', '1 3 3 3']);
        let rolls = await read('--r');

        await page.evaluate(() => document.getElementById('p').style.width = '120px');
        await page.waitForFunction(() => getComputedStyle(document.querySelectorAll('i')[2]).getPropertyValue('--at') === '1 2 2 4');
        assert.deepEqual(await read('--r'), rolls);

        let box = await page.evaluate(() => { let r = document.querySelectorAll('i')[4].getBoundingClientRect(); return [r.x + 30, r.y + 20]; });
        await page.mouse.move(box[0], box[1]);
        await page.waitForTimeout(100);
        let d = await read('--d');
        assert.equal(d[4].replace(/\s/g, ''), 'calc(30-30)calc(100-100)', d[4]);

        await page.evaluate(() => document.getElementById('p').style.width = '180px');
        await page.waitForFunction(() => getComputedStyle(document.querySelectorAll('i')[2]).getPropertyValue('--at') === '3 1 3 3');
    }));

    test('cells: @x is the place in the row, so short words under a wide one still count from the left', () => chrome.withPage(async page => {
        await page.evaluate(() => document.body.innerHTML = '<p style="font:16px/2 monospace;width:12ch;margin:0">Typography is a big deal</p>');
        await mount(page, '--at: @x @y', { seed: 1, cells: 'p::words' });
        let at = await page.evaluate(() => [...document.querySelectorAll('[cssd-split=word]')].map(w => w.textContent + ' ' + getComputedStyle(w).getPropertyValue('--at')));
        assert.deepEqual(at, ['Typography 1 1', 'is 1 2', 'a 2 2', 'big 3 2', 'deal 1 3']);
    }));

    test('cells: rows come from the layout the doodle\'s own styles make, and a layout that keeps moving is let be', () => chrome.withPage(async page => {
        await page.evaluate(() => document.body.innerHTML = '<style>i, b { width: 50px; height: 20px }</style>' +
            '<div id="a" style="display:flex;flex-wrap:wrap;width:180px">' + '<i></i>'.repeat(4) + '</div>' +
            '<div id="b" style="display:flex;flex-wrap:wrap;width:120px">' + '<b></b>'.repeat(2) + '</div>');
        await mount(page, 'width: 80px; --at: @x @y', { seed: 1, cells: '#a i' });
        await page.waitForFunction(() => getComputedStyle(document.querySelectorAll('i')[2]).getPropertyValue('--at') === '1 2');

        let el = await mount(page, '@match(y == 1) { width: 70px }', { seed: 1, cells: '#b b' });
        await page.waitForTimeout(300);
        await el.evaluate(el => {
            el.renders = 0;
            let render = el.render;
            el.render = (...args) => (el.renders++, render.apply(el, args));
        });
        await page.waitForTimeout(400);
        assert.equal(await el.evaluate(el => el.renders), 0);
    }));

    test('cells: a resize that keeps rows and columns draws again only for @udx', () => chrome.withPage(async page => {
        await page.evaluate(() => document.body.innerHTML =
            '<div id="p" style="display:flex;justify-content:center;width:300px">' + '<i style="width:60px;height:40px"></i>'.repeat(3) + '</div>');
        let plain = await mount(page, '--r: @r(1000)', { seed: 1, cells: 'i' });
        await mount(page, '--d: @udx', { seed: 1, cells: 'i' });
        await mount(page, '--e: @abs.mouse.dx', { seed: 1, cells: 'i' });
        await plain.evaluate(el => {
            el.renders = 0;
            let render = el.render;
            el.render = (...args) => (el.renders++, render.apply(el, args));
        });
        await page.evaluate(() => document.getElementById('p').style.width = '240px');
        await page.waitForFunction(() => getComputedStyle(document.querySelector('i')).getPropertyValue('--d').includes('60'));
        await page.waitForFunction(() => getComputedStyle(document.querySelector('i')).getPropertyValue('--e').includes('60'));
        assert.equal(await plain.evaluate(el => el.renders), 0);
    }));

    test('cells: splitting leaves the text nodes of the page in place, so a framework can still change or remove them', () => chrome.withPage(async page => {
        await page.evaluate(() => {
            document.body.innerHTML = '<h1>Hello world</h1>';
            window.text = document.querySelector('h1').firstChild;
        });
        await mount(page, '--i: @i', { seed: 1, cells: 'h1::letters' });
        let letters = () => page.evaluate(() => [...document.querySelectorAll('h1 [cssd-split=letter]')].map(l => l.textContent).join(''));
        assert.equal(await letters(), 'Helloworld');
        assert.deepEqual(await page.evaluate(() => [text.parentNode === document.querySelector('h1'), text.data]), [true, '']);

        await page.evaluate(() => text.data = 'Hi there');
        await page.waitForFunction(() => document.querySelectorAll('h1 [cssd-split=letter]').length === 7);
        assert.equal(await letters(), 'Hithere');
        assert.equal(await page.evaluate(() => getComputedStyle(document.querySelectorAll('h1 [cssd-split=letter]')[6]).getPropertyValue('--i')), '7');

        await page.evaluate(() => text.remove());
        await page.waitForFunction(() => !document.querySelector('h1 [cssd-split]'));
    }));
});
