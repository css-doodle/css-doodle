const presets = {
    __proto__: null,

    postcard: [ 100, 148 ],
    poster:   [ 390, 540 ],
}

for (let i = 0, w = 841, h = 1189; i <= 6; i++) {
    presets['a' + i] = [w, h];
    [w, h] = [h >> 1, w];
}

export function getPreset(name, mode) {
    let size = presets[String(name).toLowerCase()];
    if (!size) return;

    let [h, w] = size;

    if (mode === 'p' || mode === 'portrait') {
        [w, h] = [h, w];
    }
    return [w + 'mm', w + '/' + h];
}
