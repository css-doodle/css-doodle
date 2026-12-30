import test from 'node:test';
import assert from 'node:assert/strict';

import property, { placeShared } from '../../src/core/property.js';

// --- @grid ---

const grid = input => property.grid(input, { isSpecialSelector: true, maxGrid: 64 * 64 });

const one = { count: 1, ratio: 1, x: 1, y: 1, z: 1 };
const base = { rules: [], grid: one };
const full = 'width:100%;height:100%;';
const rules = input => grid(input).rules.map(([selector, rule]) => selector + ' ' + rule.replace(/\s+/g, ' ').trim());

test('grid: dimensions, size and fill', () => {
    assert.deepEqual(grid('1/ 100px'), { ...base, size: 'width:100px;height:100px;', aspect: 1 });
    assert.deepEqual(grid('1 / 100%'), { ...base, size: 'width:100%;height:100%;' });
    assert.deepEqual(grid('1 / 100% / #fff'), { ...base, size: full, rules: [[':host', 'background:#fff;']] });
    assert.deepEqual(grid('1/100%/#fff'), { ...base, size: full, rules: [[':host', 'background:#fff;']] });
    assert.deepEqual(grid('32/100px').grid, { x: 32, y: 32, z: 1, count: 1024, ratio: 1 });
    assert.equal(grid('1 / 900px 600px').aspect, 1.5);
    assert.equal(grid('1 / 90vw 600px').aspect, undefined);
});

test('grid: aspect ratio in the size', () => {
    assert.deepEqual(grid('1 / 100% auto (3/2) / #fff'), {
        ...base, size: 'width:100%;height:auto;aspect-ratio: 3/2;', rules: [[':host', 'background:#fff;']],
    });
    assert.deepEqual(grid('1 / 100% auto .5 / #fff'), {
        ...base, size: 'width:100%;height:auto;aspect-ratio: calc(.5);', rules: [[':host', 'background:#fff;']],
    });
    assert.deepEqual(grid('1 / 100% auto var(--s) / #fff'), {
        ...base, size: 'width:100%;height:auto;aspect-ratio: calc(var(--s));', rules: [[':host', 'background:#fff;']],
    });
});

test('grid: clip and p3d flags in any position', () => {
    assert.deepEqual(rules('1 no-clip'), [':host contain:none;']);
    assert.deepEqual(rules('1 noclip p3d'), [':host contain:none;', ':container transform-style:preserve-3d;']);
    assert.deepEqual(rules('noclip p3d 1 / 100%'), [':host contain:none;', ':container transform-style:preserve-3d;']);
    assert.equal(grid('noclip p3d 1 / 100%').size, full);
});

test('grid: flex direction', () => {
    assert.deepEqual(rules('row 1 / 100%'), [':container display:flex;', 'cell flex: 1;']);
    assert.deepEqual(rules('col 1 / 100%'), [':container display:flex;', 'cell flex: 1;', ':container flex-direction:column;']);
});

test('grid: transform commands', () => {
    let enlarge = (w, h) => `:container width: calc(${w} * 100%); height: calc(${h} * 100%); left: calc((100% - calc(${w} * 100%)) / 2); top: calc((100% - calc(${h} * 100%)) / 2);`;
    let expected = size => [
        ':container scale:1;', size, ':container rotate:x 10deg;', ':container translate:10px 10px;',
        ':host perspective:100px;', ':host perspective-origin:50%;',
    ];
    assert.deepEqual(rules('1 / 100% + 1 ^.5 * x 10deg ~ 10px 10px ∆ 100px 50%'), expected(enlarge('.5', '.5')));
    assert.deepEqual(rules('1/100%+1^.5 1 *x 10deg ~10px 10px ∆100px 50%'), expected(enlarge('.5', '1')));
    // a second * command rotates the hue
    assert.deepEqual(rules('1 / 100% *10deg *h 10deg'), [':container rotate:10deg;', ':host filter:hue-rotate(10deg);']);
});

test('grid: ß border command', () => {
    for (let [input, border] of [
        ['1 ß1', '1px solid'],
        ['1 ß1px', '1px solid'],
        ['1 ßred', 'red 1px solid'],
        ['1 ß#000', '#000 1px solid'],
        ['1 ß 1px solid', '1px solid'],
        ['1 ßsolid', 'solid 1px'],
        ['1 ßdotted', 'dotted 1px'],
        ['1 ßnone', 'none 1px solid'],
        ['1 ß.5', '.5px solid'],
        ['1 ß.5px', '.5px solid'],
        ['1 ß.5px dotted', '.5px dotted'],
        ['1 ß thin', 'thin solid'],
        ['1 ß thin dotted', 'thin dotted'],
        ['1 ß 1px solid var(--border)', '1px solid var(--border)'],
        ['1 ß 1px var(--solid-width)', '1px var(--solid-width) solid'],
    ]) {
        assert.deepEqual(rules(input), [`:host border: ${border};`], input);
    }
});

test('grid: the border flag matches only a standalone token', () => {
    assert.deepEqual(rules('1 / 100% / var(--border-color)'), [':host background:var(--border-color);']);
    assert.deepEqual(rules('1 border:red'), [':host border: 1px solid red;']);
});

