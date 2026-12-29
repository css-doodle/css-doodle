import { hash, lerp } from '../lib/math.js';
import { glsl } from '../lib/tagged-template.js';

const DEFAULT_VERTEX_SHADER = glsl`#version 300 es
    in vec4 position;
    void main() {
        gl_Position = position;
    }
`;

const SCREEN_QUAD_VERTICES = new Float32Array([
    -1, -1, 1, -1, -1, 1, 1, 1
]);

const MAX_TEXTURE_SIZE = 4096;
const BAND_PIXELS = 1 << 20;
const BAND_MS = 400;
export const MAX_SLOTS = 1024;

let painting = Promise.resolve();

function checkProgram(gl, entry, textures) {
    const { program } = entry;
    if (entry.shaders) {
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) entry.error = shaderError(entry.shaders.map(shader => gl.getShaderInfoLog(shader)).join(''));
        entry.shaders.forEach(shader => gl.deleteShader(shader));
        entry.shaders = null;
    }
    if (entry.error) throw entry.error;
    gl.useProgram(program);
    textures.forEach((n, i) => gl.uniform1i(gl.getUniformLocation(program, n.name), i));
    ['fit', 'hit', , 'dark'].forEach((name, i) => gl.uniform1i(gl.getUniformLocation(program, 'u_' + name), 15 - i));
    gl.uniform1iv(gl.getUniformLocation(program, 'u_state'), [11, 10, 9, 8]);
    const block = gl.getUniformBlockIndex(program, 'u_seeded');
    if (block !== gl.INVALID_INDEX) gl.uniformBlockBinding(program, block, 1);
    entry.uniforms = Object.fromEntries(['resolution', 'seed', 'time', 'drag', 'px', 'mouse', 'slot', 'vary', 'var', 'light', 'age']
        .map(name => [name, gl.getUniformLocation(program, 'u_' + name)]));
}

function fence(gl) {
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    return sync;
}

// The GLSL rand(vec2(x, y) * vec2(0.7548, 0.5698)), with the multiply-adds fused as the GPU does
function rand(x, y, seed) {
    const f = Math.fround, fma = (a, b, c) => f(a * b + c), fract = v => f(v - Math.floor(v)), k = f(33.33), s = f(f(seed) * 71);
    const p = fma(x, f(0.7548), s), q = fma(y, f(0.5698), s);
    let a = fract(f(p * f(0.1031))), b = fract(f(q * f(0.1030))), c = fract(f(p * f(0.0973)));
    const d = fma(c, f(a + k), fma(b, f(c + k), f(a * f(b + k))));
    a = f(a + d), b = f(b + d), c = f(c + d);
    return fract(f(f(a + b) * c));
}

async function finish(surface, sync) {
    const { gl } = surface;
    while (!surface.disposed && gl.getSyncParameter(sync, gl.SYNC_STATUS) !== gl.SIGNALED) {
        await new Promise(resolve => setTimeout(resolve, 4));
    }
    gl.deleteSync(sync);
}

async function settle(surface, entry, warm, textures) {
    const { gl, parallel } = surface;
    gl.flush();
    while (!surface.disposed && (surface.painter || parallel && !gl.getProgramParameter(entry.program, parallel.COMPLETION_STATUS_KHR))) {
        await new Promise(resolve => setTimeout(resolve, 4));
    }
    if (surface.disposed) return;
    checkProgram(gl, entry, textures);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, 1, 1);
    warm();
    gl.disable(gl.SCISSOR_TEST);
    await finish(surface, fence(gl));
}

export function shaderError(log) {
    let token = log.match(/ERROR:.*?'(.+?)'/)?.[1];
    return new Error(token ? `invalid ${token}` : 'shader failed');
}

