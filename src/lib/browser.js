export function isSafari() {
    return /^Apple/.test(navigator.vendor);
}

export function drawInto(canvas, image, rect = []) {
    let paper = canvas.getContext('2d'), { width, height } = canvas;
    paper.clearRect(0, 0, width, height);
    paper.drawImage(image, ...rect, 0, 0, width, height);
    return canvas;
}

export function cacheImage(src) {
    let img = new Image();
    img.src = src;
}
