export function isSafari() {
    return /^((?!chrome|android).)*safari/i.test(navigator.userAgent);
}

export function drawInto(canvas, image) {
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
}

export function cacheImage(src) {
    let img = new Image();
    img.crossOrigin = '';
    img.src = src;
}