export function generateFragment(fragment, textures) {
    return [
        '#version 300 es',
        'precision highp float;',
        'layout(location = 0) out vec4 FragColor;',
        'uniform vec2 u_resolution;',
        'uniform float u_time;',
        'uniform vec2 u_seed;',
        'uniform vec2 u_slot;',
        '#define gl_FragCoord (gl_FragCoord - vec4(u_slot, 0.0, 0.0))',
        ...textures.map(t => `uniform highp sampler2D ${t.name};`),
        fragment,
    ].join('\n');
}

function loadTexture(gl, { name, value: image }, i) {
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    if (name === 'source') {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    uploadTexture(gl, image);
    return texture;
}

function uploadTexture(gl, image) {
    if (!image) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        return;
    }

    if (image.data instanceof Float32Array) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, image.width, image.height, 0, gl.RED, gl.FLOAT, image.data);
        return;
    }

    let src = image;
    if (image.width > MAX_TEXTURE_SIZE || image.height > MAX_TEXTURE_SIZE) {
        const scale = Math.min(MAX_TEXTURE_SIZE / image.width, MAX_TEXTURE_SIZE / image.height);
        src = new OffscreenCanvas(image.width * scale, image.height * scale);
        src.getContext('2d').drawImage(image, 0, 0, src.width, src.height);
    }

    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
}

const MAX_SURFACES = 8;
const surfaces = new Map();
let sweeper = null;

function createSurface(key, width, height, kind) {
    const offscreen = kind === 't' || kind === 'a';
    const canvas = offscreen ? new OffscreenCanvas(width, height) : document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const gl = canvas.getContext('webgl2', {
        powerPreference: 'high-performance',
        antialias: false,
        premultipliedAlpha: !!kind,
        failIfMajorPerformanceCaveat: true,
        preserveDrawingBuffer: !offscreen
    });

    if (!gl) {
        throw new Error('no WebGL2');
    }

    gl.getExtension('EXT_color_buffer_float');
    const parallel = gl.getExtension('KHR_parallel_shader_compile');
    const surface = { canvas, gl, kind, parallel, users: new Set(), waiting: new Set(), programs: new Map(), disposed: false };
    surface.buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, surface.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, SCREEN_QUAD_VERTICES, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    canvas.addEventListener('webglcontextlost', () => {
        if (surface.disposed) return;
        surface.disposed = true;
        surfaces.delete(key);
        surface.users.forEach(drawing => drawing.onLost?.());
    });

    return surface;
}

function sweep() {
    clearTimeout(sweeper);
    sweeper = null;
    for (const [key, surface] of surfaces) {
        if (!surface.users.size) {
            surfaces.delete(key);
            surface.disposed = true;
            surface.gl.deleteBuffer(surface.buffer);
            surface.gl.getExtension('WEBGL_lose_context')?.loseContext();
        }
        for (const [source, entry] of surface.programs) {
            if (!entry.users) {
                surface.programs.delete(source);
                entry.shaders?.forEach(shader => surface.gl.deleteShader(shader));
                surface.gl.deleteProgram(entry.program);
            }
        }
    }
}

function acquireProgram(surface, vertex, fragment, outputs) {
    const { gl } = surface, source = vertex + fragment;
    let entry = surface.programs.get(source);
    if (!entry) {
        const program = gl.createProgram();
        const shaders = [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]].map(([type, text]) => {
            const shader = gl.createShader(type);
            gl.shaderSource(shader, text);
            gl.compileShader(shader);
            gl.attachShader(program, shader);
            return shader;
        });
        gl.bindAttribLocation(program, 0, 'position');
        if (outputs) gl.transformFeedbackVaryings(program, outputs, gl.INTERLEAVED_ATTRIBS);
        gl.linkProgram(program);
        surface.programs.set(source, entry = { program, shaders, users: 0 });
    }
    entry.users++;
    return entry;
}

function acquireSurface(width, height, drawing, kind) {
    const key = width + 'x' + height + kind;
    let surface = surfaces.get(key);
    if (!surface) {
        if (surfaces.size >= MAX_SURFACES) {
            sweep();
        }
        const same = [...surfaces.values()].filter(s => s.kind === kind);
        if (surfaces.size >= MAX_SURFACES && same.length) {
            surface = same.reduce((a, b) => b.users.size < a.users.size ? b : a);
        } else {
            surface = createSurface(key, width, height, kind);
            surfaces.set(key, surface);
        }
    }
    surface.users.add(drawing);
    return surface;
}

