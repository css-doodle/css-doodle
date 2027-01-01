import test from 'node:test';
import assert from 'node:assert/strict';

import parseCss from '../../src/parser/parse-css.js';
import parseGrid from '../../src/parser/parse-grid.js';
import generateCss from '../../src/generator/css.js';
import createRandom from '../../src/core/random.js';
import Func from '../../src/core/function.js';
import { doodleToImage } from '../../src/component/doodle-image.js';
import { stampSheet } from '../../src/component/clock.js';

const { CSSDoodle: Bare } = await import('../../src/component/index.js?bare');

// the component only defines its class when HTMLElement exists
globalThis.HTMLElement ??= class {};
const { CSSDoodle } = await import('../../src/component/index.js');

test('without HTMLElement the class still takes addons', () => {
    assert.doesNotThrow(() => Bare.use('x', { value: () => '' }));
});

test('reflow reads the host when no grid is rendered', () => {
    let touched = [];
    let noGrid = {
        shadowRoot: { querySelector: () => null },
        get offsetWidth() { touched.push('host'); return 0; },
    };
    assert.doesNotThrow(() => CSSDoodle.prototype.reflow.call(noGrid));
    assert.deepEqual(touched, ['host']);

    let grid = { get offsetWidth() { touched.push('grid'); return 0; } };
    CSSDoodle.prototype.reflow.call({ shadowRoot: { querySelector: () => grid } });
    assert.deepEqual(touched, ['host', 'grid']);
});

test('host-only rules ask for a reflow without rendering a grid', () => {
    // buildGrid and patch reflow on hasTransition/hasAnimation, but only
    // render <grid> when there are cell styles, container styles or
    // content; these doodles have neither
    for (let code of [
        ':doodle { animation: foo 1s; }',
        ':doodle { background: red; transition: background .4s; }',
    ]) {
        let { props, styles, content } = generateCss(parseCss(code), parseGrid('1'), 42, 64);
        assert.ok(props.hasAnimation || props.hasTransition, code);
        assert.equal(styles.cells, '', code);
        assert.equal(styles.container, '', code);
        assert.equal(Object.keys(content).length, 0, code);
    }
});

test('setStyle drops a promised style from a superseded render', async () => {
    let el = { textContent: 'old' };
    let host = {
        _generation: 1,
        shadowRoot: { querySelector: () => el },
        setStyle: CSSDoodle.prototype.setStyle,
    };
    let resolve;
    let pending = new Promise(r => { resolve = r; });
    host.setStyle(pending);
    assert.ok(host._styleReady instanceof Promise);
    host._generation++;
    resolve('stale');
    await pending;
    await new Promise(r => setTimeout(r));
    assert.equal(el.textContent, 'old');

    host.setStyle(Promise.resolve('fresh'));
    await host._styleReady;
    assert.equal(el.textContent, 'fresh');
});

test('export waits for styles and disables transitions without restamping animations', async t => {
    let serializer = globalThis.XMLSerializer;
    globalThis.XMLSerializer = class {
        serializeToString(root) { return `<style>${root.childNodes[0].textContent}</style>`; }
    };
    t.after(() => {
        if (serializer === undefined) delete globalThis.XMLSerializer;
        else globalThis.XMLSerializer = serializer;
    });
    let el = { textContent: 'old' };
    let host = {
        _generation: 1,
        animations: [],
        shadowRoot: {
            querySelector: () => el,
            querySelectorAll: () => [],
            childNodes: [el],
        },
        setStyle: CSSDoodle.prototype.setStyle,
        getBoundingClientRect: () => ({ width: 100, height: 100 }),
    };
    let resolve;
    host.setStyle(new Promise(r => { resolve = r; }));
    let exported = CSSDoodle.prototype.export.call(host);
    await Promise.resolve();
    assert.equal(el.textContent, 'old');
    let sheet = 'cell{transition:all 1s;animation:spin 4s -2500ms}';
    resolve(sheet);
    let { svg } = await exported;
    assert.ok(svg.includes(`<style>${sheet}</style>`));
    assert.equal(svg.split('transition:none!important').length - 1, 1);
    assert.ok(!svg.includes('animation-play-state:paused'));
});