test('grid: _ gap command', () => {
    for (let [input, gap] of [
        ['1 _1px', '1px'],
        ['1 _.5px', '.5px'],
        ['1 _2', '2px'],
        ['1 _1em 2em', '1em 2em'],
    ]) {
        assert.deepEqual(rules(input), [`:container gap:${gap};`], input);
    }
});

test('grid: _ gap command with a rule', () => {
    for (let [input, gap, rowRule, columnRule = rowRule] of [
        // a rule with no width of its own fills the gap
        ['1 _4px red', '4px', 'red solid 4px'],
        ['1 _4px dashed red', '4px', 'dashed red 4px'],
        ['1 _4px 8px red', '4px 8px', 'red solid 4px', 'red solid 8px'],
        ['1 _var(--g) red', 'var(--g)', 'red solid var(--g)'],
        // % is not a valid line width: hairline fallback
        ['1 _2% red', '2%', 'red solid 1px'],
        // an explicit width wins
        ['1 _4px solid red 2px', '4px', 'solid red 2px'],
        ['1 _4px solid red 2', '4px', 'solid red 2px'],
        ['1 _4px red var(--w)', '4px', 'red var(--w) solid'],
        // the gap takes two lengths at most, a third is the rule width
        ['1 _4px 8px 2px red', '4px 8px', '2px red solid'],
        // a missing gap takes the rule width
        ['1 _red', '1px', 'red solid 1px'],
        ['1 _thick red', '5px', 'thick red solid'],
    ]) {
        assert.deepEqual(rules(input), [`:container gap:${gap};row-rule:${rowRule};column-rule:${columnRule};`], input);
    }
});

test('grid: | backdrop filter command', () => {
    assert.deepEqual(rules('1 | @svg-filter()'), ['bd backdrop-filter: @svg-filter();']);
    assert.deepEqual(rules('1 | blur(2px)'), ['bd backdrop-filter: blur(2px);']);
});

// --- @size ---

const size = input => property.size(input, { isSpecialSelector: true, grid: { ratio: 1 } });

test('size: one or two lengths', () => {
    assert.equal(size('100px'), 'width:100px;height:100px;');
    assert.equal(size('100px 50px'), 'width:100px;height:50px;');
});

test('size: paper presets ignore case, p means portrait', () => {
    assert.equal(size('a4'), 'width:297mm;height:auto;aspect-ratio: calc(297/210);');
    assert.equal(size('A4'), 'width:297mm;height:auto;aspect-ratio: calc(297/210);');
    assert.equal(size('a4 p'), 'width:210mm;height:auto;aspect-ratio: calc(210/297);');
});

test('size: prototype names are not presets', () => {
    assert.equal(size('constructor'), 'width:constructor;height:constructor;');
    assert.equal(size('hasOwnProperty'), 'width:hasOwnProperty;height:hasOwnProperty;');
});

test('size: a placed cell hands its size to the rule every placed cell shares', () => {
    assert.equal(property.size('40px 20px', { place: true }), 'width:40px;height:20px;--_cell-width:40px;--_cell-height:20px;');
    assert.equal(size('40px'), 'width:40px;height:40px;');
});

test('size: auto takes the grid aspect ratio on special selectors', () => {
    assert.equal(size('auto'), 'width:auto;height:auto;aspect-ratio: 1;');
});

// --- @place ---

// the per-cell part; the size every placed element shares is placeShared
const placed = (left, top, self = 'unsafe center', rest = '') =>
    `position:absolute;left:${left};right:calc(100% - ${left});top:${top};bottom:calc(100% - ${top});place-self:${self};grid-area:unset;${rest}`;

test('place: centers without using translate', () => {
    assert.equal(property.place('center', {}), placed('50%', '50%'));
    assert.equal(placeShared, 'width:var(--_cell-width, 25%);height:var(--_cell-height, 25%);');
});

test('place: safe drops the unsafe overflow keyword', () => {
    assert.equal(property.place('safe center', {}), placed('50%', '50%', 'center'));
    assert.equal(property.place('safe 50% 30%', {}), placed('50%', '30%', 'center'));
    assert.equal(property.place('safe left', {}), placed('0%', '50%', 'center'));
});

test('place: edge keywords fix their own axis and the rest fill the other', () => {
    assert.equal(property.place('right bottom', {}), placed('100%', '100%'));
    assert.equal(property.place('top 30%', {}), placed('30%', '0%'));
    assert.equal(property.place('center 20%', {}), placed('50%', '20%'));
    assert.equal(property.place('unsafe 30% 40%', {}), placed('30%', '40%'));
});

test('place: no point hides the cell', () => {
    assert.equal(property.place('', {}), 'display:none;');
});

test('place: a list of points puts each cell on its own, hiding cells past the end', () => {
    assert.equal(property.place('10% 20%, 50% 60%', { count: 2 }), placed('50%', '60%'));
    assert.equal(property.place('10% 20%, 50% 60%', { count: 3 }), 'display:none;');
});

test('place: a point with an angle rotates the cell', () => {
    assert.equal(property.place('10% 20%', { extra: 45 }), placed('10%', '20%', 'unsafe center', 'rotate:45deg;'));
});

test('place: a unitless zero gets a unit so calc() stays valid', () => {
    assert.equal(property.place('0 0', {}), placed('0%', '0%'));
    assert.equal(property.place('.0 -0', {}), placed('0%', '0%'));
    assert.equal(property.place('0 30%', {}), placed('0%', '30%'));
});
