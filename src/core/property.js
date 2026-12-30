import parseValueGroup from '../parser/parse-value-group.js';
import parseCompoundValue from '../parser/parse-compound-value.js';
import parseGrid from '../parser/parse-grid.js';
import generateShape, { shapeWarnings } from '../generator/shapes.js';

import { getPreset } from './preset-size.js';

import { addAlias } from '../lib/fn.js';
import { isEmpty } from '../lib/type.js';
import { memo } from '../lib/cache.js';
import { css } from '../lib/tagged-template.js';

function resolvePlace(value) {
    let x, y, rest = [], safe = false;
    for (let token of parseValueGroup(value)) {
        if (isEmpty(token)) continue;
        switch (token) {
            case 'safe':   safe = true; break;
            case 'unsafe': safe = false; break;
            case 'left':   x = '0%';   break;
            case 'right':  x = '100%'; break;
            case 'top':    y = '0%';   break;
            case 'bottom': y = '100%'; break;
            case 'center': rest.push('50%'); break;
            default:       rest.push(Number(token) === 0 ? '0%' : token);
        }
    }
    return [x ?? rest.shift() ?? '50%', y ?? rest.shift() ?? '50%', safe];
}

const SPACE = { symbol: ' ' };

const borderStyles = /^(solid|dotted|dashed|double|groove|ridge|inset|outset)$/;
const lengthValue = /^([.\d]|calc\(|var\()/;
const ruleWidths = { __proto__: null, thin: '1px', medium: '3px', thick: '5px' };

function completeRule(values) {
    let i = values.findIndex(v => Number(v));
    if (i >= 0) values[i] += 'px';
    if (!values.some(v => borderStyles.test(v))) values.push('solid');
    return values;
}

function formatBorder(value) {
    let values = parseValueGroup(value, SPACE).slice();
    let [head] = values;
    if (values.length === 1 && !/^\.?\d/.test(head) && !ruleWidths[head]) {
        values.push('1px');
    }
    return completeRule(values).join(' ');
}

function formatGap(value) {
    let values = parseValueGroup(value, SPACE).slice();
    let gap = [];
    while (gap.length < 2 && values.length && lengthValue.test(values[0])) {
        let head = values.shift();
        gap.push(/^[.\d]+$/.test(head) ? head + 'px' : head);
    }
    let rowRule = '', columnRule = '';
    if (values.length) {
        completeRule(values);
        let width = values.find(v => lengthValue.test(v) || ruleWidths[v]);
        if (width === undefined) {
            let [row = '1px', column = row] = gap.map(v => /%/.test(v) ? '1px' : v);
            rowRule = values.concat(row).join(' ');
            columnRule = values.concat(column).join(' ');
            width = row;
        } else {
            rowRule = columnRule = values.join(' ');
        }
        if (!gap.length) {
            gap.push(ruleWidths[width] || width);
        }
    }
    return (gap.length ? `gap:${gap.join(' ')};` : '') + (rowRule && `row-rule:${rowRule};column-rule:${columnRule};`);
}

function isBareNumber(value) {
    let { value: num, unit } = parseCompoundValue(value);
    return num !== undefined && unit === undefined;
}

const inDegrees = value => isBareNumber(value) ? value + 'deg' : value;

const Property = Object.create(null);

Property.size = (value, { isSpecialSelector, place, grid }) => {
    let [w, h = w, ratio] = parseValueGroup(value);
    if (isEmpty(w)) return '';
    let preset = getPreset(w, h);
    if (preset) {
        [w, ratio] = preset;
        h = 'auto';
    }
    let styles = `width:${w};height:${h};`;
    if (w === 'auto' || h === 'auto') {
        if (ratio) {
            if (/^\(.+\)$/.test(ratio)) ratio = ratio.slice(1, -1);
            else if (!/^calc/.test(ratio)) ratio = `calc(${ratio})`;
        } else if (isSpecialSelector) {
            ratio = grid.ratio;
        }
        if (ratio) styles += `aspect-ratio: ${ratio};`;
    }
    if (place && !isSpecialSelector) {
        styles += `--_cell-width:${w};--_cell-height:${h};`;
    }
    return styles;
};

export const placeShared = 'width:var(--_cell-width, 25%);height:var(--_cell-height, 25%);';

Property.place = (value, { extra, count }) => {
    let points = parseValueGroup(value, { noSpace: true });
    if (points.length > 1) value = points[count - 1];
    if (isEmpty(value)) return 'display:none;';
    let [left, top, safe] = resolvePlace(value);
    return `position:absolute;left:${left};right:calc(100% - ${left});top:${top};bottom:calc(100% - ${top});`
        + `place-self:${safe ? 'center' : 'unsafe center'};grid-area:unset;`
        + (extra ? `rotate:${extra}deg;` : '');
};

Property.grid = (value, options) => {
    let rules = [], result = { rules };
    let add = (selector, rule) => rules.push([selector, rule]);
    let temp = parseValueGroup(value, SPACE).map(item => {
        if (/^(row|col)$/i.test(item)) {
            add(':container', 'display:flex;');
            add('cell', 'flex: 1;');
            if (/^col/i.test(item)) add(':container', 'flex-direction:column;');
        }
        else if (/^border(:|$)/i.test(item)) add(':host', `border: 1px solid ${item.split(':')[1] || ''};`);
        else if (/^no-*clip$/i.test(item)) add(':host', 'contain:none;');
        else if (/^p3d$/i.test(item)) add(':container', 'transform-style:preserve-3d;');
        else {
            result.grid ??= parseGrid(item, options.maxGrid);
            return item;
        }
        return '§';
    });

    let groups = parseValueGroup(temp.join(' '), {
        symbol: ['/ 2', '+', '^', '*', '~', '∆', '_', 'ß', '|', '§'],
        noSpace: true,
        verbose: true
    });
    for (let { group, value } of groups) {
        let parts = parseValueGroup(value, SPACE), [head, ...rest] = parts;
        if (group === '/' && result.size === undefined) {
            result.size = Property.size(value, options);
            let [w, h = w] = parseValueGroup(value).map(v => /^([\d.]+)([a-z]+)$/i.exec(v));
            if (w && h && w[2] === h[2]) result.aspect = w[1] / h[1];
        }
        else if (value) switch (group) {
            case '/': add(':host', `background:${value};`); break;
            case '+': add(':container', `scale:${value};`); break;
            case '~': add(':container', `translate:${value};`); break;
            case '_': add(':container', formatGap(value)); break;
            case '|': add('bd', `backdrop-filter: ${value};`); break;
            case 'ß': add(':host', `border: ${formatBorder(value)};`); break;
            case '∆':
                add(':host', `perspective:${head};`);
                if (rest.length) add(':host', `perspective-origin:${rest.join(' ')};`);
                break;
            case '^': {
                let [width, height = width] = parts.map(v => `calc(${v} ${isBareNumber(v) ? '*' : '+'} 100%)`);
                add(':container', css`
                    width: ${width};
                    height: ${height};
                    left: calc((100% - ${width}) / 2);
                    top: calc((100% - ${height}) / 2);
                `);
                break;
            }
            case '*':
                if (head === 'h') add(':host', `filter:hue-rotate(${inDegrees(rest.join(' '))});`);
                else add(':container', `rotate:${parts.with(-1, inDegrees(parts.at(-1))).join(' ')};`);
        }
    }
    return result;
};

Property.gap = formatGap;

Property.seed = Property.content = value => value;

const shapeRule = memo(value => {
    if (value.trim() == 'circle') return 'clip-path:ellipse(50% 50%);';
    let { clip, preset } = generateShape(value);
    return preset ? `clip-path:${clip};` : '';
});

Property.shape = (value, { rules }) => {
    if (value.trim() == 'none') return '';
    shapeWarnings(value).forEach(m => rules.warn(m));
    return shapeRule(value);
};

export const alias = {
    'place-cell': 'place',
};

export default addAlias(Property, alias);
