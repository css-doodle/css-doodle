const steps = new Set();
let frame = 0;

function run(now) {
    frame = requestAnimationFrame(run);
    let after = [];
    for (let step of steps) {
        try {
            after.push(step(now));
        } catch (e) {
            steps.delete(step);
            reportError(e);
        }
    }
    after.forEach(fn => fn?.());
    if (!steps.size) {
        cancelAnimationFrame(frame);
        frame = 0;
    }
}

export default function createAnimationFrame(fn, time) {
    let last = 0;
    let cancelled = false;

    const step = now => {
        let after = last ? fn(time += now - last) : null;
        last = now;
        return after;
    };

    const start = () => {
        steps.add(step);
        frame ||= requestAnimationFrame(run);
    };

    start();

    return {
        pause() {
            if (steps.delete(step)) last = 0;
        },
        resume() {
            if (!cancelled && !steps.has(step)) start();
        },
        seek(t) {
            fn(time = t)?.();
        },
        cancel() {
            cancelled = true;
            steps.delete(step);
        }
    };
}
