const INTERNAL_PROPS = [
    // Token predicates
    'isSymbol', 'isSpace', 'isWord', 'isNumber', 'opens',
    // Generator private methods & fields (src/generator/css.js)
    'addRule', 'addRaw', 'addFont', 'scopedVars', 'isRef', 'groupVar',
    'calcContext', 'frameContext', 'callFunc', 'composeSelector',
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
    'getUse', 'triggerEvent', 'dispatchCellClick',
    'shouldRebuild', 'buildGrid', 'applyStyles', 'clockNow', 'restamp',
    'mountFilters', 'setStyle', 'reflow', 'syncSvgAnimations', 'report',
    'shaderRenders', 'observers', 'gridSize',
    'cleanup', 'mount', 'patch', 'start', 'generate',
    // Internal parser, AST, SVG, shader, shape & calc properties (bundle-only)
    'headIndex', 'findSpareDefs',
    'contextVariable', 'readStatement', 'readBlocks',
    'readTail', 'rawValue', 'noSpace',
    'getRgbaColor', 'getVariable', 'signSensitive', 'branched', 'readonly',
    'declared', 'disposed', 'onLost', 'fname', 'segments',
    'verbose', 'copies', 'selectors', 'addons',
    'tokens', 'origin', 'params', 'defaults',
    'targets', 'parallel', 'shaders', 'program', 'programs', 'users',
    'transfer', 'animated', 'inside', 'extra', 'context',
    'inline', 'attrs', 'rows', 'arms', 'alts', 'commands', 'clip',
    'rules', 'peek', 'selector', 'attr', 'args', 'constant',
    'cluster', 'coefficients', 'lastPickArgs', 'updateRandom',
    'calcTemplate', 'cellPrefix', 'spaced', 'glued', 'power', 'missing', 'member', 'binary', 'isProduct', 'product',
    'expanded', 'rings', 'hasFunc', 'keyword', 'ruleOrder', 'dispose',
    'groups', 'prefix', 'suffix', 'misses',
    'dotted', 'candidates', 'variants', 'pureName', 'times',
    'variable', 'pseudo', 'using', 'defs', 'calls', 'bare', 'unused', 'curr',
    'evenodd', 'positive', 'cuts', 'preset', 'hasPoints', 'growth', 'rim', 'formula',
    'atlas', 'drawing', 'counts', 'sites', 'scales', 'filled', 'lined',
    'shaped', 'loose', 'vertex', 'fragment', 'textures', 'marks', 'record', 'slots',
    'symbol', 'angle', 'kind', 'maxGrid', 'types', 'unknown', 'isSpecialSelector',
    'group', 'names', 'since', 'inner', 'valid', 'rand', 'live', 'glue', 'items',
    'center', 'instance', 'template',
    'val', 'env', 'uid', 'ctx', 'base', 'outer', 'waiting', 'probe', 'parens',
    'hasFilter', 'hasImage', 'painter', 'redraw', 'tweens', 'whole', 'used', 'urls', 'google', 'reaches',
    'paths', 'nested', 'output', 'generation', 'resultTokens', 'argument', 'arguments',
    'liveText', 'composeVarRule', 'gridLike', 'bgImage',
    'aim', 'dots', 'idle', 'ids', 'lazy', 'parts', 'ranges', 'spec', 'timed',
    'value', 'name', 'type', 'position', 'key', 'body', 'url', 'out', 'where', 'cards', 'layers', 'lights', 'ball', 'entry',
    'sharpen', 'sheets', 'gaze', 'work', 'table', 'expand', 'put', 'row', 'flags', 'cache', 'ref', 'rest', 'tail', 'reads', 'sync', 'band', 'index', 'source', 'children',
];
export const MANGLE_PROPS = new RegExp(`^(_|(?:${INTERNAL_PROPS.join('|')})$)`);

const PUBLIC_PROPS = [
    'animations', '_styleReady',
    'styles', 'doodles', 'patterns', 'filters', 'uniforms', 'warnings',
    'hasAnimation', 'hasTransition', 'property',
];
export const RESERVE_PROPS = new RegExp(`^(?:${PUBLIC_PROPS.join('|')})$`);

const INTERNAL_TYPES = [
    'Number', 'Space', 'Symbol', 'Word',
    'arm', 'at-rule', 'block', 'cond', 'func', 'keyframes', 'pseudo', 'rule', 'statement',
    'Bin', 'Call', 'Lit', 'Member', 'Pre', 'Stop', 'Var',
];
const TYPE_USES = new RegExp(`(\\btype(?::| [!=]?==?) |\\bcase |\\bToken\\()?'(${INTERNAL_TYPES.join('|')})'`, 'g');

export function shortenTypes(source) {
    return source.replace(TYPE_USES, (text, before, type, at) => {
        const start = before === 'case ' ? source.slice(source.lastIndexOf('switch (', at), at) : 'switch (type)';
        if (!before || !/^switch \([\w.]*\btype\)/.test(start)) throw new Error(`${text} is not a type here`);
        return `${before}'${String.fromCharCode(97 + INTERNAL_TYPES.indexOf(type))}'`;
    });
}
