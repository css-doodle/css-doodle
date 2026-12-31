import test from 'node:test';
import assert from 'node:assert/strict';

import { compile } from '../../src/generator/glsl-math-transformer.js';

const transform = (code, { expect = null, type = false, types, ...opts } = {}) => {
    const e = compile(code, { types: { __proto__: null, uv: 'vec2', pos: 'vec2', ...types }, ...opts });
    return type ? e.type : e.code(expect);
};

test('arithmetic: integers become floats, every operation is parenthesized', () => {
    assert.equal(transform('x * y'), '(x * y)');
    assert.equal(transform('x + 1'), '(x + 1.0)');
    assert.equal(transform('(x - y) / 2'), '((x - y) / 2.0)');
    assert.equal(transform('x + y * z'), '(x + (y * z))');
    assert.equal(transform('(x + y) * z'), '((x + y) * z)');
});

test('numeric coefficients imply multiplication', () => {
    assert.equal(transform('2t'), '(2.0 * t)');
    assert.equal(transform('2sin(t)'), '(2.0 * sin(t))');
    assert.equal(transform('2(t + 1)'), '(2.0 * (t + 1.0))');
    assert.equal(transform('2π'), '(2.0 * PI)');
    assert.equal(transform('πt'), '(PI * t)');
    assert.equal(transform('2πt'), '((2.0 * PI) * t)');
    assert.equal(transform('tπ'), '(t * PI)');
    assert.equal(transform('sin(t)π'), '(sin(t) * PI)');
    assert.equal(transform('sin(2πt)'), 'sin(((2.0 * PI) * t))');
    // π before a group is a product, never a call
    assert.equal(transform('π(t + 1)'), '(PI * (t + 1.0))');
    assert.equal(
        transform('.5 + .5 * sin(dr - 2t)', { expect: 'float' }),
        '(.5 + (.5 * sin((dr - (2.0 * t)))))'
    );
    assert.equal(transform('2t * 3'), '((2.0 * t) * 3.0)');
    assert.equal(transform('x - 2t.y'), '(x - (2.0 * t.y))');
});

test('only a number or π touching a value starts a product; other values side by side are reported', () => {
    const report = code => {
        const messages = [];
        return [transform(code, { warn: m => messages.push(m) }), messages.length];
    };
    assert.deepEqual(report('t r'), ['t', 1]);
    assert.deepEqual(report('r 9'), ['r', 1]);
    assert.deepEqual(report('(r + 1)(t + 1)'), ['(r + 1.0)', 1]);
    assert.deepEqual(report('sin(t) cos(t)'), ['sin(t)', 1]);
    assert.deepEqual(report('x + b c'), ['(x + b)', 1]);
    assert.deepEqual(report('2sin(t) + 2πt'), ['((2.0 * sin(t)) + ((2.0 * PI) * t))', 0]);
    assert.deepEqual(report('2 sin(t)'), ['2.0', 1]);
    assert.deepEqual(report('2 t'), ['2.0', 1]);
    assert.deepEqual(report('2 (t + 1)'), ['2.0', 1]);
    assert.deepEqual(report('2π t'), ['(2.0 * PI)', 1]);
    assert.deepEqual(report('r -2'), ['r', 1]);
    // a space separates call arguments, but not inside a group
    assert.deepEqual(report('hsl(h .75 .65)'), ['hsl(h, .75, .65)', 0]);
    assert.deepEqual(report('max(a b) + 1'), ['(max(a, b) + 1.0)', 0]);
    assert.deepEqual(report('hsl((a b), 1, 2)')[1], 1);
    assert.deepEqual(report('vec3(k (0) 1)'), ['vec3(k, 0.0, 1.0)', 0]);
    assert.deepEqual(report('sin (t)'), ['sin', 1]);
});

test('round() takes .5 up on every GPU, as $() and CSS do', () => {
    assert.equal(transform('round(x)'), 'floor((x + .5))');
    assert.equal(transform('round(uv * 4)'), 'floor(((uv * 4.0) + .5))');
    assert.equal(transform('round(x) * 2', { types: { x: 'int' } }), '(floor((float(x) + .5)) * 2.0)');
});

