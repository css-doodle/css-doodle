import parseGrid from '../parser/parse-grid.js';

import generateShaders from '../generator/shaders.js';
import generatePattern, { HELPERS } from '../generator/pattern.js';
import generateScene from '../generator/scene.js';
import Func from '../core/function.js';

import createAnimation from './animation.js';
import { cacheImage, drawInto, isSafari } from '../lib/browser.js';
import { clamp } from '../lib/math.js';
import { decodeInside, NSXHtml } from '../lib/svg.js';
import { doodleToImage, svgUrl } from './doodle-image.js';
import { getVariable } from './computed-style.js';

export const draw = {
    pattern: patternToImage,
    url: safariImage,
};

function safariImage(svg, width, height) {
    if (!isSafari()) {
        return svgUrl(svg);
    }
    if (width && height) {
        let w = parseFloat(width) + 'px', h = parseFloat(height) + 'px';
        svg = svg.replace(/(<foreignObject[^>]*>)([^]*)(?=<\/foreignObject>)/,
            `$1<div ${NSXHtml} style="width:${w};height:${h};transform-origin:0 0;transform:scale(calc(100vw / ${w}),calc(100vh / ${h}))">$2</div>`);
    }
    let url = svgUrl(decodeInside(svg));
    cacheImage(url);
    return url;
}

const stills = new WeakMap();

const MAX_URL = 2 ** 21;