function acquireSlot(width, height, drawing) {
    const w = width + (width & 1), h = height + (height & 1);
    for (let n = 0; ; n++) {
        let surface = surfaces.get('a' + n);
        if (!surface) {
            if (surfaces.size >= MAX_SURFACES) sweep();
            if (surfaces.size >= MAX_SURFACES) return;
            surfaces.set('a' + n, surface = createSurface('a' + n, width, height, 'a'));
            surface.slots = [];
            surface.row = { x: 0, y: 0, h: 0 };
        }
        const { slots, canvas, row } = surface;
        let slot = slots.find(s => !s.drawing && s.w >= w && s.h >= h);
        if (!slot) {
            const next = row.x + w > MAX_TEXTURE_SIZE ? { x: 0, y: row.y + row.h, h: 0 } : row;
            if (next.y + h > MAX_TEXTURE_SIZE) continue;
            Object.assign(row, next);
            slots.push(slot = { x: row.x, y: row.y, w, h });
            row.x += w;
            row.h = Math.max(row.h, h);
            if (canvas.width < row.x) canvas.width = row.x;
            if (canvas.height < row.y + h) canvas.height = row.y + h;
        }
        slot.drawing = drawing;
        surface.users.add(drawing);
        drawing.slot = slot;
        return surface;
    }
}

