import fs from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { join, basename } from 'node:path';
import * as esbuild from 'esbuild';
import swc from '@swc/core';
import * as oxc from 'oxc-minify';
import packageInfo from '../package.json' with { type: 'json' };
import { inlineWebConstants } from './compile/web-constants.js';
import { MANGLE_PROPS, RESERVE_PROPS, shortenTypes } from './compile/internal-names.js';
import { TAG_RE, stripTaggedTemplates, squeezeGlslTemplates } from './compile/tagged-template.js';
import { aliasBuiltins } from './compile/alias-builtins.js';
import { unifySpelling } from './compile/unify-spelling.js';
import { readShaderNames, mangleGlsl } from './compile/glsl-names.js';
import { fit } from './fit/index.js';

const GLSL_NAMES = ['pattern', 'scene', 'glsl-math-transformer', 'shaders'];
const GLSL_FILES = new RegExp(String.raw`(?:^|[/\\])(${GLSL_NAMES.join('|')})\.js$`);

const sourceWords = new Set();

const compileSource = {
    name: 'compile-source',
    setup(build) {
        build.onLoad({ filter: /\.js$/ }, async ({ path }) => {
            let source = await fs.readFile(path, 'utf8');
            for (const word of source.match(/[\w$]+/g)) sourceWords.add(word);
            source = shortenTypes(inlineWebConstants(source));
            if (TAG_RE.test(source)) source = stripTaggedTemplates(source);
            if (GLSL_FILES.test(path)) source = squeezeGlslTemplates(source);
            return { contents: source, loader: 'js' };
        });
    },
};

const outputFile = join(import.meta.dirname, '../css-doodle.min.js');
console.time('Build time');

const { metafile, outputFiles, mangleCache } = await esbuild.build({
    entryPoints: ['./src/index.js'],
    bundle: true,
    write: false,
    platform: 'browser',
    metafile: true,
    minify: true,
    mangleProps: MANGLE_PROPS,
    reserveProps: RESERVE_PROPS,
    mangleCache: {},
    plugins: [compileSource],
});

const minified = await swc.minify(aliasBuiltins(outputFiles[0].text), {
    ecma: 2020,
    module: false,
    compress: {
        passes: 5,
        ecma: 2020,
        pure_getters: true,
        unsafe_arrows: true,
        sequences: false,
        collapse_vars: false,
        inline: 1,
    },
    mangle: true,
    format: {
        asciiOnly: true,
    },
});
const { code } = oxc.minifySync('css-doodle.js', minified.code, {
    compress: { target: 'esnext' },
    mangle: true,
});

let script = unifySpelling(code)
    .replace(/\n/g, '\\n')
    .replace(/[^\x00-\x7f]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

const [clash] = readShaderNames(script);
if (clash) throw new Error(`${clash.full} looks like a shader name`);
script = mangleGlsl(script);
const unrenamed = script.match(/g_(?!place\b|to\b)[a-zA-Z]\w*/);
if (unrenamed) throw new Error(`unrenamed ${unrenamed[0]}`);

if (process.argv.includes('--fit')) {
    script = await fit(script, Object.values(mangleCache).filter(name => !sourceWords.has(name)));
}

const output = `/*! css-doodle v${packageInfo.version} MPL-2.0 licensed */\n${script}`;
await fs.writeFile(outputFile, output, 'utf8');

console.log(await esbuild.analyzeMetafile(metafile));
console.log(`${basename(outputFile)} - ${readableSize(output)}`);
console.timeEnd('Build time');

function readableSize(text) {
    const kb = n => `${(n / 1024).toFixed(1)} KB`;
    return `${kb(Buffer.byteLength(text))} (${kb(gzipSync(text).length)} gzipped)`;
}
