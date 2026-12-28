import fs from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { join, basename } from 'node:path';
import * as esbuild from 'esbuild';
import swc from '@swc/core';
import * as oxc from 'oxc-minify';
import packageInfo from '../package.json' with { type: 'json' };
import { TAG_RE, stripTaggedTemplates, squeezeGlslTemplates, mangleGlsl } from './tagged-template.js';
import { readShaderNames } from './read-shader-vars.js';
import { inlineWebConstants } from './web-constants.js';
import { aliasBuiltins } from './alias-builtins.js';
import { unifySpelling } from './unify-spelling.js';
import { fit } from './fit.js';

const GLSL_NAMES = ['pattern', 'scene', 'glsl-math-transformer', 'shaders'];
const GLSL_FILES = new RegExp(String.raw`(?:^|[/\\])(${GLSL_NAMES.join('|')})\.js$`);

const sourceWords = new Set();

const collapseTaggedTemplates = {
    name: 'collapse-tagged-templates',
    setup(build) {
        build.onLoad({ filter: /\.js$/ }, async (args) => {
            const original = await fs.readFile(args.path, 'utf8');
            for (const word of original.match(/[\w$]+/g)) sourceWords.add(word);
            let source = shortenTypes(inlineWebConstants(original));
            let changed = source !== original;
            if (TAG_RE.test(source)) {
                source = stripTaggedTemplates(source);
                changed = true;
            }
            if (GLSL_FILES.test(args.path)) {
                source = squeezeGlslTemplates(source);
                changed = true;
            }
            return changed ? { contents: source, loader: 'js' } : null;
        });
    },
};

const outputFile = join(import.meta.dirname, '../css-doodle.min.js');
console.time('Build time');

