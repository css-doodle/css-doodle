import { u, U, sinceMidnight, umousex, umousey, uwidth, uheight } from '../core/uniforms.js';

export function bindUniforms(host, { mouse, size }) {
    if (host._uframe !== host.frame) {
        unbindUniforms(host);
        host._uframe = host.frame;
    }
    toggle(host, '_umouse', mouse, trackMouse);
    toggle(host, '_usize', size, trackSize);
}

export function syncUTime(host) {
    if (!host.compiled?.uniforms.time) return;
    let frames = host._hosts?.length ? host._hosts : [host];
    for (let animation of frames.flatMap(el => el.getAnimations?.() ?? [])) {
        if (animation.animationName === U) {
            animation.effect.updateTiming({ delay: 0 });
            animation.currentTime = sinceMidnight();
        } else if (animation.animationName === u) {
            animation.currentTime = host.clockNow();
        }
    }
}

export function unbindUniforms(host) {
    toggle(host, '_umouse');
    toggle(host, '_usize');
}

function toggle(host, key, on, track) {
    if (on) host[key] ||= track(host, host._uframe);
    else host[key] = host[key]?.();
}

function trackMouse(host, frame) {
    let move = e => {
        let box = host._cells && e.currentTarget?.getBoundingClientRect();
        host.vars.setProperty(umousex, box ? e.clientX - box.left : e.offsetX);
        host.vars.setProperty(umousey, box ? e.clientY - box.top : e.offsetY);
    };
    frame.addEventListener('pointerenter', move);
    frame.addEventListener('pointermove', move);
    move({ offsetX: 0, offsetY: 0 });
    return () => {
        host.vars.removeProperty(umousex);
        host.vars.removeProperty(umousey);
        frame.removeEventListener('pointerenter', move);
        frame.removeEventListener('pointermove', move);
    };
}

function trackSize(host, frame) {
    let observer = new ResizeObserver(() => {
        let box = frame.getBoundingClientRect();
        host.vars.setProperty(uwidth, box.width);
        host.vars.setProperty(uheight, box.height);
    });
    observer.observe(frame);
    return () => {
        host.vars.removeProperty(uwidth);
        host.vars.removeProperty(uheight);
        observer.disconnect();
    };
}