test('** is power, right-associative, on floats and vectors', () => {
    // pow() is undefined below 0, where a base a hair under it lands, as 1 - y / Y can on the GPU
    assert.equal(transform('x ** y'), 'pow(max(x, 0.0), y)');
    assert.equal(transform('1 + x ** .5'), '(1.0 + pow(max(x, 0.0), .5))');
    // a whole exponent keeps the sign, as in $()
    assert.equal(transform('x ** 6'), 'pow(abs(x), 6.0)');
    assert.equal(transform('1 / sin(a) ** 7'), '(1.0 / (sign(sin(a)) * pow(abs(sin(a)), 7.0)))');
    assert.equal(transform('x ** -2'), 'pow(abs(x), -2.0)');
    assert.equal(transform('uv ** 5'), '(sign(uv) * pow(abs(uv), vec2(5.0)))');
    assert.equal(transform('2 ** 5'), 'pow(2.0, 5.0)');
    assert.match(transform(`(${'sin(x) + '.repeat(12)}x) ** 2`), /^pow\(abs\(/);
    assert.equal(transform('2 ** 3 ** 2'), 'pow(2.0, (3.0 * 3.0))');
    assert.equal(transform('uv ** y'), 'pow(max(uv, 0.0), vec2(y))');
    // so is pow(), the same power
    assert.equal(transform('pow(x, 1.6)'), 'pow(max(x, 0.0), 1.6)');
    assert.equal(transform('pow(x, 2)'), '(x * x)');
    assert.equal(transform('pow(uv, vec2(1.6))'), 'pow(max(uv, 0.0), vec2(1.6))');
    assert.equal(transform('2pow(x, 3)'), '(2.0 * (x * x * x))');
    // a whole exponent from 2 to 4 multiplies, right below 0 too
    assert.equal(transform('x ** 2'), '(x * x)');
    assert.equal(transform('du ** 2 + dv ** 2'), '((du * du) + (dv * dv))');
    assert.equal(transform('x ** 4 * 3'), '((x * x * x * x) * 3.0)');
    assert.equal(transform('uv ** 2'), '(uv * uv)');
    // the power binds before an implicit product and a sign, as in §8
    assert.equal(transform('-2 ** 2'), '-(2.0 * 2.0)');
    assert.equal(transform('-x ** 2'), '-(x * x)');
    assert.equal(transform('-(x) ** 2'), '-(x * x)');
    assert.equal(transform('(-2) ** 2'), '(-2.0 * -2.0)');
    assert.equal(transform('2x ** 2'), '(2.0 * (x * x))');
    assert.equal(transform('-2x ** 2'), '(-2.0 * (x * x))');
    assert.equal(transform('2 ** 2t'), '((2.0 * 2.0) * t)');
    assert.equal(transform('2 ** -x'), 'pow(2.0, -x)');
    assert.equal(transform('1 / 2π'), '(1.0 / (2.0 * PI))');
    assert.equal(transform('x ** 2', { type: true }), 'float');
    // ^ is power, as in $()
    assert.equal(transform('x ^ 2'), '(x * x)');
    assert.equal(transform('-2x^2'), '(-2.0 * (x * x))');
    assert.equal(transform('2 ^ 3 ^ .5'), 'pow(2.0, pow(3.0, .5))');
    assert.equal(transform('(-2) ^ .5'), 'pow(max(-2.0, 0.0), .5)');
});

test('what the grammar cannot place is reported once', () => {
    const report = code => {
        const messages = [];
        return [transform(code, { warn: m => messages.push(m) }), messages];
    };
    assert.deepEqual(report('x > 1 ? 1 : 0'), ['(x > 1.0)', ['unexpected ?']]);
    assert.deepEqual(report('2 t'), ['2.0', ['unexpected t']]);
    assert.deepEqual(report('50%'), ['50.0', ['trailing %']]);
    assert.deepEqual(report('x and'), ['x', ['trailing &&']]);
    assert.deepEqual(report('x * * 2'), ['(x * 2.0)', ['unexpected *']]);
    assert.deepEqual(report('a : b'), ['a', ['unexpected :']]);
    assert.deepEqual(report('x ! y'), ['x', ['unexpected !']]);
    assert.deepEqual(report('x) * 2'), ['x', ['unexpected )']]);
    assert.deepEqual(report('hsl(x, , .5)'), ['hsl(x, 0.0, .5)', ['unexpected ,']]);
    assert.deepEqual(report('mix(x, , sin(y))'), ['mix(x, 0.0, sin(y))', ['unexpected ,']]);
    assert.deepEqual(report('abs(@)')[1], ['unexpected @']);
    assert.deepEqual(report('match(x 3: 1, else: 2)')[1], ['unexpected :']);
    assert.deepEqual(report('pick(x 3: 1, 2)')[1], ['unexpected :']);
    assert.deepEqual(report('match(x: 1 3, else: 2)')[1], ['unexpected :']);
    assert.deepEqual(report('max(x @ y, 1')[1], ['unexpected @']);
    // nothing to report
    assert.deepEqual(report('max(x, 1) * (y + 2)'), ['(max(x, 1.0) * (y + 2.0))', []]);
});

test('xor is not an operator; != between two conditions is', () => {
    const messages = [];
    assert.equal(transform('x < .5 xor y < .5', { warn: m => messages.push(m) }), '(x < .5)');
    assert.deepEqual(messages, ['unexpected xor']);
    assert.equal(transform('x < .5 != y < .5'), '(float((x < .5)) != float((y < .5)))');
});

test('a unary minus covers the whole implicit product', () => {
    assert.equal(transform('-2t'), '(-2.0 * t)');
    assert.equal(transform('-πt'), '-(PI * t)');
    assert.equal(transform('- 2t'), '-(2.0 * t)');
    assert.equal(transform('-(2)t'), '-(2.0 * t)');
    assert.equal(transform('cos(- 2πt)'), 'cos(-((2.0 * PI) * t))');
});

test('% takes the sign of the left operand, as in $(); mod() is floored', () => {
    assert.equal(transform('x % 10'), '(x - 10.0 * trunc(x / 10.0))');
    assert.equal(transform('(x + 1) % y'), '((x + 1.0) - y * trunc((x + 1.0) / y))');
    assert.equal(transform('mod(x, 10)'), 'mod(x, 10.0)');
});

test('bitwise operands are cast to int, results back to float when mixed', () => {
    assert.equal(transform('x << 1'), '(int(x) << 1)');
    assert.equal(transform('x >> y'), '(int(x) >> int(y))');
    assert.equal(transform('x & 255'), '(int(x) & 255)');
    assert.equal(transform('x | y'), '(int(x) | int(y))');
    assert.equal(transform('(x & 1) * 0.5'), '(float((int(x) & 1)) * 0.5)');
    assert.equal(transform('x | y & z'), '(int(x) | (int(y) & int(z)))');
    // tighter than a comparison, as in $()
    assert.equal(transform('x & y == z'), '(float((int(x) & int(y))) == z)');
    // function calls as operands too
    assert.equal(transform('mod(x, 4) & mod(y, 4)'), '(int(mod(x, 4.0)) & int(mod(y, 4.0)))');
    assert.equal(transform('floor(x) & 1'), '(int(floor(x)) & 1)');
    assert.equal(transform('float(x) >> 1'), '(int(x) >> 1)');
});

test('function calls', () => {
    assert.equal(transform('sin(x)'), 'sin(x)');
    assert.equal(transform('int(x)'), 'int(x)');
    assert.equal(transform('int(x * 2)'), 'int((x * 2.0))');
    assert.equal(transform('vec3(x, y, z)'), 'vec3(x, y, z)');
    assert.equal(transform('vec2(x * 2, y + 1)'), 'vec2((x * 2.0), (y + 1.0))');
});

test('length() of two numbers is the length of the point', () => {
    assert.equal(transform('length(dx, dy)'), 'length(vec2(dx, dy))');
    assert.equal(transform('length(x)'), 'length(x)');
    assert.equal(transform('length(uv)'), 'length(uv)');
});

test('comparisons, a single = reads as ==', () => {
    assert.equal(transform('x > y'), '(x > y)');
    assert.equal(transform('x == y'), '(x == y)');
    assert.equal(transform('(x > y) & 1'), '(int((x > y)) & 1)');
    assert.equal(transform('x = y'), '(x == y)');
    assert.equal(transform('x % 2 = 0'), '((x - 2.0 * trunc(x / 2.0)) == 0.0)');
    assert.equal(transform('mod(x, y) = 0'), '(mod(x, y) == 0.0)');
});

test('unicode comparison operators', () => {
    assert.equal(transform('x ≤ 5'), '(x <= 5.0)');
    assert.equal(transform('x ≥ 5'), '(x >= 5.0)');
    assert.equal(transform('x ≠ 0'), '(x != 0.0)');
    assert.equal(transform('x ≥ 1 && x ≤ 10'), '((x >= 1.0) && (x <= 10.0))');
});

test('word operators and, or, not', () => {
    assert.equal(transform('x and y'), '(bool(x) && bool(y))');
    assert.equal(transform('x or y'), '(bool(x) || bool(y))');
    assert.equal(transform('x > 1 and y > 1'), '((x > 1.0) && (y > 1.0))');
    assert.equal(transform('x > 1 or y < 0'), '((x > 1.0) || (y < 0.0))');
    assert.equal(transform('x > 0 and x < 10'), '((x > 0.0) && (x < 10.0))');
    assert.equal(transform('not x'), '!bool(x)');
    assert.equal(transform('not not x'), '!!bool(x)');
    assert.equal(transform('not x and y'), '(!bool(x) && bool(y))');
    assert.equal(transform('not (x and y)'), '!(bool(x) && bool(y))');
    assert.equal(transform('not x or not y'), '(!bool(x) || !bool(y))');
});

test('word operator precedence: and binds tighter than or', () => {
    assert.equal(transform('a and b and c'), '(bool(a) && (bool(b) && bool(c)))');
    assert.equal(transform('x and y or z'), '((bool(x) && bool(y)) || bool(z))');
    assert.equal(transform('x or y and z'), '(bool(x) || (bool(y) && bool(z)))');
    assert.equal(
        transform('x > 1 and y > 1 or z = 0'),
        '(((x > 1.0) && (y > 1.0)) || (z == 0.0))'
    );
    assert.equal(
        transform('mod(x, 2) = 0 and mod(y, 2) = 0'),
        '((mod(x, 2.0) == 0.0) && (mod(y, 2.0) == 0.0))'
    );
    assert.equal(transform('x and y', { expect: 'bool' }), '(bool(x) && bool(y))');
});

test('word operators are not merged with a following number', () => {
    assert.equal(transform('x and 1'), '(bool(x) && bool(1.0))');
    assert.equal(transform('x or 0'), '(bool(x) || bool(0.0))');
    assert.equal(transform('not 1'), '!bool(1.0)');
});

test('not applies to a whole comparison, as in media queries', () => {
    assert.equal(transform('not x = 1'), '!(x == 1.0)');
    assert.equal(transform('not x > 1'), '!(x > 1.0)');
    assert.equal(transform('not x > 1 and y > 1'), '(!(x > 1.0) && (y > 1.0))');
});

test('word operators are case-insensitive like the rest of the DSL', () => {
    assert.equal(transform('x > 1 AND y > 1'), '((x > 1.0) && (y > 1.0))');
    assert.equal(transform('x Or y'), '(bool(x) || bool(y))');
    assert.equal(transform('NOT x'), '!bool(x)');
});

test('dangling word operators degrade to the left side, not invalid GLSL', () => {
    assert.equal(transform('x and', { expect: 'bool' }), 'bool(x)');
    assert.equal(transform('x > 1 or', { expect: 'bool' }), '(x > 1.0)');
    assert.equal(transform('not', { expect: 'bool' }), 'bool(0.0)');
});

test('unary operators', () => {
    assert.equal(transform('-x'), '-x');
    assert.equal(transform('-(x + y)'), '-(x + y)');
    assert.equal(transform('!x'), '!bool(x)');
    assert.equal(transform('~x'), '~int(x)');
    assert.equal(transform('-~x'), '-~int(x)');
    // the operand is taken in the operator's own type and the result cast like any value
    assert.equal(transform('-x & 1'), '(int(-x) & 1)');
    assert.equal(transform('-(x > 1)'), '-float((x > 1.0))');
});

test('chained comparisons desugar to &&', () => {
    assert.equal(transform('1 < x < 5'), '((1.0 < x) && (x < 5.0))');
    assert.equal(transform('1 <= x < 5'), '((1.0 <= x) && (x < 5.0))');
    assert.equal(transform('a < b < c < d'), '(((a < b) && (b < c)) && (c < d))');
    assert.equal(transform('x > y > 0', { expect: 'bool' }), '((x > y) && (y > 0.0))');
    assert.equal(transform('1 < x < 5', { expect: 'float' }), 'float(((1.0 < x) && (x < 5.0)))');
    assert.equal(transform('(x > y) < 2'), '(float((x > y)) < 2.0)');
});

test('a value is cast only when its type differs from the expected one', () => {
    assert.equal(transform('x > 1', { expect: 'bool' }), '(x > 1.0)');
    assert.equal(transform('x > 1', { expect: 'float' }), 'float((x > 1.0))');
    assert.equal(transform('x > 1', { expect: 'int' }), 'int((x > 1.0))');
    assert.equal(transform('x and y', { expect: 'float' }), 'float((bool(x) && bool(y)))');
    assert.equal(transform('~x', { expect: 'float' }), 'float(~int(x))');
    assert.equal(transform('~x + 1'), '(float(~int(x)) + 1.0)');
    assert.equal(transform('!x', { expect: 'float' }), 'float(!bool(x))');
});

test('expect: bool coerces the root', () => {
    assert.equal(transform('x', { expect: 'bool' }), 'bool(x)');
    assert.equal(transform('(x)', { expect: 'bool' }), 'bool(x)');
    assert.equal(transform('sin(x)', { expect: 'bool' }), 'bool(sin(x))');
    assert.equal(transform('atan(y, x)', { expect: 'bool' }), 'bool(atan(y, x))');
    assert.equal(transform('-x', { expect: 'bool' }), 'bool(-x)');
    assert.equal(transform('~x', { expect: 'bool' }), 'bool(~int(x))');
    assert.equal(transform('!x', { expect: 'bool' }), '!bool(x)');
});

test('empty input and lone numbers', () => {
    assert.equal(transform(''), '');
    assert.equal(transform('1'), '1.0');
    assert.equal(transform('1', { expect: 'int' }), '1');
    assert.equal(transform('1', { expect: 'bool' }), 'bool(1.0)');
    // an exponent is a float literal already
    assert.equal(transform('1e3'), '1e3');
    assert.equal(transform('2E-2 * x'), '(2E-2 * x)');
});

test('deeply nested real-world expressions', () => {
    assert.equal(
        transform('((x*10) | (y*10)) % 3 == 0'),
        '((float((int((x * 10.0)) | int((y * 10.0)))) - 3.0 * trunc(float((int((x * 10.0)) | int((y * 10.0)))) / 3.0)) == 0.0)'
    );
    assert.equal(
        transform('((x + 1) * 2) >> (y % 3)'),
        '(int(((x + 1.0) * 2.0)) >> int((y - 3.0 * trunc(y / 3.0))))'
    );
    assert.equal(transform('(x > 0.5) * y'), '(float((x > 0.5)) * y)');
    assert.equal(
        transform('((x * y * 7.) >> 4) & 2 == 2', { expect: 'bool' }),
        '(float(((int(((x * y) * 7.)) >> 4) & 2)) == 2.0)'
    );
    assert.equal(
        transform('y > (4 * ((2 * (x & 1)) % 4))', { expect: 'bool' }),
        '(y > (4.0 * ((2.0 * float((int(x) & 1))) - 4.0 * trunc((2.0 * float((int(x) & 1))) / 4.0))))'
    );
});

// --- swizzles and types ---

test('a swizzle after a call or a parenthesized value is kept', () => {
    assert.equal(transform('vec2(1, 2).yx', { expect: 'float' }), 'vec2(1.0, 2.0).yx');
    assert.equal(transform('(z).x * 2', { expect: 'float' }), '(z.x * 2.0)');
    assert.equal(transform('abs(z).y', { expect: 'bool' }), 'bool(abs(z).y)');
    assert.equal(transform('(-p).x * 2'), '(-p.x * 2.0)');
});

test('expression types follow vectors, calls, operators and swizzles', () => {
    assert.equal(transform('1 - uv', { type: true }), 'vec2');
    assert.equal(transform('1 - pos', { type: true }), 'vec2');
    assert.equal(transform('2*vec3(1)', { type: true }), 'vec3');
    assert.equal(transform('max(length(hsl(0, 1, 1)), 1)', { type: true }), 'float');
    assert.equal(transform('v.xy', { type: true, types: { v: 'vec3' } }), 'vec2');
    // the last swizzle of a chain decides
    assert.equal(transform('v.xy.x', { type: true, types: { v: 'vec3' } }), 'float');
    assert.equal(transform('vec2(1).yx.x', { type: true }), 'float');
    assert.equal(transform('normalize(vec3(1))', { type: true }), 'vec3');
    assert.equal(transform('true', { type: true }), 'bool');
    assert.equal(transform('any(lessThan(uv, vec2(.5)))', { type: true }), 'bool');
    assert.equal(transform('isnan(uv)', { type: true }), 'bvec2');
    assert.equal(transform('isinf(vec3(1))', { type: true }), 'bvec3');
    assert.equal(transform('bvec2(true)', { type: true }), 'bvec2');
    assert.equal(transform('not flags', { types: { flags: 'bvec2' } }), 'not(flags)');
    assert.equal(transform('int(x)', { expect: 'float' }), 'float(int(x))');
    assert.equal(transform('p*2', { types: { p: 'vec2' } }), '(p * 2.0)');
    assert.equal(transform('m*2', { types: { m: 'mat2' } }), '(m * 2.0)');
    assert.equal(transform('m*p', { types: { m: 'mat2', p: 'vec2' } }), '(m * p)');
    assert.equal(transform('mat3(1, 0, 0, 0, 1, 0, 0, 0, 1)', { type: true }), 'mat3');
    assert.equal(transform('mat3(vec3(1), vec3(2), vec3(3))', { type: true }), 'mat3');
    assert.equal(transform('mat4(1)', { type: true }), 'mat4');
    assert.equal(transform('m*v', { types: { m: 'mat3', v: 'vec3' }, type: true }), 'vec3');
    assert.equal(transform('m*m', { types: { m: 'mat4' }, type: true }), 'mat4');
    // a name that is not a variable has no type from the prototype
    assert.equal(transform('constructor', { type: true }), 'float');
});

test('bools and ints become floats where a number is wanted, vectors pass as they are', () => {
    assert.equal(transform('hsl(mod(i, 2) == 0, 1, .5)'), 'hsl(float((mod(i, 2.0) == 0.0)), 1.0, .5)');
    assert.equal(transform('max(x & 1, 2)'), 'max(float((int(x) & 1)), 2.0)');
    assert.equal(transform('sin(x > 1)'), 'sin(float((x > 1.0)))');
    assert.equal(transform('vec2(x > 1, 2)'), 'vec2(float((x > 1.0)), 2.0)');
    assert.equal(transform('float(x > 1)'), 'float((x > 1.0))');
    assert.equal(transform('uv * (x > 1)'), '(uv * float((x > 1.0)))');
    assert.equal(transform('length(uv - .5)'), 'length((uv - .5))');
    assert.equal(transform('any(lessThan(uv, vec2(.5)))', { expect: 'bool' }), 'any(lessThan(uv, vec2(.5)))');
    assert.equal(transform('bvec2(true)'), 'bvec2(true)');
    // `not` of a bvec is a bvec
    assert.equal(transform('not flags', { type: true, types: { flags: 'bvec2' } }), 'bvec2');
    assert.equal(transform('not lessThan(uv, vec2(.5))', { expect: 'bvec2' }), 'not(lessThan(uv, vec2(.5)))');
});

test('pick(k: …) takes item k from 1, wrapping, in the widest type of the items', () => {
    assert.equal(transform('pick(k: 1, 2, 3)', { expect: 'float' }),
        'float[](1.0, 2.0, 3.0)[g_pick(k, 3)]');
    assert.equal(transform('pick(k: #f00, c)', { types: { c: 'vec3' }, type: true }), 'vec3');
    assert.equal(transform('pick(k + 1: #f00, c)', { types: { c: 'vec3' } }),
        'vec3[](vec3(1.0, 0.0, 0.0), c)[g_pick((k + 1.0), 2)]');
    // one item is that item, none is 0
    assert.equal(transform('pick(k: 5)', { expect: 'float' }), '5.0');
    assert.equal(transform('pick(k:)', { expect: 'float' }), '0.0');
});

test('a pick(k: …) key that is a vector warns and picks the first item', () => {
    let messages = [];
    assert.equal(transform('pick(uv: 1, 2)', { expect: 'float', warn: m => messages.push(m) }), 'float[](1.0, 2.0)[g_pick(0.0, 2)]');
    assert.deepEqual(messages, ['invalid pick']);
});

test('a pick(k: …) item of values side by side is a vector', () => {
    assert.equal(transform('pick(k: 1 2 3, 4 5 6)'),
        'vec3[](vec3(1.0, 2.0, 3.0), vec3(4.0, 5.0, 6.0))[g_pick(k, 2)]');
    assert.equal(transform('pick(k: 1 2, c)', { types: { c: 'vec2' }, type: true }), 'vec2');
});

test('match() is a ternary chain: first test that holds, trailing default, else 0', () => {
    assert.equal(transform('match(dr < 2, 1, 0)', { expect: 'float' }), '((dr < 2.0) ? 1.0 : 0.0)');
    assert.equal(transform('match(x > 4, .8, dr < 3, .5, .3)', { expect: 'float' }),
        '((x > 4.0) ? .8 : ((dr < 3.0) ? .5 : .3))');
    // an even count has no default and falls back to 0
    assert.equal(transform('match(x > 1, 5)', { expect: 'float' }), '((x > 1.0) ? 5.0 : 0.0)');
    assert.equal(transform('match(7)', { expect: 'float' }), '7.0');
    assert.equal(transform('match()', { expect: 'float' }), '0.0');
    // a vector arm makes every arm that vector, whatever the caller expects
    assert.equal(transform('match(x > 2, vec3(1), 0) * 2', { expect: 'vec3' }),
        '(((x > 2.0) ? vec3(1.0) : vec3(0.0)) * 2.0)');
    // the values take the type the caller expects, the tests are always bool
    assert.equal(transform('match(x, 1, 0)', { expect: 'bool' }), '(bool(x) ? bool(1.0) : bool(0.0))');
    assert.equal(transform('match(x > 1, 2, 3) + 1', { expect: 'float' }), '(((x > 1.0) ? 2.0 : 3.0) + 1.0)');
    // vector branches pass through, and a swizzle applies to the result
    assert.equal(transform('match(a, vec2(1), vec2(0)).x', { expect: 'float' }), '(bool(a) ? vec2(1.0) : vec2(0.0)).x');
    // a colon after a test is the same as a comma
    assert.equal(transform('match(x > 4: .8, dr < 3: .5, .3)', { expect: 'float' }),
        '((x > 4.0) ? .8 : ((dr < 3.0) ? .5 : .3))');
});

test('match(…, else: v) names the default; else: before another test warns', () => {
    assert.equal(transform('match(x > 4: .8, dr < 3: .5, else: .3)', { expect: 'float' }),
        '((x > 4.0) ? .8 : ((dr < 3.0) ? .5 : .3))');
    assert.equal(transform('match(else: .3)', { expect: 'float' }), '.3');
    const messages = [];
    assert.equal(transform('match(else: .3, x > 4: .8)', { expect: 'float', warn: m => messages.push(m) }),
        '(bool(0.0) ? .3 : ((x > 4.0) ? .8 : 0.0))');
    assert.deepEqual(messages, ['misplaced else']);
});

test('gradient() mixes its stops, each segment linear and at least a pixel wide', () => {
    assert.equal(transform('gradient(x, 0, 1)', { expect: 'float' }),
        'mix(0.0, 1.0, g_seg(x, 0.0, 1.0))');
    assert.equal(transform('gradient(x, #fff)'), 'vec3(1.0, 1.0, 1.0)');
    assert.equal(transform('gradient(x)', { expect: 'float' }), '0.0');
    // the widest stop value is the type, and every stop takes it
    assert.equal(transform('gradient(x, 0, 1)', { type: true }), 'float');
    assert.equal(transform('gradient(x, #000 .5, #fff)', { type: true }), 'vec3');
    assert.equal(transform('gradient(x, vec4(1), 0)', { type: true }), 'vec4');
    assert.match(transform('gradient(x, vec4(1), 0)'), /^g_rgb\(mix\(g_lab\(vec4\(1\.0\)\), g_lab\(vec4\(0\.0\)\), /);
    assert.match(transform('gradient(x, 1 - x, 0)', { expect: 'float' }), /^mix\(\(1\.0 - x\), 0\.0, /);
    assert.match(transform('gradient(x, 2t .5, 0)', { expect: 'float' }), /^mix\(\(2\.0 \* t\), 0\.0, g_seg\(x, 0\.5, /);
});

test('gradient() places its stops as CSS does', () => {
    const segments = code => [...transform(code, { expect: 'float' }).matchAll(/g_seg\(x, ([^,\s]+), ([^,\s)]+)\)/g)]
        .map(m => m[1] + ' ' + m[2]);
    // the first defaults to 0, the last to 1, missing ones spread evenly
    assert.deepEqual(segments('gradient(x, 0, 1, 0)'), ['0.0 0.5', '0.5 1.0']);
    assert.deepEqual(segments('gradient(x, 0 .2, 1, 0 .9, 1)'), ['0.2 0.55', '0.55 0.9', '0.9 1.0']);
    assert.deepEqual(segments('gradient(x, 0, 1, 0, 1)'), ['0.0 0.3333333333333333', '0.3333333333333333 0.6666666666666667', '0.6666666666666667 1.0']);
    // a position never goes back, and a repeated one is a hard edge
    assert.deepEqual(segments('gradient(x, 1 .5, 0 .2)'), ['0.5 0.5']);
    assert.deepEqual(segments('gradient(x, #f80 .28, #068 .28, #015 .83)'), ['0.28 0.28', '0.28 0.83']);
    assert.deepEqual(segments('gradient(x, 0 -.1, 1)'), ['-0.1 1.0']);
});

test('gradient() reports positions that are not one number, and leaves them out', () => {
    const run = code => {
        const messages = [];
        return [transform(code, { expect: 'float', warn: m => messages.push(m) }), messages];
    };
    let [out, messages] = run('gradient(x, 0, 1 p, 0)');
    assert.match(out, /^mix\(mix\(0\.0, 1\.0, .*g_seg\(x, 0\.5, 1\.0\)/);
    assert.deepEqual(messages, ['invalid gradient']);
    [out, messages] = run('gradient(x, 0 .2 .5, 1)');
    assert.match(out, /g_seg\(x, 0\.2, 1\.0\)/);
    assert.deepEqual(messages, ['extra position']);
    // ramp() is its older name
    assert.equal(transform('ramp(x, 0, 1)', { expect: 'float' }), 'mix(0.0, 1.0, g_seg(x, 0.0, 1.0))');
    // elsewhere a space still separates arguments
    assert.equal(transform('hsl(h .75 .65)'), 'hsl(h, .75, .65)');
});

test('a bool from a vector or bvec uses any()', () => {
    assert.equal(transform('uv', { expect: 'bool' }), 'any(bvec2(uv))');
    assert.equal(transform('lessThan(uv, vec2(.5))', { expect: 'bool' }), 'any(lessThan(uv, vec2(.5)))');
    assert.equal(transform('isnan(uv) and isinf(uv)', { expect: 'bool' }), '(any(isnan(uv)) && any(isinf(uv)))');
});

test('union, intersect and subtract are min and max until a third argument rounds them', () => {
    assert.equal(transform('union(a, b)'), 'min(a, b)');
    assert.equal(transform('intersect(a, b)'), 'max(a, b)');
    assert.equal(transform('subtract(a, b)'), 'max(a, -b)');
    assert.equal(transform('subtract(a, -1)'), 'max(a, - -1.0)');
    assert.equal(transform('subtract(a, x + 1, .1)'), 'g_smin(a, (x + 1.0), .1, -1.0, 1.0).x');
    assert.equal(transform('smin(a, b, k)'), 'g_smin(a, b, k, 1.0, 1.0).x');
    assert.equal(transform('union(box(uv), box(uv))', { type: true }), 'float');
});

test('vector comparisons rewrite to lessThan and the like, == and != compare whole vectors', () => {
    assert.equal(transform('uv == vec2(0)', { expect: 'bool' }), '(uv == vec2(0.0))');
    assert.equal(transform('uv != vec2(0)', { expect: 'bool' }), '(uv != vec2(0.0))');
    assert.equal(transform('uv < vec2(1)', { expect: 'bool' }), 'all(lessThan(uv, vec2(1.0)))');
    assert.equal(transform('uv <= .5', { expect: 'bool' }), 'all(lessThanEqual(uv, vec2(.5)))');
    assert.equal(transform('.5 > uv', { expect: 'bool' }), 'all(greaterThan(vec2(.5), uv))');
    assert.equal(transform('uv >= 0', { expect: 'bool' }), 'all(greaterThanEqual(uv, vec2(0.0)))');
    assert.equal(transform('0 < uv < 1', { expect: 'bool' }), '(all(lessThan(vec2(0.0), uv)) && all(lessThan(uv, vec2(1.0))))');
});

test('float() of a vector is not stripped', () => {
    assert.equal(transform('float(uv)'), 'float(uv)');
    assert.equal(transform('float(x > 1)'), 'float((x > 1.0))');
});

test('names map to GLSL identifiers, swizzles and calls left alone', () => {
    const names = { __proto__: null, p: 'g_1', rand: 'g_2' };
    assert.equal(transform('p.x + p', { names, types: { g_1: 'vec2' } }), '(g_1.x + g_1)');
    assert.equal(transform('random(p)', { names }), 'rand(g_1)');
    assert.equal(transform('p', { names, type: true, types: { g_1: 'vec2' } }), 'vec2');
    // a #hex color is never a name
    assert.equal(transform('#abc', { names: { __proto__: null, abc: 'g_1' } }), 'vec3(0.6666666666666666, 0.7333333333333333, 0.8)');
});

test('unknown is told of the names that are neither mapped nor typed', () => {
    const seen = [];
    transform('a + b.x + c(d) + e', { names: { __proto__: null, a: 'g_1' }, types: { e: 'float' }, unknown: n => { seen.push(n); } });
    assert.deepEqual(seen, ['b', 'd']);
});

test('an underscore is part of a name', () => {
    assert.equal(transform('u_time * 2'), '(u_time * 2.0)');
    assert.equal(transform('my_var_2 + _x'), '(my_var_2 + _x)');
    assert.equal(transform('a_b.x', { types: { a_b: 'vec2' } }), 'a_b.x');
});

test('a name ending in a digit keeps its swizzle', () => {
    const names = { __proto__: null, uv2: 'g_1' };
    assert.equal(transform('uv2.x', { names, types: { g_1: 'vec2' } }), 'g_1.x');
    assert.equal(transform('p2.yx * 2', { types: { p2: 'vec2' } }), '(p2.yx * 2.0)');
});

test('a name goes on after a digit', () => {
    assert.equal(transform('d3p + x1y2'), '(d3p + x1y2)');
    assert.equal(transform('2d3p'), '(2.0 * d3p)');
});

test('#rgb and #rrggbb are vec3 literals', () => {
    assert.equal(transform('#fff'), 'vec3(1.0, 1.0, 1.0)');
    // the tokenizer splits a color at letter/digit boundaries; every split is glued back
    assert.equal(transform('#00f + 1'), '(vec3(0.0, 0.0, 1.0) + 1.0)');
    assert.equal(transform('#0f0'), 'vec3(0.0, 1.0, 0.0)');
    assert.equal(transform('#a1b2c3'), 'vec3(0.6313725490196078, 0.6980392156862745, 0.7647058823529411)');
    assert.equal(transform('#FF8000 * .5'), '(vec3(1.0, 0.5019607843137255, 0.0) * .5)');
    assert.equal(transform('match(dr < 2, #fff, #000)', { expect: 'float' }),
        '((dr < 2.0) ? vec3(1.0, 1.0, 1.0) : vec3(0.0, 0.0, 0.0))');
    // #rgba and #rrggbbaa are vec4 literals; other lengths stay as written
    assert.equal(transform('#f008'), 'vec4(1.0, 0.0, 0.0, 0.5333333333333333)');
    assert.equal(transform('#ff000080 * .5'), '(vec4(1.0, 0.0, 0.0, 0.5019607843137255) * .5)');
    assert.equal(transform('#fffef'), '#fffef');
});

test('unknown may answer with a color, which is a vec3 or vec4 literal', () => {
    const colors = { __proto__: null, red: [1, 0, 0], glass: [0, 0, 1, 0.5] };
    const unknown = n => colors[n];
    assert.equal(transform('red', { unknown }), 'vec3(1.0, 0.0, 0.0)');
    assert.equal(transform('mix(red, glass, .5)', { unknown }), 'mix(vec4(vec3(1.0, 0.0, 0.0), 1.0), vec4(0.0, 0.0, 1.0, 0.5), .5)');
    assert.equal(transform('match(x > 0, red, glass)', { unknown }), '((x > 0.0) ? vec4(vec3(1.0, 0.0, 0.0), 1.0) : vec4(0.0, 0.0, 1.0, 0.5))');
    assert.equal(transform('pick(k: red, glass)', { unknown }), 'vec4[](vec4(vec3(1.0, 0.0, 0.0), 1.0), vec4(0.0, 0.0, 1.0, 0.5))[g_pick(k, 2)]');
    assert.equal(transform('red.g + glass.a', { unknown }), '(vec3(1.0, 0.0, 0.0).g + vec4(0.0, 0.0, 1.0, 0.5).a)');
    assert.equal(transform('red', { unknown, type: true }), 'vec3');
    // a mapped name wins over a color of the same spelling
    assert.equal(transform('red', { unknown, names: { __proto__: null, red: 'g_1' } }), 'g_1');
});

test('a relative color keeps its #hex for the browser', () => {
    const seen = [];
    const unknown = n => { seen.push(n); return [1, 0, 0]; };
    assert.equal(transform('mix(oklch(from #5a8cda l c calc(h + 30)), #000, .5)', { unknown }), 'mix(vec3(1.0, 0.0, 0.0), vec3(0.0, 0.0, 0.0), .5)');
    transform('gradient(x, #fff, rgb(from  #fc8 r g b / .5) 40%)', { unknown });
    assert.deepEqual(seen, ['oklch(from #5a8cda l c calc(h + 30))', 'x', 'rgb(from  #fc8 r g b / .5)']);
});

test('shape(d, size) is the mask of the shape and size statements, shape(d) the inside of d = 0', () => {
    assert.equal(transform('shape(d, .5)'), 'g_shape(d, .5)');
    assert.equal(transform('shape(length(uv) - .3)'), 'g_shape((length(uv) - .3))');
    assert.equal(transform('mix(a, b, shape(d, .5))', { types: { a: 'vec3', b: 'vec3' } }), 'mix(a, b, g_shape(d, .5))');
    assert.equal(transform('shape(d, .5)', { type: true }), 'float');
});

test('a scalar where a componentwise call needs a vector is widened', () => {
    const types = { c: 'vec3' };
    assert.equal(transform('mix(0, c, x)', { types }), 'mix(vec3(0.0), c, x)');
    assert.equal(transform('mix(c, 0, x)', { types }), 'mix(c, vec3(0.0), x)');
    assert.equal(transform('max(.2, c)', { types }), 'max(vec3(.2), c)');
    assert.equal(transform('step(c, x)', { types }), 'step(c, vec3(x))');
    // where GLSL takes a float, it stays one
    assert.equal(transform('clamp(c, 0, 1)', { types }), 'clamp(c, 0.0, 1.0)');
    assert.equal(transform('refract(c, c, .5)', { types }), 'refract(c, c, .5)');
});

test('a minus before a negative operand is not a decrement', () => {
    assert.equal(transform('-(-x)'), '- -x');
    assert.equal(transform('- -x'), '- -x');
    assert.equal(transform('-(-x)', { expect: 'bool' }), 'bool(- -x)');
    assert.equal(transform('x - -1'), '(x - -1.0)');
});

test('a unary plus is its operand', () => {
    assert.equal(transform('+x'), 'x');
    assert.equal(transform('1 + +x'), '(1.0 + x)');
    assert.equal(transform('-(+x)'), '-x');
});

test('hex literals become decimal floats', () => {
    assert.equal(transform('0x1f + 1'), '(31.0 + 1.0)');
});

test('powers of a large operand fall back to pow() so nesting stays linear', () => {
    let code = 'x';
    for (let i = 0; i < 12; i++) code = `(${code}) ** 4`;
    assert.ok(transform(code).length < 5000);
    assert.equal(transform('x ** 2'), '(x * x)');
});
