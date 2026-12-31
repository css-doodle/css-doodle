import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { build } from 'esbuild';

import drawScene from '../../src/generator/scene.js';
import { stripTaggedTemplates, squeezeGlslTemplates } from '../../build/compile/tagged-template.js';
import { unifySpelling } from '../../build/compile/unify-spelling.js';
import { readShaderNames, mangleGlsl } from '../../build/compile/glsl-names.js';
import { inlineWebConstants } from '../../build/compile/web-constants.js';
import { shortenShaderVars } from '../../build/fit/read-shader-vars.js';
import { readSpellings } from '../../build/fit/read-spellings.js';
import { createMeter } from '../../build/fit/deflate-meter.js';
import { createTape } from '../../build/fit/deflate-tape.js';

test('glsl template substitutions keep spaces needed between tokens', () => {
    let source = stripTaggedTemplates(`
        const loop = glsl\`for (float \${counter} = 0.0; \${counter} < \${times}; \${counter}++) { \${body} }\`;
    `);
    let loop = Function('counter', 'times', 'body', `${source}; return loop`)('cssd1', '8.0', 'cssd2 = cssd1;');
    assert.equal(loop, 'for(float cssd1=0.;cssd1<8.0;cssd1++){cssd2 = cssd1;}');
});

test('glsl # directives keep their own lines, even around substitutions', () => {
    let source = stripTaggedTemplates(`
        const shader = glsl\`#version 300 es
            #define PI \${pi}
            float x = PI; // tau who?
        \`;
    `);
    let shader = Function('pi', `${source}; return shader`)('3.14');
    assert.equal(shader, '#version 300 es\n#define PI 3.14\nfloat x=PI;');
});

test('glsl template substitutions cannot form operators or comments', () => {
    let source = stripTaggedTemplates(`
        const plus = glsl\`x + \${plusValue}\`;
        const minus = glsl\`x - \${minusValue}\`;
        const comment = glsl\`x / \${starValue}\`;
    `);
    let output = Function('plusValue', 'minusValue', 'starValue', `${source}; return [plus, minus, comment]`)(
        '+y', '-y', '*y'
    );
    assert.deepEqual(output, ['x+ +y', 'x- -y', 'x/ *y']);
});

test('mangleGlsl shortens static g_* names across strings, templates and regexes, including after \\n', () => {
    let source = mangleGlsl(`
        const re = /\\b(fwidth|g_shape)\\(/;
        const masked = /\\bg_masked\\b/;
        const a = 'g_dist = 1;\\ng_masked = true;\\n';
        const b = \`g_place = g_to; g_shape(g_dist, 1.0); \${x ? 'g_masked' : ''}\`;
    `);
    assert.ok(!source.includes('g_shape'));
    assert.ok(!source.includes('g_dist'));
    assert.ok(!source.includes('g_masked'));
    assert.ok(source.includes('g_place = g_to'));
    // g_masked after \n maps to the same name as standalone g_masked
    let match = source.match(/\\n(_[a-zA-Z]+) = true/);
    assert.ok(match && source.includes(`'${match[1]}'`));
});