test('nested doodle images keep animating and hold when the host pauses', async () => {
    const host = (ms, paused = false) => ({
        extra: {},
        compiled: { seed: 42 },
        getMaxGrid: () => 64,
        report: () => {},
        hasAttribute: () => paused,
        _clock: { base: ms, since: 0 },
        clockNow: () => ms,
    });
    const decode = source => {
        assert.ok(source.startsWith('data:image/svg+xml,'));
        return decodeURIComponent(source.slice(source.indexOf(',') + 1));
    };
    let code = 'transition:all 1s;animation:spin 4s;';
    // a running host: animations run, transitions do not
    let svg = decode(await doodleToImage(host(0), code, {}));
    assert.equal(svg.split('transition:none!important').length - 1, 1);
    assert.match(svg, /animation:\s*spin 4s;/);
    assert.ok(!svg.includes('animation-play-state:paused'));
    // resumed at 2.5s: in phase with the host, still running
    svg = decode(await doodleToImage(host(2500), code, {}));
    assert.match(svg, /animation:\s*spin 4s -2500ms;/);
    assert.ok(!svg.includes('animation-play-state:paused'));
    // paused at 2.5s: that frame, held
    svg = decode(await doodleToImage(host(2500, true), code, {}));
    assert.match(svg, /animation:\s*spin 4s -2500ms;/);
    assert.equal(svg.split('animation-play-state:paused!important').length - 1, 1);
    // inline svg content: SMIL runs, and holds its frame when paused
    let smil = '@grid:1;@content:@svg(circle{r:1;animate r: 1;3 / 2s infinite})';
    assert.doesNotMatch(decode(await doodleToImage(host(0), smil, {})), /<animate[^>]*begin=/);
    assert.match(decode(await doodleToImage(host(1500), smil, {})), /<animate[^>]*begin="-1500ms"(?! end)/);
    assert.match(decode(await doodleToImage(host(1500, true), smil, {})), /<animate[^>]*begin="-1500ms" end="1ms" fill="freeze"/);
});

test('an animated nested doodle image carries one SMIL element for chrome', async () => {
    let host = {
        extra: {},
        compiled: { seed: 42 },
        getMaxGrid: () => 64,
        report: () => {},
        hasAttribute: () => false,
        _clock: { base: 0 },
        clockNow: () => 0,
    };
    const svg = async code => {
        let url = await doodleToImage(host, code, {});
        return decodeURIComponent(url.slice(url.indexOf(',') + 1));
    };
    let animated = await svg("::before { content: ''; animation: k 1s infinite; }");
    assert.equal(animated.split('<set ').length - 1, 1);
    assert.ok(!(await svg('background: red;')).includes('<set '));
});

test('restamp redraws nested doodles and svg image clocks on pause and resume', () => {
    let applied = 0;
    let attrs = new Set();
    const host = compiled => ({
        compiled,
        hasAttribute: name => attrs.has(name),
        applyStyles: () => applied++,
        restamp: CSSDoodle.prototype.restamp,
    });
    let nested = host({ doodles: { d1: {} }, styles: { top: '', all: '' } });
    let clocks = host({ doodles: {}, styles: { top: '', all: 'a{background:url("data:image/svg+xml;utf8,%3Csvg%3E%3Canimate%2F%3E%3C%2Fsvg%3E")}' } });
    let plain = host({ doodles: {}, styles: { top: '', all: 'a{animation:x 1s}' } });
    host(undefined).restamp();
    assert.equal(applied, 0, 'nothing compiled yet');
    for (let paused of [false, true]) {
        if (paused) attrs.add('cssd-paused');
        applied = 0;
        nested.restamp();
        clocks.restamp();
        plain.restamp();
        assert.equal(applied, 2, paused ? 'paused' : 'resumed');
    }
});

test('a nested doodle is drawn from the render that asked for it', async () => {
    // a render still resolving when the next one lands used to read
    // host.compiled at that later moment: it drew from a stream that was not
    // its own, so the same source and seed could paint a different picture
    const owner = (seed) => ({ seed, random: createRandom(String(seed)).random });
    const host = (compiled) => ({
        extra: {},
        compiled,
        getMaxGrid: () => 64,
        report: () => {},
        hasAttribute: () => false,
        _clock: { base: 0 },
        clockNow: () => 0,
    });
    const code = 'background: @p(red, blue, green); transform: scale(@r(.5, 1));';

    // the asking render is the one named in the options, whatever the host
    // has compiled since; both sides get a fresh stream of the same seed
    const asked = await doodleToImage(host(owner('99999')), code, { compiled: owner('12345') });
    const settled = await doodleToImage(host(owner('12345')), code, {});
    const other = await doodleToImage(host(owner('99999')), code, {});

    assert.equal(asked, settled, 'the asking render decides, not the host');
    assert.notEqual(other, settled, 'a different seed is a different picture');
});

test('the host clock freezes while paused', async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    let attrs = new Set();
    let restamped = 0;
    let host = {
        _clock: { base: 0, since: 0 },
        animations: [],
        shadowRoot: { querySelectorAll: () => [] },
        hasAttribute: name => attrs.has(name),
        setAttribute: name => attrs.add(name),
        removeAttribute: name => attrs.delete(name),
        restamp: () => restamped++,
        syncSvgAnimations: () => {},
        pauseCells: () => {},
        clockNow: CSSDoodle.prototype.clockNow,
        pause: CSSDoodle.prototype.pause,
        resume: CSSDoodle.prototype.resume,
    };
    assert.equal(host.clockNow(), 0, 'not started until a sheet lands');
    host._clock.since = performance.now();
    await sleep(30);
    assert.ok(host.clockNow() >= 20);

    host.pause();
    let frozen = host.clockNow();
    await sleep(30);
    assert.equal(host.clockNow(), frozen);
    host.pause();
    assert.equal(restamped, 1, 'a second pause is a no-op');

    host.resume();
    await sleep(30);
    assert.ok(host.clockNow() >= frozen + 20);
    host.resume();
    assert.equal(restamped, 2, 'a second resume is a no-op');
});

