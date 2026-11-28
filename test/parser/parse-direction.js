import test from 'node:test';
import assert from 'node:assert/strict';

import parseDirection from '../../src/parser/parse-direction.js';

test('direction keyword and angle', () => {
    assert.deepEqual(parseDirection(''), { direction: 'auto', angle: 0 });
    assert.deepEqual(parseDirection('auto 90deg'), { direction: 'auto', angle: 90 });
    assert.deepEqual(parseDirection('90deg'), { direction: '', angle: 90 });
    assert.deepEqual(parseDirection('auto'), { direction: 'auto', angle: 0 });
    assert.deepEqual(parseDirection('invalid'), { direction: 'auto', angle: 0 });
    assert.deepEqual(parseDirection('90deg reverse'), { direction: 'reverse', angle: 90 });
});

test('angle units convert to degrees', () => {
    const angle = input => parseDirection(input).angle;
    assert.equal(angle('10invalid'), 10);
    assert.equal(angle('1turn'), 360);
    assert.equal(angle('.5turn'), 180);
    assert.equal(angle('100grad'), 90);
    assert.equal(angle('.25turn'), 90);
    assert.equal(angle('-.25turn'), -90);
    assert.equal(angle('1.5708rad'), 1.5708 / (Math.PI / 180));
});

test('a unit after a space or a group applies to the whole angle', () => {
    const angle = input => parseDirection(input).angle;
    assert.equal(angle('1 turn'), 360);
    assert.equal(angle('100 grad'), 90);
    assert.equal(angle('(1/4)turn'), 90);
    assert.equal(angle('1 + 1 turn'), 720);
    assert.deepEqual(parseDirection('reverse .5 turn'), { direction: 'reverse', angle: 180 });
});

test('the angle is an expression', () => {
    const angle = input => parseDirection(input).angle;
    assert.equal(angle('135 + 270 * .7'), 324);
    assert.equal(angle('(30 + 15) * 2'), 90);
    assert.equal(angle('-30'), -30);
    assert.deepEqual(parseDirection('reverse 30 + 15'), { direction: 'reverse', angle: 45 });
    assert.equal(angle('sqrt(8100)'), 90);
    assert.deepEqual(parseDirection('reverse max(30, 60)deg'), { direction: 'reverse', angle: 60 });
});