const INTERNAL_PROPS = [
    // Token predicates
    'isSymbol', 'isSpace', 'isWord', 'isNumber',
    // Generator private methods & fields (src/generator/css.js)
    'addRule', 'addRaw', 'addFont', 'scopedVars', 'isRef', 'groupVar',
    'calcContext', 'condContext', 'frameContext', 'callFunc', 'composeSelector',
    'readVar', 'composeComposable', 'composeArgument', 'injectVariables',
    'getComposedValue', 'composeRule', 'composeRuleValue', 'composeVars',
    'preCompose', 'scanTokens', 'condInfo', 'condSelector', 'addCellRule',
    'layoutCells', 'composeGroup', 'printGroups', 'compose',
    'rawRules', 'keyframes', 'isGapSet', 'ruleMemo', 'condMemo', 'warned',
    'hasPlace', 'hasTile', 'bgSized', 'nextId', 'filterIds', 'skips',
    'onPiece', 'cover', 'families', 'shared', 'byRef',
    'seqRead', 'singlePart', 'holes', 'scope', 'texts', 'chain',
    'composeWithin', 'static',
    // CSSDoodle internal-only methods & fields (src/component/index.js)
    'waitForViewport', 'waitForSource', 'reducesMotion', 'syncMotion',
    'watchViewport', 'getMaxGrid', 'getGrid', 'cellRules', 'pauseCells',
    'getUse', 'triggerEvent', 'dispatchCellClick', 'bindClickToUpdate',
    'shouldRebuild', 'buildGrid', 'applyStyles', 'clockNow', 'restamp',
    'mountFilters', 'setStyle', 'reflow', 'syncSvgAnimations', 'report',
    'shaderRenders', 'observers', 'gridSize',
    'cleanup', 'mount', 'patch', 'start', 'generate',
    // Internal parser, AST, SVG, shader, shape & calc properties (bundle-only)
    'headIndex', 'findSpareDefs',
    'contextVariable', 'readStatement', 'readBlocks',
    'readTail', 'rawValue', 'noSpace',
    'getRgbaColor', 'getVariable', 'signSensitive', 'branched', 'readonly',
    'declared', 'disposed', 'onLost', 'fname', 'fallback', 'segments',
    'verbose', 'copies', 'selectors', 'addons',
    'tokens', 'origin', 'params', 'defaults',
    'targets', 'parallel', 'shaders', 'program', 'programs', 'users',
    'transfer', 'animated', 'inside', 'extra', 'context',
    'inline', 'attrs', 'rows', 'arms', 'alts', 'commands', 'clip',
    'rules', 'peek', 'selector', 'attr', 'args', 'constant',
    'cluster', 'coefficients', 'lastPickArgs', 'updateRandom',
    'columnRule', 'rowRule', 'calcTemplate', 'cellPrefix', 'spaced',
    'expanded', 'rings', 'hasFunc', 'keyword', 'ruleOrder', 'dispose',
    'groups', 'prefix', 'suffix', 'misses',
    'dotted', 'candidates', 'variants', 'endIndex', 'pureName', 'times',
    'variable', 'pseudo', 'using', 'defs', 'calls', 'bare', 'unused', 'curr',
    'evenodd', 'positive', 'cuts', 'preset', 'hasPoints', 'growth', 'rim', 'formula',
    'atlas', 'drawing', 'counts', 'sites', 'scales', 'filled', 'lined',
    'shaped', 'loose', 'vertex', 'fragment', 'textures', 'marks', 'record', 'slots',
    'symbol', 'angle', 'kind', 'maxGrid', 'types', 'unknown', 'isSpecialSelector',
    'group', 'names', 'since', 'inner', 'valid', 'rand', 'live', 'glue', 'items',
    'weight', 'center', 'instance', 'template',
    'val', 'env', 'uid', 'ctx', 'base', 'outer', 'waiting', 'seeded', 'probe', 'parens',
    'hasFilter', 'hasImage', 'painter', 'redraw', 'tweens', 'whole', 'used', 'urls', 'google', 'reaches',
    'paths', 'nested', 'output', 'generation', 'resultTokens', 'argument', 'arguments',
    'liveText', 'composeVarRule', 'gridLike', 'bgImage', 'hueRotate', 'enlarge', 'persp', 'p3d',
    'aim', 'dots', 'idle', 'ids', 'lazy', 'parts', 'ranges', 'spec', 'timed', 'varied',
    'value', 'name', 'type', 'position', 'key', 'body', 'url', 'out', 'where', 'cards', 'layers', 'lights', 'ball', 'entry',
    'table', 'expand', 'put', 'row', 'flags', 'cache', 'ref', 'rest', 'tail', 'reads', 'sync', 'band', 'noise2d', 'index', 'source', 'children',
];
const MANGLE_PROPS = new RegExp(`^(_|(?:${INTERNAL_PROPS.join('|')})$)`);

const PUBLIC_PROPS = [
    'animations', '_styleReady',
    'styles', 'doodles', 'patterns', 'filters', 'uniforms', 'warnings',
    'hasAnimation', 'hasTransition', 'property',
];
const RESERVE_PROPS = new RegExp(`^(?:${PUBLIC_PROPS.join('|')})$`);

const INTERNAL_TYPES = [
    'Number', 'Space', 'Symbol', 'Word',
    'arm', 'at-rule', 'block', 'cond', 'func', 'keyframes', 'pseudo', 'rule', 'statement',
    'Bin', 'Call', 'Lit', 'Member', 'Pre', 'Stop', 'Var',
];
const TYPE_USES = new RegExp(`(\\btype(?::| [!=]?==?) |\\bcase |\\bToken\\()?'(${INTERNAL_TYPES.join('|')})'`, 'g');

function shortenTypes(source) {
    return source.replace(TYPE_USES, (text, before, type, at) => {
        const start = before === 'case ' ? source.slice(source.lastIndexOf('switch (', at), at) : 'switch (type)';
        if (!before || !/^switch \([\w.]*\btype\)/.test(start)) throw new Error(`${text} is not a type here`);
        return `${before}'${String.fromCharCode(97 + INTERNAL_TYPES.indexOf(type))}'`;
    });
}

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
    plugins: [collapseTaggedTemplates],
});

const minified = await swc.minify(aliasBuiltins(outputFiles[0].text), {
    ecma: 2020,
    module: false,
    compress: {
        passes: 5,
        ecma: 2020,
        pure_getters: true,
        unsafe_proto: true,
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