test('a warning is dispatched each time, and printed once', () => {
    let printed = [];
    let events = [];
    let warn = console.warn;
    console.warn = message => printed.push(message);
    try {
        let host = { _warned: new Set(), triggerEvent: (name, detail) => (events.push(detail.message), true) };
        CSSDoodle.prototype.report.call(host, [{ message: '@pattern: syntax error' }]);
        CSSDoodle.prototype.report.call(host, [{ message: '@pattern: syntax error' }]);
    } finally {
        console.warn = warn;
    }
    assert.deepEqual(events, ['@pattern: syntax error', '@pattern: syntax error']);
    assert.deepEqual(printed, ['@pattern: syntax error']);
});

test('a render waiting for a font draws nothing, and the redraw prints each warning once', async () => {
    let links = [], faces = [], printed = [], renders = 0, mounts = 0, warn = console.warn, doc = globalThis.document;
    globalThis.document = {
        createElement: tag => tag === 'link' ? {} : { getContext: () => ({ measureText: () => ({}) }) },
        head: { appendChild: link => links.push(link) },
        fonts: { check: () => true, load: async () => [], [Symbol.iterator]: () => faces.values() },
    };
    console.warn = message => printed.push(message);
    try {
        let host = Object.assign(Object.create(CSSDoodle.prototype), {
            getAttribute: () => null, hasAttribute: () => false,
            _warned: new Set(), _generation: 0, extra: {},
            cleanup() { this._generation++; },
            style: { removeProperty() {} },
            shouldRebuild: () => false, patch() { mounts++; },
            triggerEvent: () => true,
            render(...args) { renders++; return CSSDoodle.prototype.render.apply(this, args); },
        });
        host.render('clip-path: @shape(text: A; font: @google-font(Warn Once)); width: @nope(1);');
        assert.equal(mounts, 0);
        faces.push({ family: 'Warn Once' });
        links[0].onload();
        await new Promise(resolve => setTimeout(resolve, 10));
        assert.equal(renders, 2);
        assert.equal(mounts, 1);
        assert.deepEqual(printed.map(m => m.split(' (')[0]), ['unknown @nope()']);
    } finally {
        console.warn = warn;
        globalThis.document = doc;
    }
});

test('a face that failed, or that Safari is still swapping in, is waited for once', async () => {
    let face = { family: 'Swap Late', status: 'error' }, loads = 0, renders = 0, mounts = 0, doc = globalThis.document;
    globalThis.document = {
        createElement: () => ({ getContext: () => ({ measureText: () => ({}) }) }),
        fonts: { check: () => true, load: async () => { loads++; }, [Symbol.iterator]: () => [face].values() },
    };
    let make = () => Object.assign(Object.create(CSSDoodle.prototype), {
        getAttribute: () => null, hasAttribute: () => false,
        _warned: new Set(), _generation: 0, extra: {},
        cleanup() { this._generation++; },
        style: { removeProperty() {} },
        shouldRebuild: () => false, patch() { mounts++; },
        triggerEvent: () => true,
        render(...args) { renders++; return CSSDoodle.prototype.render.apply(this, args); },
    });
    let settle = () => new Promise(resolve => setTimeout(resolve, 10));
    try {
        make().render("clip-path: @shape(text: A; font: 900 'Swap Late')");
        assert.equal(mounts, 0);
        await settle();
        assert.deepEqual([loads, renders, mounts], [1, 2, 1]);
        make().render("clip-path: @shape(text: A; font: 900 'Swap Late')");
        assert.deepEqual([loads, renders, mounts], [1, 3, 2]);
        make().render('clip-path: @shape(text: A; font: 900 Georgia)');
        assert.deepEqual([loads, renders, mounts], [1, 4, 3]);
    } finally {
        globalThis.document = doc;
    }
});

test('a generator warning reports the line and column of its offset', () => {
    let printed = [];
    let warn = console.warn;
    console.warn = message => printed.push(message);
    try {
        let host = { _warned: new Set(), triggerEvent: () => true };
        let source = 'background: red;\n  width: @nope(1);';
        let { warnings } = generateCss(parseCss(source), parseGrid('1'), 42, 64);
        CSSDoodle.prototype.report.call(host, warnings, source);
        CSSDoodle.prototype.report.call(host, [{ message: 'parser', pos: [4, 2] }, { message: 'plain' }], source);
    } finally {
        console.warn = warn;
    }
    assert.deepEqual(printed, [
        'unknown @nope() (2:10)',
        'parser (3:5)',
        'plain',
    ]);
});

