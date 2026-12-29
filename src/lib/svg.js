export const NS = `xmlns="http://www.w3.org/2000/svg"`;
export const NSXHtml = `xmlns="http://www.w3.org/1999/xhtml"`;
export const NSXLink = `xmlns:xlink="http://www.w3.org/1999/xlink"`;

export const startPath = value => String(value).replace(/^\s*[lL]/, 'M').replace(/(?<![a-yA-Y])[mM]\s*L(?![a-zA-Z])/g, 'M');

export function cdata(text) {
    return '<![CDATA[' + text.replaceAll(']]>', ']]]]><![CDATA[>') + ']]>';
}

export const HiddenStyle = 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;user-select:none';

const RE_URL_ESCAPE = /[\t\n\r"#%:<>\\]/g;

const URL_ESCAPES = {};
for (let c of '\t\n\r"#%:<>\\') URL_ESCAPES[c] = encodeURIComponent(c);

export function escapeSvg(svg) {
    return svg.replace(RE_URL_ESCAPE, c => URL_ESCAPES[c]);
}

export function createSvgUrl(svg, hash = '') {
    return `url("data:image/svg+xml;utf8,${ escapeSvg(svg) }${hash}")`;
}

export function normalizeSvg(input) {
    if (!input.includes('<svg')) {
        input = `<svg ${NS} ${NSXLink}>${input}</svg>`;
    }
    if (!input.includes('xmlns')) {
        input = input.replace(/<svg([\s>])/, `<svg ${NS} ${NSXLink}$1`);
    }
    return input;
}
