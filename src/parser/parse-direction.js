import { scan } from './tokenizer.js';
import calc from '../core/calc.js';

const keywords = ['auto', 'reverse'];
export const units = { __proto__: null, deg: 1, grad: .9, rad: 180 / Math.PI, turn: 360 };

function parse(input) {
    let unit = 1;
    let expr = '';
    let ret = {
        direction: '',
        angle: 0,
    };
    let tokens = scan(input);
    for (let [i, curr] of tokens.entries()) {
        if (!curr.isWord() || tokens[i + 1]?.value === '(') {
            expr += curr.value;
        } else if (keywords.includes(curr.value)) {
            ret.direction = curr.value;
        } else {
            unit = units[curr.value] ?? unit;
        }
    }
    if (/\d/.test(expr)) {
        ret.angle = calc(expr) * unit;
    } else if (!ret.direction) {
        ret.direction = 'auto';
    }
    return ret;
}

export default parse;
