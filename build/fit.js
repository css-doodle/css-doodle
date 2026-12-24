import { gzipSync } from 'node:zlib';
import { shortenShaderVars } from './read-shader-vars.js';
import { predictNames } from './predict-names.js';
import { fitOrder, fitMethods } from './fit-order.js';
import { fitNames } from './fit-names.js';
import { fitLongNames } from './fit-long-names.js';
import { fitSpelling } from './fit-spelling.js';

const ROUNDS = 7;
const CALM_ROUNDS = 3;

export async function fit(code, mangledProps) {
    code = await fitOrder(predictNames(shortenShaderVars(code)), 2);
    code = await fitNames(code, 4, 2.5);
    let smallest = code;
    const keep = result => {
        code = result;
        if (gzipSync(code).length < gzipSync(smallest).length) smallest = code;
    };
    for (let round = 0; round < ROUNDS; round++) {
        if (round % CALM_ROUNDS === 0) code = await fitOrder(await fitMethods(code), 1);
        code = fitSpelling(fitLongNames(code, mangledProps));
        keep(await fitNames(code, 2, round < ROUNDS - CALM_ROUNDS ? 1.2 : 0));
    }
    return smallest;
}
