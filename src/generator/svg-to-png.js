export default async function svgToPng(svg, width, height, scale) {
    let source = `data:image/svg+xml;utf8,${ encodeURIComponent(svg) }`;
    let img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = source;
    await img.decode();

    let dpr = scale === 1 ? devicePixelRatio : 1;
    let canvas = new OffscreenCanvas(width * dpr, height * dpr);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);

    let blob = canvas.width && canvas.height ? await canvas.convertToBlob() : null;
    return { blob, 'source': source };
}
