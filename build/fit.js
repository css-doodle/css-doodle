import { gzipSync } from 'node:zlib';
import { shortenVars } from './read-vars.js';
import { shortenShaderVars } from './read-shader-vars.js';
import { fitOrder, fitMethods } from './fit-order.js';
import { predictNames, fitNames, fitGlobalNames } from './fit-names.js';
import { fitSpelling } from './fit-spelling.js';
import { checkLiterals } from './check-literals.js';

const HEAT = 2.2;
const STEPS = 40;

export async function fit(code, mangledProps) {
    const original = shortenShaderVars(code);
    code = await fitOrder(await predictNames(shortenVars(original)), 2);
    let smallest = code;
    for (let step = 1; step <= STEPS; step++) {
        const options = { heat: HEAT * (STEPS - step) / (STEPS - 1), seed: step };
        code = await fitGlobalNames(await fitNames(code, options), mangledProps, options);
        if (step % 2 === 0) code = await fitSpelling(code, mangledProps, options);
        if (step % 4 === 0) code = await fitOrder(await fitMethods(code), 1);
        if (gzipSync(code).length < gzipSync(smallest).length) smallest = code;
    }
    checkLiterals(original, smallest);
    return smallest;
}