const FLOAT = /(?<![\w.])(?:(?<=[(,=]\s*)-)?(?:(?:\d+\.\d*|\.\d+)(?:e[+-]?\d+)?|\d+e[+-]?\d+)(?![\w.])/g;

let batch = null;

const checks = new Set();
let checking = 0;

function checkAll() {
    checking = 0;
    checks.forEach(check => check());
    if (checks.size) checking = requestAnimationFrame(checkAll);
}

function share(list) {
    let texts = list.map(parsed => [parsed, [parsed.vertex || '', parsed.fragment, parsed.probe || ''].join('\0').replaceAll(HELPERS, '\x01')]);
    let groups = Map.groupBy(texts.filter(([, t]) => !/\b(rand|noise|fbm|voronoi)\(/.test(t)), ([, t]) => t.replace(FLOAT, '#'));
    for (let group of groups.values()) {
        let [[, text]] = group, found = group.map(([, t]) => t.match(FLOAT)), slots = new Map(), i = 0, fixed;
        let [vertex, fragment, probe] = text.replace(FLOAT, (m, index) => {
            let j = i++, column = found.map(f => f[j]);
            if (column.every(v => v === m)) return m;
            let before = text.slice(0, index), key = column.join();
            fixed ||= before.split('{').length <= before.split('}').length || /\bconst\b[^;{}]*$/.test(before);
            if (!slots.has(key)) slots.set(key, slots.size);
            return `u_vary[${slots.get(key)}]`;
        }).replaceAll('\x01', HELPERS).split('\0');
        if (fixed || !slots.size || slots.size > 64) continue;
        let decl = `uniform highp float u_vary[${slots.size}];\n`;
        [vertex, fragment, probe] = [vertex, fragment, probe].map(s => s.includes('u_vary') ? s.replace(/^(#version.*\n)?/, '$1' + decl) : s);
        let columns = [...slots.keys()].map(c => c.split(','));
        group.forEach(([parsed], k) => Object.assign(parsed, { vertex, fragment, probe, values: new Float32Array(columns.map(c => c[k])) }));
    }
}

function toDataURL(canvas, scale) {
    if (scale === 1) return canvas.toDataURL();
    let small = document.createElement('canvas');
    small.width = Math.max(1, Math.round(canvas.width * scale));
    small.height = Math.max(1, Math.round(canvas.height * scale));
    return drawInto(small, canvas).toDataURL();
}

function canvasUrl(canvas, fit) {
    let url = toDataURL(canvas, fit.scale);
    while (url.length > MAX_URL && fit.scale > .1) {
        fit.scale *= .9 * Math.sqrt(MAX_URL / url.length);
        url = toDataURL(canvas, fit.scale);
    }
    return `url("${url}")`;
}

export function drawChildren(canvas) {
    let paper = canvas.getContext('2d'), w = canvas.offsetWidth * devicePixelRatio | 0, h = canvas.offsetHeight * devicePixelRatio | 0;
    if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
    } else {
        paper.clearRect(0, 0, w, h);
    }
    try {
        for (let el of canvas['children']) paper.drawElementImage(el, 0, 0, w, h);
        return true;
    } catch {
    }
}

async function patternToImage(host, pattern) {
    let filter = pattern.target.type === 'filter';
    if (filter && !pattern.inside) host.vars.setProperty(pattern.id, ' ');
    if (filter && (pattern.inside || !host.shadowRoot.querySelector('canvas[content]'))) return;
    let addon = pattern.fname?.split('.').reduce((fn, key) => fn?.[key], Func);
    let generate = pattern.fname === 'scene' ? generateScene : addon?.shader || generatePattern;
    let warn = message => host.report([{ message }]);
    let source;
    try {
        source = generate(pattern.source, host.extra, warn, filter);
    } catch (err) {
        warn(err.message);
        return;
    }
    let parsed = typeof source === 'string' ? { fragment: source, textures: [] } : source;
    let generation = host._generation;
    if (generate !== addon?.shader) (batch ||= []).push(parsed);
    await null;
    if (batch) {
        let list = batch;
        batch = null;
        share(list);
    }
    return shaderToImage(host, { ...pattern, source: parsed, generation, addon: addon?.shader });
}

async function shaderToImage(host, { source: parsed, cell, id, arg, target, compiled, inside, generation, addon }) {
    let fixed = arg && parseGrid(arg, Infinity);
    let width = fixed?.x, height = fixed?.y, textures = [], filter = target.type === 'filter', props;
    const warn = message => host.report([{ message }]);
    const read = el => parsed.vars.flatMap(name => {
        let get = name => getVariable(el, name, target.pseudo && '::' + target.pseudo);
        if (name[0] !== '-') {
            let rgba = host.extra.getRgbaColor(name.replace(/var\((--[^\s,()]+)\)/g, (m, id) => get(id)));
            if (!rgba) warn('invalid color');
            return rgba || [0, 0, 0, 1];
        }
        let n = Number(get(name));
        if (isNaN(n)) warn(`invalid ${name}`);
        return [n || 0, 0, 0, 0];
    });
    const loadTextures = () => {
        let dpr = devicePixelRatio;
        return Promise.all(parsed.textures.map(async t => {
            let { name, value } = t;
            if (typeof value !== 'string') return t;
            let options = { width, height, instance: `${id.slice(2)}-${name}`, compiled };
            let file = value.match(/^\s*url\((['"]?)(.*)\1\)[\s;]*$/)?.[2];
            let src = file || await doodleToImage(host, value, options);
            if (!src) {
                return { name, value: null };
            }
            let img = new Image();
            if (file) img.crossOrigin = '';
            img.width = width * dpr;
            img.height = height * dpr;
            img.src = src;
            return { name, value: await img.decode().then(() => img, () => (file && warn('url failed'), null)) };
        }));
    };
    if (inside) {
        if (!fixed) {
            ({ width, height } = inside);
            if (!(width && height)) {
                let { x, y } = host.gridSize;
                width = (host.offsetWidth || 300) / x;
                height = (host.offsetHeight || 300) / y;
            }
            if (target.selector[0] !== ':') {
                width /= inside.grid.x;
                height /= inside.grid.y;
            }
        }
        textures = await loadTextures();
        let drawing;
        try {
            drawing = generateShaders({ ...parsed, textures, width, height, live: () => props ||= read(host) }, compiled.seed);
            await drawing.ready;
            return await drawing.paint(width, height, textures, () => canvasUrl(drawing.canvas, { scale: 1 }));
        } catch (err) {
            warn(err.message);
        } finally {
            drawing?.dispose();
        }
        return;
    }
    let renders = host.shaderRenders;
    if (renders.has(id)) return;
    let elements;
    if (filter) {
        elements = [host.shadowRoot.querySelector('canvas[content]')];
    } else if (target.selector === ':host' || (target.selector === ':container' && host._cells)) {
        elements = [host.frame];
    } else if (target.selector === ':container') {
        elements = [host.shadowRoot.querySelector('grid')];
    } else if (host._cells) {
        elements = [host._cells[cell.split('-')[1] - 1]];
    } else {
        let byId = host.shadowRoot.getElementById(cell);
        elements = byId ? [byId] : [...host.shadowRoot.querySelectorAll('.' + cell)];
    }
    let element = elements[0];
    if (!element) return;
    let own = element.localName === 'cell';

    const measure = () => {
        if (target.pseudo) {
            let { width, height } = getComputedStyle(element, '::' + target.pseudo);
            if (width.endsWith('px') && height.endsWith('px')) {
                return { width: parseFloat(width), height: parseFloat(height) };
            }
        }
        return { width: element.offsetWidth, height: element.offsetHeight };
    };

    let content = target.type === 'content';
    if (content && !fixed) {
        await host._styleReady;
        if (host._generation !== generation || renders.has(id)) return;
    }
    if (!fixed) ({ width, height } = measure());
    if (parsed.vars?.length) props = read(element);
    let turned = [0, 0, 1], pointer, queued, asked, redraw, scale = 1, soft = 1, quick, rest, pending;
    if (filter) element.onpaint = () => {
        if (!drawChildren(element)) return;
        if (!fixed) ({ width, height } = measure());
        textures = textures.map(t => t.name === 'source' ? { name: 'source', value: element } : t);
        redraw?.();
    };

    const tick = drawing => {
        let present, live = drawing.animated || parsed.drag || drawing.mouse || filter || parsed.vars?.length;
        if (filter) {
            let paper = element.getContext('2d');
            present = () => {
                let { canvas, rect: [x, y, w, h] } = drawing;
                paper.clearRect(0, 0, element.width, element.height);
                paper.drawImage(canvas, x, y, w, h, 0, 0, element.width, element.height);
            }
        } else if (content) {
            let views, out;
            present = () => {
                if (!views) {
                    views = elements.map(el => {
                        let view = document.createElement('canvas');
                        el.replaceChildren(view, ...own ? el.querySelectorAll(':scope > i') : []);
                        return view;
                    });
                    out = live && !drawing.atlas && views[0].getContext('bitmaprenderer');
                }
                let { canvas, rect: [x, y, w, h] } = drawing;
                for (let view of views) {
                    if (view.width !== w || view.height !== h) {
                        view.width = w;
                        view.height = h;
                    }
                }
                if (out) out.transferFromImageBitmap(canvas.transferToImageBitmap());
                for (let view of out ? views.slice(1) : views) {
                    let ctx = view.getContext('2d');
                    ctx.globalCompositeOperation = 'copy';
                    ctx.drawImage(out ? views[0] : canvas, x, y, w, h, 0, 0, w, h);
                }
            }
        } else {
            let urls = stills.get(compiled) || stills.set(compiled, new Map()).get(compiled);
            let key = !live && textures.every(t => t.value?.key) && JSON.stringify([width, height, { ...parsed, textures: textures.map(t => t.value.key) }]);
            let fit = { scale: 1 };
            present = () => {
                let url = urls.get(key) || canvasUrl(drawing.canvas, fit);
                if (key) urls.set(key, url);
                host.vars.setProperty(id, url);
            }
        }

        let now = host.clockNow();
        const frame = t => {
            if (!width || !height || !drawing.draw(now = t, width, height, textures, turned, pointer, scale)) return;
            if (drawing.slot) return present;
            present();
        };

        let painted = !live && drawing.paint(width, height, textures, present).finally(drawing.dispose);
        if (filter) element.requestPaint();
        else if (live) frame(now)?.();
        redraw = drawing.redraw = () => frame(now)?.();

        if (drawing.animated) {
            let size = 1, before = Infinity, wait = 4, rest = addon ? Infinity : 0, calm = 0, spent = 0, most = 0, frames = 0;
            let animation = createAnimation((t, ms) => {
                if (ms) {
                    spent += ms;
                    most = Math.max(most, ms);
                    frames++;
                }
                if (spent - most > 500) {
                    let mean = (spent - most) / (frames - 1), stuck = mean > .9 * before;
                    before = Infinity;
                    calm = mean < 18 ? calm + 1 : 0;
                    if (stuck) {
                        size = 1;
                        rest = wait;
                    } else if (mean > 20 && size > .5 && --rest < 0) {
                        if (size === 1) before = mean;
                        size = Math.max(.5, size * Math.sqrt(15 / mean));
                        wait *= 2;
                    } else if (calm > wait && size < 1) {
                        size = Math.min(1, size * 1.2);
                        calm = 0;
                    }
                    spent = most = frames = 0;
                }
                scale = ms ? size : 1;
                return frame(t);
            }, now);
            animation.sharpen = () => {
                if (scale < 1) {
                    scale = 1;
                    return frame(now);
                }
            };
            if (host._offscreen || host.hasAttribute('cssd-paused')) {
                animation.pause();
            }
            host.animations.push(animation);
        }
        renders.get(id)?.dispose();
        renders.set(id, drawing);

        if (!fixed && !filter && !host.observers.has(id)) {
            watch();
        }
        if (parsed.drag && !host.observers.has(id + '-drag')) {
            grab();
        }
        if (drawing.mouse && !host.observers.has(id + '-mouse')) {
            follow();
        }
        if (parsed.vars?.length && !host.observers.has(id + '-var')) {
            listen();
        }
        return painted;
    }

    const queue = async () => {
        if (host._generation !== generation || renders.get(id).animated && !host.hasAttribute('cssd-paused')) return;
        clearTimeout(rest);
        asked = true;
        if (queued) return;
        queued = true;
        try {
            while (asked) {
                await Promise.all([new Promise(requestAnimationFrame), pending]);
                if (host._generation !== generation) return;
                asked = false;
                scale = quick ? soft : 1;
                let t = performance.now(), s = scale;
                redraw();
                pending = renders.get(id).idle?.()?.then(() => soft = clamp(Math.round(s * Math.sqrt(30 / (performance.now() - t)) * 20) / 20, .2, 1));
            }
        } finally {
            queued = false;
        }
        if (scale < 1) rest = setTimeout(() => {
            quick = false;
            scale = 1;
            queue();
        }, 150);
    }

    const follow = () => {
        let controller = new AbortController(), { signal } = controller;
        host.observers.set(id + '-mouse', { disconnect: () => controller.abort() });
        const point = e => {
            let box = element.getBoundingClientRect();
            pointer = [e.clientX - box.left, e.clientY - box.top];
            queue();
        };
        for (let type of ['pointermove', 'pointerdown']) host.frame.addEventListener(type, point, { signal });
    }

    const listen = () => {
        let probe = (own ? element : host.shadowRoot).appendChild(document.createElement('i')), still, stale, check = () => {
            let next = read(element);
            if (String(next) !== String(props)) props = next, still = 0, stale = true;
            if (stale && (still || !host._offscreen)) stale = false, quick ||= queued && checks.size < 2, queue();
            if (++still >= 3) checks.delete(check);
        }, wake = () => {
            still = 0;
            checks.add(check);
            checking ||= requestAnimationFrame(checkAll);
        };
        probe.style.cssText = `position:absolute;visibility:hidden;transition:1ms allow-discrete;transition-property:${parsed.vars.join().match(/--[^\s,()]+/g)}`;
        probe.ontransitionrun = wake;
        let controller = new AbortController();
        for (let type of ['animationstart', 'animationend', 'transitionstart', 'transitionend']) {
            host.addEventListener(type, wake, { signal: controller.signal });
            element.addEventListener(type, wake, { signal: controller.signal });
        }
        host.observers.set(id + '-var', { disconnect: () => (probe.remove(), checks.delete(check), controller.abort()) });
        host._styleReady.then(wake);
    }

    const grab = () => {
        let [base, zooms] = parsed.drag, controller = new AbortController(), { signal } = controller;
        host.observers.set(id + '-drag', {
            disconnect() {
                controller.abort();
                elements.forEach(el => el.style.touchAction = '');
                host._dragged = false;
            }
        });
        host.addEventListener('pointerdown', () => host._dragged = false, { signal, capture: true });
        for (let el of elements) {
            let from, start;
            el.style.touchAction = 'none';
            el.addEventListener('pointerdown', e => {
                if (!e.isPrimary || e.button) return;
                e.preventDefault();
                el.setPointerCapture(e.pointerId);
                from = start = e;
            }, { signal });
            el.addEventListener('pointermove', e => {
                if (!el.hasPointerCapture(e.pointerId)) return;
                if (Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > 3) host._dragged = true;
                let rate = Math.PI / Math.min(width, height), half = Math.PI / 2;
                turned[0] += (e.clientX - from.clientX) * rate;
                turned[1] = Math.min(Math.max(turned[1] + (e.clientY - from.clientY) * rate, -half - base), half - base);
                from = e;
                quick = true;
                queue();
            }, { signal });
            if (zooms) el.addEventListener('wheel', e => {
                if (!e.ctrlKey && !e.metaKey) return;
                e.preventDefault();
                turned[2] = clamp(turned[2] * .99 ** clamp(e.deltaY, -25, 25), .5, 8);
                quick = true;
                queue();
            }, { signal });
        }
    }

    let latest = 0;
    const isStale = token => token !== latest || host._generation !== generation;

    const render = async initial => {
        let token = ++latest;
        if (parsed.textures.length) {
            let result = await loadTextures();
            if (isStale(token) || (initial && renders.has(id))) return;
            textures = result;
        }
        try {
            let drawing = generateShaders({ ...parsed, textures, width, height, transfer: content || filter, live: () => props }, host.seed, () => warn('WebGL lost'));
            await drawing.ready;
            if (isStale(token) || (initial && renders.has(id))) return drawing.dispose();
            await tick(drawing);
        } catch (err) {
            warn(err.message);
            renders.set(id, { dispose() {} });
        }
    }

    const watch = () => {
        let timer, observer = new ResizeObserver(() => {
            clearTimeout(timer);
            timer = setTimeout(() => {
                if (host.observers.get(id) !== observer) return;
                let size = measure();
                if (size.width === width && size.height === height) return;
                ({ width, height } = size);
                if (renders.get(id).animated) {
                    let token = ++latest;
                    loadTextures().then(result => {
                        if (!isStale(token)) textures = result;
                    });
                    redraw();
                } else {
                    render();
                }
            }, 100);
        });
        observer.observe(element);
        host.observers.set(id, observer);
    }

    await render(true);
}
