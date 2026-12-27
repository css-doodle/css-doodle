let embedFonts = new Map();
let linkFonts = new Set();

export function getGoogleFontLink(names) {
    let params = names.map(encodeURIComponent).join('%7C');
    return `https://fonts.googleapis.com/css?display=swap&family=${params}`;
}

let loading = new Set();
let landed = () => loading.size ? Promise.all(loading).then(landed) : 0;

export function loadGoogleFontLink(fonts) {
    let names = fonts.filter(name => !linkFonts.has(name));
    if (!names.length) {
        return landed();
    }
    for (let name of names) {
        linkFonts.add(name);
    }
    let link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = getGoogleFontLink(names);
    document.head.appendChild(link);
    let done = new Promise(resolve => link.onload = link.onerror = resolve);
    loading.add(done);
    return done.then(() => loading.delete(done)).then(landed);
}

async function fetchFont(url, type) {
    let res = await fetch(url);
    if (!res.ok) throw new Error(`font ${res.status}`);
    return res[type]();
}

async function embedFont(link) {
    let rules = (await fetchFont(link, 'text')).match(/@font-face[^}]+}/g);
    if (!rules) throw new Error('no fonts');
    let faces = Map.groupBy(rules, rule => rule.replace(/font-(display|weight):[^;]+;/g, ''));
    let embedded = await Promise.all(Array.from(faces, async ([face, same]) => {
        let weights = same.flatMap(rule => rule.match(/weight:([^;]+)/)[1].match(/\d+/g));
        let url = face.match(/url\(([^)]+)/)[1];
        return face.replace('{', `{font-weight:${Math.min(...weights)} ${Math.max(...weights)};`)
            .replace(url, `data:font/woff2;base64,${(await fetchFont(url, 'bytes')).toBase64()}`);
    }));
    return embedded.join('\n');
}

export async function loadGoogleFontEmbed(names) {
    if (!names.length) return '';
    let link = getGoogleFontLink(names);
    if (!embedFonts.has(link)) {
        embedFonts.set(link, embedFont(link).catch(error => {
            embedFonts.delete(link);
            console.warn('fonts failed', error);
            return '';
        }));
    }
    return embedFonts.get(link);
}