test('mangleGlsl leaves no g_* name half-written in the GLSL sources', () => {
    for (let file of ['pattern', 'scene', 'glsl-math-transformer']) {
        let source = mangleGlsl(fs.readFileSync(new URL(`../../src/generator/${file}.js`, import.meta.url), 'utf8'));
        let stray = source.match(/(?<=^|[^\w$]|\\[nrtb])g_(?![a-zA-Z](?!\w)|\$\{|\\d|place\b|to\b)\S*/g);
        assert.equal(stray, null, file);
    }
});

test('glsl templates join declarations of one type and write whole numbers in vectors without a dot', () => {
    let source = stripTaggedTemplates(`
        const body = glsl\`vec2 a = vec2(1.0, -2.0); vec2 b = a * vec2(max(a.x, 1.0), .5); float c = 1.0; float d = min(a.x, c);\`;
    `);
    let body = Function(`${source}; return body`)();
    assert.equal(body, 'vec2 a=vec2(1,-2),b=a*vec2(max(a.x,1.),.5);float c=1.,d=min(a.x,c);');
});

test('glsl declarations after a substitution keep their own qualifier, and big or octal looking numbers their dot', () => {
    let source = stripTaggedTemplates(`
        const body = glsl\`\${io} vec2 uv; \${io} float cover; float e; vec3 a = vec3(4294967295.0, 010.0, 7.0);\`;
    `);
    let body = Function('io', `${source}; return body`)('in');
    assert.equal(body, 'in vec2 uv;in float cover;float e;vec3 a=vec3(4294967295.,010.,7);');
});

test('mangleGlsl refuses a shader name glued from a constant and from a variable', () => {
    assert.throws(() => mangleGlsl('let a = `float g_c2;`, b = i => `g_c${i} = 1.;`;'), /g_c2/);
    assert.doesNotThrow(() => mangleGlsl('let a = `float g_z0;`, b = i => `g_c${i} = 1.;`;'));
});

test('shader names are not read inside regex classes', () => {
    let code = String.raw`let a=/^[_a-zJA]+$/,b=/\b_b\(|(_c|KA)\(/,c="float _d(){return KA;}"`;
    assert.deepEqual(readShaderNames(code).map(v => v.full).sort(), ['KA', '_b', '_c', '_d']);
});

test('the scene generator writes the same shaders once the build has squeezed its templates', async () => {
    let { outputFiles: [{ text }] } = await build({
        entryPoints: [fileURLToPath(new URL('../../src/generator/scene.js', import.meta.url))],
        bundle: true, write: false, format: 'esm',
        plugins: [{ name: 'squeeze', setup: ({ onLoad }) => onLoad({ filter: /generator[/\\][\w-]+\.js$/ }, ({ path }) => (
            { contents: squeezeGlslTemplates(stripTaggedTemplates(fs.readFileSync(path, 'utf8'))) }
        )) }],
    });
    let { default: squeezed } = await import(`data:text/javascript,${encodeURIComponent(text)}`);
    let plain = code => String(code).replace(/\/\/.*/g, '').replace(/(?<![\w.])(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g, Number).replace(/\s+/g, ' ').replace(/ ?([^\w ]) ?/g, '$1')
        .replace(/;(?:float|int|bool|uint|[biu]?vec[234]|mat[234]) (?=\w+[=,;])/g, ',').replace(/[;{}]/g, '$&\n');
    for (let code of [
        'sdf { d: p.y - noise(p.xz) } sphere*3 { r: .1 + .1 * noise(p.xz + n) } sphere { r: .1 + .1 * noise(p) }',
        'cone { h: 1 + noise(place.xz); r: .3; height: h; move: 0 (h / 2) 0; skip: abs(place.x) < 3.; repeat: 1 0 1 } sdf { d: noise(p.x) }',
        'box { size: .2 .1 .3 * noise(place.xz); skip: noise(place.xz) > .5; place: 0 0, 1 2, 3 1 } sphere { r: noise(p.yz) }',
        '(sphere*4 x 2 { r: .1 * noise(p.xy + nx); mirror: x; move: random() ny 0 })*2 { twist: 20deg; scale: .5 }',
        'sphere*9 { r: .1; q: p.xz * 2; move: n (noise(vec2(n, 2) * .1)) (noise(q + n)) } plane { fill: red }',
        'light: none; polygon { points: 0 0, 1 noise(t), 0 1; depth: .2 } sphere { r: noise(p.xz); repeat: 1 1 1 }',
    ]) {
        let [written, built] = [drawScene, squeezed].map(draw => {
            let { vertex, fragment, probe, cells } = draw(code, { getRgbaColor: () => null });
            return [vertex, fragment, probe, cells && cells.code].map(plain);
        });
        assert.deepEqual(built, written, code);
    }
});

test('the head every shader shares keeps its line break in the build', () => {
    let source = fs.readFileSync(new URL('../../src/generator/shaders.js', import.meta.url), 'utf8');
    assert.match(squeezeGlslTemplates(stripTaggedTemplates(source)), /shaderSource\(shader, `\$\{HEAD\}\\n\$\{text\}`\)/);
});

test('shader locals get one letter, across the holes of a template too', () => {
    let wrap = body => `let f=(a,k)=>\`${body}\`,g=\`_Z\`;`;
    for (let [body, short] of [
        ['void main(){float _a=1.,_b=${a}*_a;${a?`_b+=_a;`:``}X=vec4(_a,_b,_Z,n);}', 'void main(){float a=1.,b=${a}*a;${a?`b+=a;`:``}X=vec4(a,b,_Z,n);}'],
        ['float f(vec2 far){return far.x;}void main(){vec3 _a[]=vec3[](${a}),_b=_a[0];}', 'float f(vec2 a){return a.x;}void main(){vec3 a[]=vec3[](${a}),b=a[0];}'],
        ['void main(){float mode=1.;${k===`mode`?`mode*=2.;`:``}}'],
        ['void main(){float _Z=1.;${k?`_Z*=2.;`:``}}'],
        ['void main(){float x=1.,t=2.,n=x+t;${a}}'],
    ]) assert.equal(shortenShaderVars(wrap(body)), wrap(short ?? body));
});

test('a WebGL constant the build does not know stops it', () => {
    assert.equal(inlineWebConstants('gl.enable(gl.DEPTH_TEST)'), 'gl.enable(2929)');
    assert.throws(() => inlineWebConstants('gl.enable(gl.STENCIL_TEST)'), /STENCIL_TEST/);
});

test('shader pieces lose the spaces around their operators, and plain numbers and warnings do not change', () => {
    let squeeze = code => squeezeGlslTemplates(code);
    assert.equal(squeeze("let a = b ? 'at.x + 256 * at.y' : ' + 0.04 * g_k', c = `${b} * ${a}`;"), 'let a = b ? "at.x+256*at.y" : "+.04*g_k", c = `${b}*${a}`;');
    assert.equal(squeeze("let a = '0.0' + '}\\n', b = `unknown ${a} * 2`, c = a === '\\n';"), 'let a = \'0.0\' + "}", b = `unknown ${a} * 2`, c = a === \'\\n\';');
});

test('unifySpelling keeps what the code does', () => {
    assert.equal(unifySpelling('if(a)b();else++c;do--d;while(d)'), 'if(a)b();else c++;do d--;while(d)');
    assert.equal(unifySpelling('b();++a["\\""];c()'), 'b();a[`"`]++;c()');
    assert.equal(unifySpelling('0>function f(x){return x}(a)&&b()'), '0>function f(x){return x}(a)&&b()');
    assert.equal(unifySpelling('a/9007199254740992-65536'), 'a/2**53-65536');
});

test('a var left by inlining becomes a let and joins its neighbours', () => {
    let body = text => `(()=>{var f=e=>{${text}};f(1)})()`;
    assert.equal(unifySpelling(body('let t=1;var n;let r=e;return n=t+r,n')), body('let t=1,n,r=e;return n=t+r,n'));
    assert.equal(unifySpelling(body('if(e){var n;n=e,g(n)}')), body('if(e){let n;n=e,g(n)}'));
    for (let kept of ['n=1;var n;return n', 'if(e){var n=1}return n', 'var n=1;var n=2;return n', 'var e;return e']) {
        assert.equal(unifySpelling(body(kept)), body(kept));
    }
});

test('every spelling of a statement does the same', () => {
    let bodies = [
        'if(!(a??b))log(1);log(2)', 'if(a??b)log(1),log(2);return c', 'if(a){log(1);log(2)}else log(3)',
        'if(a)return b;return c', 'if(a){log(1);return b}log(2);log(3);return c', 'if(a){if(b)log(1)}log(3)',
        'if(a&&b)log(1);else if(c)log(2);else log(3)', 'a&&b&&log(1);a||log(2);a?log(3):log(4);',
        'if(log(1),a)log(2);return', 'let n=0;log(n);for(;n<2;n++)log(n);return n', 'log(1),log(2);return log(3),a',
        'return a&&(b||c)&&b!=c?1:2', 'return!a&&!b?1:2', 'return!(a&&b)||c?1:2', 'return a?b?1:2:c?3:4',
        'return`${a}b${c}`+b', 'return a+`x`+b+c', 'return(a+b)+`x`', 'return`x${a}`+(b+c)', 'return -`${a}1`',
        'return a*b-c*-b', 'return a- -b*c', 'return U(a,b,c)+X(a,b)', 'return a<b&&c>b', 'return[1,2].length===2||a',
        'let x=[],y=log(1),z=()=>x;return[x,y,z()]', 'let f=()=>x,x=[],y=log(f);return[x,y]', 'let x=1,y=2;x=a,y=b,log(x,y);return[x,y]',
        'let{x:p,y:q}=a;return[p,q,b]', 'let p=a.x,q=a.y,r=b;return[q,p,r]', 'let g=x=>{log(x);return x+1};return g(a)', 'let g=x=>(log(x),x+1);return g(a)',
        'return/^(ab|c|d)$/.test(a)||/[a-c.\\-x]/.test(b)', 'return`p q r`.split(` `).includes(a)',
        'let x,y=log(1),z=x;x=a;return[z,y]', 'let x;let g=()=>x=5,p=g(),q=x;return[p,q]', 'let r=[];for(let i of[1,2]){let x,y=i;x=y*2;r.push(x)}return r',
        'if(a){if(b)c={p:1}}return c', 'let t=()=>h();function h(){return b&&x}let x=a;return t()', 'let f=k=>k=={p:1}[b];return f(a)',
        'try{return a.x.y>0&&b?1:2}catch{return 3}', 'let t=0,k=!1;try{t=a.x.y,k=!0}catch{}return[t,k]', 'return a&&(!b||!c)&&b!=c?1:2',
        'let n=0;log(`x`in Object(a));for(;n<2;)n++;return n', 'return/^[^.a-z0-9-_]$/.test(b)', 'let o=a??{__proto__:null};return typeof o==`number`&&o%2==0?1:2',
    ];
    let values = [undefined, null, 0, 1, 2, NaN, '', 'a', '1', true, [], [1], { x: 1, y: 2 }];
    let run = code => {
        (0, eval)(code);
        return values.flatMap((a, i) => values.map((b, k) => {
            let log = [], result;
            try {
                result = globalThis.spelled(a, b, values[(i + k) % values.length], (...args) => log.push(args.map(arg => typeof arg)));
            } catch (e) {
                result = e.name;
            }
            return JSON.stringify([result, log], (_, v) => v === undefined || v !== v ? String(v) : v);
        }));
    };
    let count = 0;
    for (let body of bodies) {
        let code = `(()=>{var{max:U,min:X}=Math;globalThis.spelled=(a,b,c,log)=>{${body}}})()`;
        let expected = run(code);
        for (let { start, end, texts } of readSpellings(code)) {
            for (let text of texts) {
                let other = code.slice(0, start) + text + code.slice(end);
                assert.deepEqual(run(other), expected, `${body} => ${other}`);
                count++;
            }
        }
    }
    delete globalThis.spelled;
    assert.ok(count > 100);
});

test('the tape measures a change like the whole file does', () => {
    let source = fs.readFileSync(new URL('../../src/generator/css.js', import.meta.url), 'latin1').replace(/\s+/g, ' ');
    let buf = Buffer.from(source, 'latin1');
    let tape = createTape(buf), measure = createMeter(buf);
    let before = measure(buf, 0, buf.length, 0);
    for (let at = 500; at < 30000; at += 700) {
        buf[at] = 120;
        let bits = tape.change([at]);
        let after = measure(buf, 0, buf.length, 0);
        assert.ok(Math.abs(after - before - bits) < 40, `${at}`);
        tape.keep([at]);
        before = after;
    }
    assert.ok(Math.abs(before / 8 - deflateRawSync(buf).length) < 600);
});
