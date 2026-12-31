
import { lerp, cos, sin } from './math.js';
import { shuffle } from './list.js';

function fade(t) {
    return t * t * t * (t * (t * 6 - 15) + 10);
}

export default function createPerlin(random) {
    let shuffled = shuffle([...Array(256).keys()], random);
    let p = [].concat(shuffled, shuffled);
    let gx = p.map(cos), gy = p.map(sin);
    let grad = (i, x, y) => gx[i] * x + gy[i] * y;

    let noise = (x, y) => {
        let fx = Math.floor(x), fy = Math.floor(y);
        let X = fx & 255, Y = fy & 255;
        x -= fx; y -= fy;
        let u = fade(x), v = fade(y);
        let A = p[X] + Y, B = p[X + 1] + Y;
        return lerp(v,
            lerp(u, grad(A,     x,     y),
                    grad(B,     x - 1, y)),
            lerp(u, grad(A + 1, x,     y - 1),
                    grad(B + 1, x - 1, y - 1)));
    };

    return (x, y, octave, scale) => {
        let v = 0;
        for (let i = 0, m = 1; i < octave; ++i, m *= 2) {
            v += noise(x * m, y * m) * scale / m;
        }
        return v;
    };
}
