export function walk(node, visit, parent, key) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
        for (const n of node) walk(n, visit, parent, key);
        return;
    }
    if (node.type) visit(node, parent, key);
    for (const name in node) walk(node[name], visit, node.type ? node : parent, name);
}

export function applyEdits(code, edits) {
    edits.sort((a, b) => b.start - a.start);
    for (const { start, end, text } of edits) {
        code = code.slice(0, start) + text + code.slice(end);
    }
    return code;
}
