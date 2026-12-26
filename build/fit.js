import { gzipSync } from 'node:zlib';
import { shortenVars } from './read-vars.js';
import { shortenShaderVars } from './read-shader-vars.js';
import { fitOrder, fitMethods } from './fit-order.js';
import { predictNames, fitNames, fitGlobalNames } from './fit-names.js';
import { fitSpelling } from './fit-spelling.js';
import { checkLiterals } from './check-literals.js';

const CYCLES = [[2.4, .5, 9], [1.7, .3, 10], [1.5, 0, 14]];

export async function fit(code, mangledProps) {
    const original = shortenShaderVars(code);
    code = await fitOrder(await predictNames(shortenVars(original)), 2);
    let smallest = code, seed = 0;
    for (const [hot, cold, steps] of CYCLES) {
        for (let step = 0; step < steps; step++) {
            const options = { heat: hot + (cold - hot) * step / (steps - 1), seed: ++seed };
            code = await fitNames(code, options);
            if (step % 2) code = await fitSpelling(code, mangledProps, options);
            if (step % 3 === 2) code = await fitGlobalNames(code, mangledProps, options);
            if (step % 4 === 3) code = await fitOrder(await fitMethods(code), 1);
            if (gzipSync(code).length < gzipSync(smallest).length) smallest = code;
        }
    }
    checkLiterals(original, smallest);
    return smallest;
}