test('a nested doodle url is escaped text, not base64, and hidden from the clock', async () => {
    const host = (ms = 0) => ({
        extra: {},
        compiled: { seed: 42 },
        getMaxGrid: () => 64,
        report: () => {},
        hasAttribute: () => false,
        _clock: { base: ms, since: 0 },
        clockNow: () => ms,
    });
    // a doodle in a doodle: the inner url sits in the CDATA of the outer sheet
    let code = 'animation: spin 4s; :after { content: "中 #1 50%"; } background: @doodle(color: red;);';
    let url = await doodleToImage(host(), code, {});
    assert.ok(url.startsWith('data:image/svg+xml,'));
    let text = url.slice(url.indexOf(',') + 1);
    // no character that ends the css string, the url, or the CDATA around it
    assert.doesNotMatch(text, /["#\n\r\\]|]]>/);
    let svg = decodeURIComponent(text);
    assert.ok(svg.includes('content:"中 #1 50%"'), svg);
    assert.ok(svg.includes('url("data:image/svg+xml,'), svg);
    // the host clock shifts its own animations, not the ones inside the image
    let sheet = `cell{animation:spin 4s;background:url("${url}")}`;
    let stamped = stampSheet(host(2500), sheet);
    assert.ok(stamped.startsWith('cell{animation:spin 4s -2500ms;'), stamped);
    assert.ok(stamped.includes(url));
});

test(']]> in a nested doodle sheet does not end its CDATA section', async () => {
    let host = {
        extra: {},
        compiled: { seed: 42 },
        getMaxGrid: () => 64,
        report: () => {},
        hasAttribute: () => false,
        _clock: { base: 0 },
        clockNow: () => 0,
    };
    let url = await doodleToImage(host, ':after { content: "]]>"; } color: red;', {});
    let svg = decodeURIComponent(url.slice(url.indexOf(',') + 1));
    let style = svg.slice(svg.indexOf('<style>') + 7, svg.indexOf('</style>'));
    // the sections, read back as XML would, give the sheet with its ]]>
    let text = style.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
    assert.ok(text.includes('content:"]]>"'), style);
    assert.ok(text.includes('color:red'), style);
});

test('a restamp redraws a nested doodle without drawing from the random stream again', async () => {
    let draws = 0;
    let compiled = { seed: 42, random: () => (draws++ % 7) / 7 };
    let host = ms => ({
        extra: {},
        compiled,
        getMaxGrid: () => 64,
        report: () => {},
        hasAttribute: () => false,
        _clock: { base: ms, since: 0 },
        clockNow: () => ms,
    });
    let code = 'background: @p(red, blue, green, gold); animation: spin 4s;';
    let options = { instance: 'doodle-1', compiled };
    let first = decodeURIComponent(await doodleToImage(host(0), code, options));
    let used = draws;
    assert.ok(used > 0);
    // the clock moved on: the image is stamped again, the colours stay
    let again = decodeURIComponent(await doodleToImage(host(1000), code, options));
    assert.equal(draws, used);
    assert.match(again, /animation:\s*spin 4s -1000ms/);
    assert.equal(again.replace(/ -1000ms/g, ''), first);
    // another render composes afresh
    await doodleToImage(host(0), code, { ...options, compiled: { ...compiled } });
    assert.ok(draws > used);
});

test('a host parsed with a declarative shadow root renders at once, even with no source', () => {
    for (let [declared, expected] of [[true, 'load'], [false, 'wait']]) {
        let calls = [];
        let host = Object.assign(Object.create(CSSDoodle.prototype), {
            _declared: declared,
            innerHTML: '',
            hasAttribute: name => name === 'role',
            getAttribute: () => null,
            getRootNode: () => ({}),
            load: () => calls.push('load'),
            waitForSource: () => calls.push('wait'),
        });
        host.connectedCallback();
        assert.deepEqual(calls, [expected]);
    }
});

test('loading="lazy" waits for the viewport, unless there is no observer, the doodle has drawn, or it has cells', () => {
    let run = (over = {}, lazy = true) => {
        let calls = [];
        let host = Object.assign(Object.create(CSSDoodle.prototype), {
            innerHTML: 'color: red;',
            hasAttribute: name => name === 'role',
            getAttribute: name => name === 'loading' && lazy ? 'lazy' : null,
            getRootNode: () => ({}),
            load: () => calls.push('load'),
            waitForViewport: () => calls.push('viewport'),
            ...over,
        });
        host.connectedCallback();
        return calls;
    };
    assert.deepEqual(run(), ['load']);
    globalThis.IntersectionObserver = class { observe() {} disconnect() {} };
    try {
        assert.deepEqual(run(), ['viewport']);
        assert.deepEqual(run({}, false), ['load']);
        assert.deepEqual(run({ compiled: {} }), ['load']);
        assert.deepEqual(run({ hasAttribute: name => name === 'cells' }), ['load']);
    } finally {
        delete globalThis.IntersectionObserver;
    }
});

test('load leaves a prerendered template and filter holder out of the source', () => {
    let source = 'color: red;';
    let rendered;
    let host = Object.assign(Object.create(CSSDoodle.prototype), {
        innerHTML: source + '<template shadowrootmode="open"></template><ft slot="ft"></ft>',
        querySelectorAll(selector) {
            assert.equal(selector, ':scope>template[shadowrootmode],:scope>ft');
            return [{ remove: () => { this.innerHTML = source; } }];
        },
        render(code) { rendered = code; this._styleReady = Promise.resolve(); },
        hasAttribute: () => false,
        triggerEvent: () => {},
    });
    globalThis.document = { createElement: () => ({ set innerHTML(v) { this.textContent = v; } }) };
    try {
        host.load();
    } finally {
        delete globalThis.document;
    }
    assert.equal(rendered, source);
});

test('the source of a cells doodle leaves its own sheets out', () => {
    let host = Object.assign(Object.create(CSSDoodle.prototype), {
        innerHTML: '<style>a{}</style><style>b{}</style>',
        querySelectorAll: () => [],
    });
    let sheet = text => ({ remove() { host.innerHTML = host.innerHTML.replace(text, ''); } });
    host._sheet = sheet('<style>a{}</style>');
    host._vars = sheet('<style>b{}</style>');
    globalThis.document = { createElement: () => ({ set innerHTML(v) { this.textContent = v; } }) };
    try {
        assert.equal(host.source(), '');
    } finally {
        delete globalThis.document;
    }
});

test('an attribute change on a detached doodle waits for the next load', () => {
    let calls = [];
    let host = Object.assign(Object.create(CSSDoodle.prototype), {
        compiled: {},
        isConnected: false,
        update() { calls.push('update'); },
        autoUpdate() { calls.push('autoUpdate'); },
    });
    host.attributeChangedCallback('seed', '1', '2');
    host.attributeChangedCallback('auto:update', null, '500');
    assert.deepEqual(calls, []);
    Object.defineProperty(host, 'isConnected', { value: true });
    host.attributeChangedCallback('seed', '2', '3');
    host.attributeChangedCallback('auto:update', '500', '900');
    assert.deepEqual(calls, ['update', 'autoUpdate']);
});

test('load keeps a plain template wrapper around the source', () => {
    // <css-doodle><template>code</template></css-doodle> is how the CLI and
    // other embedders pass source, only prerendered templates are dropped
    let source = '<template>color: red;</template>';
    let rendered;
    let host = Object.assign(Object.create(CSSDoodle.prototype), {
        innerHTML: source,
        querySelectorAll(selector) {
            assert.equal(selector, ':scope>template[shadowrootmode],:scope>ft');
            return [];
        },
        render(code) { rendered = code; this._styleReady = Promise.resolve(); },
        hasAttribute: () => false,
        triggerEvent: () => {},
    });
    globalThis.document = { createElement: () => ({ set innerHTML(v) { this.textContent = v; } }) };
    try {
        host.load();
    } finally {
        delete globalThis.document;
    }
    assert.equal(rendered, source);
});

test('waitForSource waits for the end tag while the document parses', () => {
    let fire;
    let Observer = globalThis.MutationObserver;
    globalThis.MutationObserver = class { constructor(fn) { fire = fn; } observe() {} disconnect() {} };
    try {
        let loads = 0;
        let host = {
            ownerDocument: { readyState: 'loading', addEventListener() {}, removeEventListener() {} },
            parentNode: { nextSibling: null },
            nextSibling: null,
            isConnected: true,
            getRootNode: () => ({}),
            load() { loads++; this.compiled = {}; },
            waitForSource: CSSDoodle.prototype.waitForSource,
        };
        host.waitForSource();
        fire();
        assert.equal(loads, 0, 'a text node alone may be a chunk of the source');
        host.nextSibling = {};
        fire();
        assert.equal(loads, 1, 'the parser has passed the end tag');
        // the last child of its parent: the parser passes the parent's end tag instead
        host = { ...host, parentNode: { nextSibling: null }, nextSibling: null, compiled: undefined };
        host.waitForSource();
        fire();
        assert.equal(loads, 1);
        host.parentNode.nextSibling = {};
        fire();
        assert.equal(loads, 2, 'the parser has passed an ancestor');
        // a parsed document loads on the first mutation
        host = { ...host, ownerDocument: { ...host.ownerDocument, readyState: 'complete' }, nextSibling: null, compiled: undefined };
        host.waitForSource();
        fire();
        assert.equal(loads, 3);
    } finally {
        globalThis.MutationObserver = Observer;
    }
});

test('buildGrid writes the whole sheet without placeholders and reflows only for a transition', () => {
    let written, reflows = 0;
    let host = {
        shadowRoot: { set innerHTML(html) { written = html; } },
        reflow: () => reflows++,
        mount() {},
        buildGrid: CSSDoodle.prototype.buildGrid,
    };
    let build = code => {
        let grid = parseGrid('2');
        let compiled = generateCss(parseCss(code), grid, 42, 64);
        host.buildGrid(compiled, grid);
        return compiled;
    };
    let compiled = build('@size: 10px; background: @doodle(background: red;); animation: a 1s;');
    assert.ok(compiled.props.hasAnimation);
    assert.ok(compiled.styles.all.includes('${'), 'the sheet holds an image placeholder');
    assert.ok(written.includes('10px') && written.includes('<grid'), 'cells are sized before images are measured');
    assert.ok(!written.includes('${'), 'placeholders are stripped, their } would close a block');
    assert.equal(reflows, 0, 'animations start without a forced layout');
    build('background: red; transition: background 1s;');
    assert.ok(!written.includes('transition'), 'a transition runs in from the host rules alone');
    assert.equal(reflows, 1);
    build('background: red;');
    assert.ok(!written.includes('background'), 'with no images to wait for, the whole sheet follows at once');
    assert.equal(reflows, 1);
});

test('shouldRebuild reads the first child instead of serializing the shadow root', () => {
    let host = {
        shadowRoot: { firstChild: null, get innerHTML() { throw new Error('serialized'); } },
        shouldRebuild: CSSDoodle.prototype.shouldRebuild,
    };
    assert.equal(host.shouldRebuild({}, {}, {}), true);
});

test('an unused name the doodle reads elsewhere, as in @p(a, b), is not reported', t => {
    let warn = t.mock.method(console, 'warn', () => {});
    let host = { _code: '@shape(a: 1; b: 2; r: @p(a, b); rr: .5)', _warned: new Set(), triggerEvent: () => true, report: CSSDoodle.prototype.report };
    host.report([{ message: 'unused a' }, { message: 'unused rr' }]);
    assert.deepEqual(warn.mock.calls.map(call => call.arguments[0]), ['unused rr']);
    // the first row of a body is no pick key
    host._code = '@pattern(fil: red; fill: red)';
    host.report([{ message: 'unused fil' }]);
    assert.deepEqual(warn.mock.calls.map(call => call.arguments[0]), ['unused rr', 'unused fil']);
});

test('render and update events follow the sheet', async () => {
    let events = [];
    let resolve;
    let host = {
        _code: 'x',
        hasAttribute: () => false,
        triggerEvent: name => events.push(name),
        render() { this._styleReady = new Promise(r => { resolve = r; }); },
        load: CSSDoodle.prototype.load,
        update: CSSDoodle.prototype.update,
    };
    const tick = () => new Promise(r => setTimeout(r));
    host.load();
    await tick();
    assert.deepEqual(events, [], 'the sheet is still pending');
    resolve();
    await tick();
    assert.deepEqual(events, ['render']);
    events = [];
    host.update();
    await tick();
    assert.deepEqual(events, ['beforeUpdate']);
    resolve();
    await tick();
    assert.deepEqual(events, ['beforeUpdate', 'render', 'update']);
});

test('a redraw keeps the host variables of the images it draws again', () => {
    let removed = [];
    let next = { patterns: { 'p-1': {} } };
    let host = {
        compiled: { patterns: { 'p-1': {}, 'p-2': {} } },
        vars: { removeProperty: name => removed.push(name) },
        cleanup() {},
        generate() { return this.compiled = next; },
        getGrid() {},
        getUse: () => '',
        getAttribute: () => null,
        shouldRebuild: () => false,
        patch() {},
        render: CSSDoodle.prototype.render,
        disconnectedCallback: CSSDoodle.prototype.disconnectedCallback,
    };
    host.render('code');
    assert.deepEqual(removed, ['--p-2']);
    removed = [];
    host.disconnectedCallback();
    assert.deepEqual(removed, ['--p-1']);
});

test('the click that ends a drag neither updates the doodle nor clicks a cell', () => {
    let updates = 0, events = [];
    let shadowRoot = {};
    let cell = { localName: 'cell', id: 'c-1-2-1', getRootNode: () => shadowRoot };
    let host = {
        shadowRoot,
        hasAttribute: name => name === 'click:update',
        update() { updates++; },
        triggerEvent(name) { events.push(name); },
    };
    let click = { composedPath: () => [cell] };
    for (let dragged of [true, false]) {
        host._dragged = dragged;
        CSSDoodle.prototype.dispatchCellClick.call(host, click);
    }
    assert.equal(updates, 1);
    assert.deepEqual(events, ['click:cell']);
});

test('a click in a cell element without a number updates the doodle and names no cell', () => {
    let events = [], shadowRoot = {};
    let host = {
        shadowRoot,
        hasAttribute: name => name === 'click:update',
        update() { events.push('update'); },
        triggerEvent(name) { events.push(name); },
    };
    let cell = { localName: 'cell', id: '', className: '', getRootNode: () => shadowRoot };
    CSSDoodle.prototype.dispatchCellClick.call(host, { composedPath: () => [cell] });
    CSSDoodle.prototype.dispatchCellClick.call(host, { composedPath: () => [] });
    assert.deepEqual(events, ['update', 'update']);
});

test('use() adds a value addon that reads the cell and the seeded random', () => {
    CSSDoodle.use('addon-tag', {
        value: (args, { i, x, y, I, X, Y, random, words }) =>
            [args.join('|'), `${i}/${I}`, `${x},${y}/${X},${Y}`, words('a (b c)').join('_'), random()].join(':'),
    });
    let compose = () => generateCss(parseCss('@grid: 2x1; --v: @addon-tag(a, b c);'), parseGrid('1'), 42, 64).styles.cells;
    let cells = compose();
    assert.match(cells, /#c-1-1-1 \{--v:a\|b c:1\/2:1,1\/2,1:a_\(b c\):0\.\d+;/);
    assert.match(cells, /#c-2-1-1 \{--v:a\|b c:2\/2:2,1\/2,1:a_\(b c\):0\.\d+;/);
    assert.equal(compose(), cells);
});

test('use() gives a value addon the seed, colors, and a state kept per call for one draw', () => {
    CSSDoodle.use('addon-state', {
        value: ([tag], { i, seed, color, state, random }) => {
            state.first ??= tag + i + ':' + random();
            return [i, seed, color('red'), state.first].join('|');
        },
    });
    let host = { getRgbaColor: value => value == 'red' ? [255, 0, 0, 1] : null };
    let compose = () => generateCss(parseCss('@grid: 2x1; --a: @addon-state(a); --b: @addon-state(b);'), parseGrid('1'), 42, 64, null, '', host).styles.cells;
    let cells = compose();
    let a = [...cells.matchAll(/--a:([^;]+);/g)].map(m => m[1].split('|'));
    let b = [...cells.matchAll(/--b:([^;]+);/g)].map(m => m[1].split('|'));
    assert.deepEqual(a.map(v => v.slice(0, 3)), [['1', '42', '255,0,0,1'], ['2', '42', '255,0,0,1']]);
    assert.match(a[0][3], /^a1:0\.\d+$/);
    assert.equal(a[1][3], a[0][3]);
    assert.match(b[0][3], /^b1:/);
    assert.equal(b[1][3], b[0][3]);
    assert.equal(compose(), cells);
});

test('use() gives a value addon a stream of its own: kept apart from @r, the same in its variants, new for each seed and key', () => {
    CSSDoodle.use('addon-stream', { value: ([key], { stream }) => stream(key)() });
    CSSDoodle.use('addon-stream.kind', { value: ([key], { stream }) => stream(key)() });
    let draw = (code, seed = 42) => Object.fromEntries([...generateCss(parseCss(code), parseGrid('1'), seed, 64).styles.cells
        .matchAll(/--(\w+):([^;]+);/g)].map(m => m.slice(1)));
    let code = '--a: @addon-stream(); --r: @r(1); --b: @addon-stream.kind(); --c: @addon-stream(x);';
    let one = draw(code);
    assert.equal(one.r, draw('--r: @r(1);').r);
    assert.equal(one.a, one.b);
    assert.notEqual(one.a, one.c);
    assert.deepEqual(draw(code), one);
    assert.notEqual(draw(code, 'learn').a, draw(code, 'other').a);
});

test('use() gives an addon parse(): declarations, names alone and blocks, read as @shape() reads them', () => {
    let read;
    CSSDoodle.use('addon-parse', { value: (args, { parse }) => (read = parse(args.join(',')), 'x') });
    let parse = code => (generateCss(parseCss(`--a: @addon-parse(${code});`), parseGrid('1'), 42, 64), read);
    let row = (name, value) => ({ name, value });
    assert.deepEqual(parse('fill: red; solid; dash: 1 2;'), [row('fill', 'red'), { name: 'solid' }, row('dash', '1 2')]);
    assert.deepEqual(parse('fill, line: red; w, h: 1, 2; at: 1, 2'), [row('fill', 'red'), row('line', 'red'), row('w', '1'), row('h', '2'), row('at', '1,2')]);
    assert.deepEqual(parse('leaf { size: 2; tip { r: 1 } } fill: blue; leaf*3 {}'), [{ name: 'leaf', body: 'size:2;tip{r:1}' }, row('fill', 'blue'), { name: 'leaf*3', body: '' }]);
    assert.deepEqual(parse('leaf, tip { size: 2 }'), [{ name: 'leaf', body: 'size:2' }, { name: 'tip', body: 'size:2' }]);
    assert.deepEqual(parse('#, .: 1; ,: 2; :: 3'), [row('#', '1'), row('.', '1'), row(',', '2'), row(':', '3')]);
    assert.deepEqual(parse(`a: 'it\\'s; {ok'; b: url(x;y.png); /* c: 1; */ d: (1; 2)`), [row('a', `'it\\'s; {ok'`), row('b', 'url(x;y.png)'), row('d', '(1;2)')]);
    assert.deepEqual(parse('n: @i; m: $(1 + 2)'), [row('n', '1'), row('m', '3')]);
    assert.deepEqual(parse('a: @doodle(color: red;); b, c: @doodle(color: red;), 2').map(({ name, value }) => name + value.replace(/{.*}/, '{}')), ['a${}', 'b${}', 'c2']);
    assert.deepEqual(parse(''), []);
});

test('use() adds a shader addon as an image under its own name', () => {
    CSSDoodle.use('addon-image', { shader: code => `void main() { FragColor = vec4(${code}); }` });
    let { patterns } = generateCss(parseCss('background: @addon-image(1, 0, 0, 1);'), parseGrid('1'), 42, 64);
    assert.deepEqual(Object.values(patterns).map(p => [p.fname, p.source]), [['addon-image', '1,0,0,1']]);
});

test('use() gives a shader addon expr(): the math of @pattern as GLSL, with t the time in seconds and units read', () => {
    CSSDoodle.use('addon-expr', { shader: (code, { expr }) => JSON.stringify(code.split(';').map(expr)) });
    let warnings = [];
    let out = Func['addon-expr'].shader('9 + 2 * sin(t);t % 2;π / 2;9% + .25turn - 90deg;turn / 4 - 90 * deg;9%2;nope;1 +;var(--cssd-utime)', {}, message => warnings.push(message));
    assert.deepEqual(JSON.parse(out), [
        '(9.0 + (2.0 * sin(u_time)))', '(u_time - 2.0 * trunc(u_time / 2.0))', '(3.1415927 / 2.0)', '((9.0 + 90.0) - 90.0)', '((360.0 / 4.0) - (90.0 * 1.0))', '(9.0 - 2.0 * trunc(9.0 / 2.0))', null, null, null,
    ]);
    assert.deepEqual(warnings, ['unknown nope', 'trailing +', 'use t']);
});

test('use() adds @name.variant() under an addon\'s own name only', t => {
    let warn = t.mock.method(console, 'warn', () => {});
    CSSDoodle.use('addon-kind', { value: () => 'base' });
    CSSDoodle.use('addon-kind.one', { value: ([v]) => 'one ' + v });
    CSSDoodle.use('addon-kind.two', { shader: code => `void main() { FragColor = vec4(${code}); }` });
    CSSDoodle.use('addon-kind.one', { value: () => 'again' });
    CSSDoodle.use('plot.mine', { value: () => 'built-in' });
    CSSDoodle.use('addon-kind.name', { value: () => 'own key' });
    assert.deepEqual(warn.mock.calls.map(call => call.arguments[0]), ['invalid @plot.mine', '@addon-kind.name exists']);
    let { styles, patterns } = generateCss(parseCss('--a: @addon-kind(); --b: @addon-kind.one(x); --c: @addon-kind.r(1, 1); background: @addon-kind.two(1, 0, 0, 1);'), parseGrid('1'), 42, 64);
    assert.match(styles.cells, /--a:base;\s*--b:one x;\s*--c:base;/);
    assert.deepEqual(Object.values(patterns).map(p => [p.fname, p.source]), [['addon-kind.two', '1,0,0,1']]);
});

test('use() adds a doodle addon as a variant of @doodle: the body as written, back as the code of a tile', t => {
    let warn = t.mock.method(console, 'warn', () => {});
    let seen = [];
    CSSDoodle.use('doodle.addon-tile', {
        doodle: (code, { size, seed, stream, words }) => {
            seen.push([code, size, seed, stream('k')() == stream('k')(), words('a (b c)').length]);
            return { code: '@grid: 2; background: red;', size: '60x40' };
        },
    });
    CSSDoodle.use('doodle.addon-text', { doodle: code => code + 'color: red;' });
    CSSDoodle.use('doodle.addon-throws', { doodle: () => { throw new Error('bad tile'); } });
    CSSDoodle.use('addon-alone', { doodle: code => code });
    CSSDoodle.use('doodle.addon-value', { value: () => 'x' });
    assert.deepEqual(warn.mock.calls.map(call => call.arguments[0]), [
        'invalid @addon-alone', 'invalid @doodle.addon-value',
    ]);
    let compose = code => generateCss(parseCss(code), parseGrid('1'), 42, 64);
    let { styles, doodles } = compose('background: @doodle30.addon-tile(@p(a, b)), @doodle.addon-text(x: y;);');
    assert.deepEqual(seen, [['@p(a, b)', '30', '42', true, 2]]);
    assert.deepEqual(Object.values(doodles).map(d => [d.doodle, d.arg, d.tile]), [
        ['@grid: 2; background: red;', '60x40', true],
        ['x: y;color: red;', undefined, true],
    ]);
    assert.match(styles.cells, /background-size:auto,auto;/);
    assert.deepEqual(compose('background: @doodle.addon-throws(z);').warnings.map(w => w.message), ['bad tile']);
});

test('use() keeps taken names, a second copy of an addon is left out quietly, and a throwing addon only warns', t => {
    let warn = t.mock.method(console, 'warn', () => {});
    CSSDoodle.use('r', { value: () => 'taken' });
    CSSDoodle.use('sin', { value: () => 'taken' });
    CSSDoodle.use('addon-none', () => 'no kind');
    CSSDoodle.use('addon-twice', { value: () => 'first' });
    CSSDoodle.use('addon-twice', { value: () => 'second' });
    assert.deepEqual(warn.mock.calls.map(call => call.arguments[0]), ['@r exists', '@sin exists', 'invalid @addon-none']);
    assert.match(generateCss(parseCss('--t: @addon-twice();'), parseGrid('1'), 42, 64).styles.cells, /--t:first;/);
    CSSDoodle.use('addon-throws', { value: () => { throw new Error('bad input'); } });
    let { styles, warnings } = generateCss(parseCss('--a: @r(1, 1); --b: @sin(0); --c: @addon-throws(1);'), parseGrid('1'), 42, 64);
    assert.match(styles.cells, /--a:1;\s*--b:0;\s*--c:;/);
    assert.deepEqual(warnings.map(w => w.message), ['bad input']);
});