export default function drawShader(shaders, seed, onLost) {
    const dpr = devicePixelRatio;
    const { textures, points, transfer, marks, reaches, cells, split, table, state } = shaders;
    const kind = transfer ? 't' : points ? 'p' : '';
    const seeds = [hash(seed) / 1e16, hash(seed, 1) / 1e16];
    const vertex = shaders.vertex?.trim() || DEFAULT_VERTEX_SHADER;
    const fragment = generateFragment(shaders.fragment, textures);
    const stride = marks && marks.record.length * 16;
    const uploaded = [...textures];
    const raster = size => Math.min(size * dpr, MAX_TEXTURE_SIZE) | 0;
    const atlas = transfer && !state && raster(shaders.width) * raster(shaders.height) <= 3e6;

    let surface, gl, entries, program, textureList, uniforms, size, records, quads, passes, balls, seeded, depth, past = [], age, since, hand, still, shown;

    const drawing = { onLost, draw, paint, dispose, idle, atlas };

    function setup(width, height, kept) {
        size = { width, height };
        surface = kept || atlas && acquireSlot(width, height, drawing) || acquireSurface(width, height, drawing, kind);
        gl = surface.gl;
        entries = [acquireProgram(surface, vertex, fragment, marks?.record)];
        program = entries[0].program;
        drawing.canvas = surface.canvas;
        textureList = uploaded.map((t, i) => loadTexture(gl, t, i));
        uniforms = null;
        if (marks) {
            entries.push(acquireProgram(surface, marks.vertex, generateFragment(marks.fragment, [])));
            records = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, records);
            gl.bufferData(gl.ARRAY_BUFFER, (points + 3) * stride, gl.DYNAMIC_COPY);
            quads = gl.createVertexArray();
            gl.bindVertexArray(quads);
            for (let i = 0; i < 4 * marks.record.length; i++) {
                gl.enableVertexAttribArray(i);
                gl.vertexAttribPointer(i, 4, gl.FLOAT, false, stride, i * 16);
                gl.vertexAttribDivisor(i, 1);
            }
            gl.bindVertexArray(null);
            gl.bindBuffer(gl.ARRAY_BUFFER, surface.buffer);
        }
        if (table?.length) {
            const step = table.length > MAX_SLOTS ? 1 : 4, data = new Float32Array(Math.ceil(table.length * step / 4) * 4);
            table.forEach(([x, y], i) => data[i * step] = rand(x, y, seeds[0]));
            seeded = gl.createBuffer();
            gl.bindBuffer(gl.UNIFORM_BUFFER, seeded);
            gl.bufferData(gl.UNIFORM_BUFFER, data, gl.STATIC_DRAW);
        }
        if (split) {
            depth = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, depth);
            gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT32F, width || 1, height || 1);
            gl.depthFunc(gl.GEQUAL);
        }
        const layer = (unit, format, w, h, deep, sheets = []) => {
            const texture = gl.createTexture(), buffer = sheets[0]?.buffer || gl.createFramebuffer();
            gl.activeTexture(unit);
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            gl.texStorage2D(gl.TEXTURE_2D, 1, format, w || 1, h || 1);
            gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + sheets.length, gl.TEXTURE_2D, texture, 0);
            if (deep) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
            return { unit, texture, buffer };
        };
        let made;
        passes = [reaches, cells, ...split?.layers || []].filter(Boolean).map((spec, k) => {
            const i = split ? k : 0;
            const entry = acquireProgram(surface, i > 1 ? split.cards : DEFAULT_VERTEX_SHADER, i ? generateFragment(spec, textures) : spec.code || shaders.probe);
            entries.push(entry);
            if (i != 2) made = layer(gl.TEXTURE15 - k, [gl.RGBA32UI, gl.RGBA32F, , gl.RGBA8][i], spec.width || width, spec.height || height, i);
            return { i, spec, entry, ...made };
        });
        if (state) {
            entries.push(acquireProgram(surface, DEFAULT_VERTEX_SHADER, generateFragment(state.fragment, textures)));
            if (!kept) {
                age = -1;
                past = [0, 1].map(() => {
                    const sheets = [];
                    while (sheets.length < state.sheets) sheets.push(layer(gl.TEXTURE15 - 4 - sheets.length, gl.RGBA32F, state.x, state.y, 0, sheets));
                    gl.drawBuffers(sheets.map((_, k) => gl.COLOR_ATTACHMENT0 + k));
                    return sheets;
                });
            }
        }
        if (reaches?.parts) {
            balls = gl.createBuffer();
            gl.bindBuffer(gl.UNIFORM_BUFFER, balls);
            gl.bufferData(gl.UNIFORM_BUFFER, reaches.parts * 16, gl.DYNAMIC_COPY);
        }
    }

    function bind() {
        try {
            entries.forEach(entry => checkProgram(gl, entry, textures));
        } catch (e) {
            dispose();
            throw e;
        }
        uniforms = entries[0].uniforms;
        drawing.animated = state && transfer || entries.some(entry => entry.uniforms.time);
        drawing.mouse = entries.some(entry => entry.uniforms.mouse);
        still = !entries.slice(0, -1).some(entry => entry.uniforms.time);
    }

    function teardown(kept) {
        textureList.forEach(texture => gl.deleteTexture(texture));
        entries.forEach(entry => entry.users--);
        gl.deleteBuffer(records);
        gl.deleteBuffer(balls);
        gl.deleteTexture(depth);
        gl.deleteVertexArray(quads);
        gl.deleteBuffer(seeded);
        for (const pass of kept ? passes : [...passes, ...past.flat()]) {
            gl.deleteTexture(pass.texture);
            gl.deleteFramebuffer(pass.buffer);
        }
        if (drawing.slot) {
            drawing.slot.drawing = null;
            drawing.slot = null;
        }
        if (!kept) surface.users.delete(drawing);
        sweeper ||= setTimeout(sweep, 1000);
        surface = null;
    }

    function blocks() {
        if (balls) gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, balls);
        if (seeded) gl.bindBufferBase(gl.UNIFORM_BUFFER, 1, seeded);
    }

    function capture(count) {
        gl.enable(gl.RASTERIZER_DISCARD);
        gl.bindBufferRange(gl.TRANSFORM_FEEDBACK_BUFFER, 0, records, stride, count * stride);
        gl.beginTransformFeedback(gl.POINTS);
        gl.drawArrays(gl.POINTS, 0, count);
        gl.endTransformFeedback();
        gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
        gl.disable(gl.RASTERIZER_DISCARD);
    }

    function draw(t, w, h, images, drag, pointer, scale, band) {
        if (!surface) return false;
        if (surface.painter && surface.painter !== drawing) {
            surface.waiting.add(drawing);
            return false;
        }
        if (surface.disposed || raster(w) !== size.width || raster(h) !== size.height) {
            const kept = state && !surface.disposed && surface;
            teardown(kept);
            setup(raster(w), raster(h), kept);
        }
        if (!uniforms) bind();
        const width = Math.ceil(size.width * scale);
        const height = Math.ceil(size.height * scale);

        images.forEach((n, i) => {
            gl.activeTexture(gl.TEXTURE0 + i);
            gl.bindTexture(gl.TEXTURE_2D, textureList[i]);
            if (n !== uploaded[i]) {
                uploadTexture(gl, n.value);
                uploaded[i] = n;
                shown = 0;
            }
        });
        const live = shaders.vars?.length ? shaders.live() : [], px = 1 / Math.min(w, h), mouse = pointer ? [pointer[0] / w, 1 - pointer[1] / h] : [.5, .5];
        const aim = (buffer, wide, high, x, y) => {
            gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
            gl.viewport(x, y, wide, high);
        };
        const hold = ({ unit, texture }) => {
            gl.activeTexture(unit);
            gl.bindTexture(gl.TEXTURE_2D, texture);
        };
        const feed = at => {
            gl.uniform2f(at.resolution, width, height);
            gl.uniform2f(at.mouse, mouse[0] * width, mouse[1] * height);
            gl.uniform1f(at.px, px);
            gl.uniform3fv(at.drag, drag);
            gl.uniform2fv(at.seed, seeds);
            gl.uniform1f(at.time, t * 0.001);
            gl.uniform1f(at.age, age - 1);
            if (at.vary) gl.uniform1fv(at.vary, shaders.values);
            if (at.var) gl.uniform1fv(at.var, live);
        };
        gl.disable(gl.SCISSOR_TEST);
        if (state || split) gl.disable(gl.BLEND);
        blocks();
        if (state) {
            if (!transfer) age = -1;
            let due = (t - since) * .06 | 0;
            if (age < 0 || due < 0 || due > 3) {
                due = age < 0 ? 1 : 3;
                since = t - due / .06 - 8;
            }
            const seen = [live, uniforms.mouse && mouse, drag, width, height].join();
            if (still && !due && seen === shown) return false;
            shown = seen;
            const { program, uniforms: at } = entries.at(-1);
            gl.useProgram(program);
            feed(at);
            if (age < 0) {
                aim(past[1][0].buffer);
                gl.clear(gl.COLOR_BUFFER_BIT);
            }
            const { steps } = state, from = age > 0 && hand || mouse;
            for (let i = age < 0 ? 0 : 1; i <= due * steps; i++, age++) {
                hand = mouse.map((v, j) => lerp(i / due / steps, from[j], v));
                aim(past[age + 1 & 1][0].buffer, state.x, state.y);
                past[age & 1].forEach(hold);
                gl.uniform1f(at.age, age);
                gl.uniform1f(at.time, Math.max(since + (i / steps + .5) / .06, 0) * .001);
                gl.uniform2f(at.mouse, hand[0] * width, hand[1] * height);
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            }
            since += due / .06;
            hand = pointer && hand;
            past[age & 1].forEach(hold);
        }
        if (split) gl.enable(gl.DEPTH_TEST);
        for (const pass of passes) {
            const { spec, i, entry: { program, uniforms } } = pass, { timed } = i ? reaches : spec, at = timed ? t : 0, read = [live, width].join();
            if (state && timed || pass.t !== at || pass.read !== read) {
                aim(pass.buffer, spec.width || width, spec === reaches && !split && pass.read === read ? 1 : spec.height || height);
                pass.t = at;
                pass.read = read;
                gl.useProgram(program);
                feed(uniforms);
                if (i & 1) {
                    gl.depthMask(i < 2);
                    gl.clearBufferfv(gl.COLOR, 0, [1, 1, 1, 1.5]);
                    gl.clearBufferfv(gl.DEPTH, 0, [0]);
                }
                if (i > 2) {
                    gl.enable(gl.BLEND);
                    gl.blendEquation(gl.MIN);
                }
                for (const light of i > 2 ? split.lights : [-1]) {
                    gl.uniform1i(uniforms.light, light);
                    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, i > 1 ? split.count : 1);
                }
                if (spec.parts) {
                    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, balls);
                    gl.readPixels(reaches.width - reaches.parts, 0, reaches.parts, 1, gl.RGBA_INTEGER, gl.UNSIGNED_INT, 0);
                    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
                }
            }
            hold(pass);
        }

        if (split) {
            gl.disable(gl.DEPTH_TEST);
            gl.blendEquation(gl.FUNC_ADD);
        }
        if (surface.kind) gl.enable(gl.BLEND);
        else gl.disable(gl.BLEND);

        const { canvas } = surface, { x, y } = drawing.slot || { x: 0, y: 0 }, [from, rows] = band || [0, height];
        if (!drawing.slot && (canvas.width !== width || canvas.height !== height)) {
            canvas.width = width;
            canvas.height = height;
        }
        drawing.rect = [x, canvas.height - y - height, width, height];
        aim(null, width, height, x, y);
        gl.scissor(x, y + from, width, rows);
        gl.enable(gl.SCISSOR_TEST);
        gl.useProgram(program);
        gl.uniform2f(uniforms.slot, x, y);
        gl.clear(gl.COLOR_BUFFER_BIT);
        feed(uniforms);
        if (!marks) {
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            return true;
        }
        capture(points);
        gl.useProgram(entries[1].program);
        gl.uniform2f(entries[1].uniforms.resolution, width, height);
        gl.bindVertexArray(quads);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, points);
        gl.bindVertexArray(null);
        return true;
    }

    function paint(w, h, images, read) {
        const turn = painting.then(async () => {
            const own = surface, rows = raster(h);
            if (!own || !rows || !raster(w)) return;
            let step = marks || split || state || rows * raster(w) < BAND_PIXELS ? rows : 32, last;
            own.painter = drawing;
            try {
                for (let from = 0, band; from < rows; from += band) {
                    band = Math.min(step, rows - from);
                    draw(0, w, h, images, [0, 0, 1], undefined, 1, band < rows && [from, band]);
                    if (band === rows) break;
                    const sync = fence(gl);
                    if (last) {
                        await finish(own, last.sync);
                        if (surface !== own || own.disposed) return gl.deleteSync(sync);
                        step = Math.max(8, Math.round(last.band * BAND_MS / Math.max(performance.now() - last.time, 1)));
                    }
                    last = { sync, band, time: performance.now() };
                }
                if (last) await finish(own, last.sync);
                if (surface === own && !own.disposed) return read();
            } finally {
                own.painter = null;
                for (const user of own.waiting) user.redraw?.();
                own.waiting.clear();
            }
        });
        painting = turn.catch(() => {});
        return turn;
    }

    function idle() {
        return surface && finish(surface, fence(gl));
    }

    function dispose() {
        if (surface) {
            teardown();
        }
    }

    setup(raster(shaders.width), raster(shaders.height));
    const first = surface;
    const warm = i => {
        if (surface !== first) return;
        gl.bindFramebuffer(gl.FRAMEBUFFER, passes[i - 1]?.buffer);
        if (marks && !i) return capture(1);
        blocks();
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    drawing.ready = Promise.all(entries.map((entry, i) => entry.ready ||= settle(surface, entry, () => warm(i), textures))).then(() => surface && !surface.disposed && !uniforms && bind(), e => {
        dispose();
        throw e;
    });
    return drawing;
}
