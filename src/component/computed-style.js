import { removeParens } from '../lib/type.js';

export function getVariable(element, name, pseudo) {
    return removeParens(getComputedStyle(element, pseudo).getPropertyValue(name).trim());
}

export function getAllVariables(element) {
    if (typeof getComputedStyle === 'undefined') {
        return '';
    }
    let styles = getComputedStyle(element);
    return [...styles].filter(prop => prop.startsWith('--')).map(prop => prop + ':' + styles.getPropertyValue(prop)).join(';');
}

export function getRgbaColor(root, value, space = 'srgb') {
    let element = root.querySelector('style') || root.appendChild(document.createElement('style'));
    if (/var\(/i.test(value)) {
        element.style.setProperty('--cssd-color', value);
        value = getVariable(element, '--cssd-color');
    }
    if (!CSS.supports('color', value)) {
        return null;
    }
    element.style.color = `color-mix(in ${space}, ${value} 100%, transparent)`;
    let rgba = getComputedStyle(element).color.match(/-?[\d.]+(e-?\d+)?/gi);
    if (!rgba) return null;
    let [r, g, b, a = 1] = rgba.map(Number);
    return [r, g, b, a];
}
