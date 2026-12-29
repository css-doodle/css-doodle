import calc from './calc.js';
import { memo } from '../lib/cache.js';

const PRESETS = {
    ease: [.25, .1, .25, 1],
    easein: [.42, 0, 1, 1],
    easeout: [0, 0, .58, 1],
    easeinout: [.42, 0, .58, 1],
};

function cubicBezier(p1x, p1y, p2x, p2y) {
    const cx = 3 * p1x, bx = 3 * (p2x - p1x) - cx, ax = 1 - cx - bx;
    const cy = 3 * p1y, by = 3 * (p2y - p1y) - cy, ay = 1 - cy - by;

    const bezier = (a, b, c, t) => ((a * t + b) * t + c) * t;

    function solve(x) {
        let lo = 0, hi = 1, t;
        for (let i = 0; i < 48; i++) {
            t = (lo + hi) / 2;
            bezier(ax, bx, cx, t) < x ? lo = t : hi = t;
        }
        return t;
    }

    return x => x <= 0 ? 0 : x >= 1 ? 1 : bezier(ay, by, cy, solve(x));
}

export function getEasingPoints(str) {
    let key = str.toLowerCase().replace(/[-\s]/g, '');
    if (Object.hasOwn(PRESETS, key)) {
        return PRESETS[key];
    }
    if (/^cubic-bezier\s*\(/i.test(str)) {
        let values = str.match(/-?[\d.]+/g)?.map(Number);
        if (values?.length === 4 && values.every(n => !isNaN(n))) {
            return values;
        }
    }
    return null;
}

export const getEasingFunction = memo(str => {
    if (str.toLowerCase() === 'linear') return t => t;
    let points = getEasingPoints(str);
    return points ? cubicBezier(...points) : t => calc(str, { t });
});
