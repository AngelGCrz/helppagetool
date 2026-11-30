import { adapterError } from 'virtual:info-editor/adapter';

const API = '/__info-editor/api';
const STATE_INFO = 'GAMESTATE_INFO';
const BASE_LANG = 'eng';
const PANEL_WIDTH = 420;
const PANEL_MIN_WIDTH = 300;
const PANEL_MIN_WIDTH_COMPACT = 240;

const params = new URLSearchParams(location.search);
const lang = params.get('lang') || BASE_LANG;

const S = {
    meta: null,
    layer: null,
    models: {},     // key ('game', 'jackpot') -> json editado
    saved: {},      // key -> json guardado (string) para saber si hay cambios
    base: {},       // key -> json del idioma base, para comparar
    keyToId: {},    // key -> id del archivo ('info', 'jackpot')
    undo: [],
    redo: [],
    lastCommit: { key: null, time: 0 },
    pageIndex: -1,
    selection: null,  // path del nodo seleccionado
    clipboard: null,  // { type: 'list', list, value } | { type: 'lines', lines }: lo copiado/cortado
    pagesOpen: false, // lista de páginas desplegada
    dialog: null,     // <dialog> abierto, si hay
    hoverKey: null,   // última marca de hover aplicada a las tarjetas
    searchResults: [],
    searchActive: 0,
    hover: null,
    tagged: [],       // [{ obj, path }] objetos arrastrables del render actual
    warnings: [],
    capacity: null,   // { id: path de los renglones de la página actual, value: renglones que caben }
    moveMode: storage('moveMode', true),
    // Sin preferencia guardada: compacto en pantallas de menos de 1280 px.
    compact: storage('compact', window.innerWidth < 1280),
    open: storage('open', true),
    infoVisible: false,
    savedFiles: new Set(),  // archivos guardados en esta sesión, para el aviso al cerrar
    closed: false,
    inline: null,     // editor de texto abierto sobre el juego (ver openInline)
    lastDown: null,   // { path, time } del último pointerdown en el juego, para detectar doble clic
};

const els = {};

// ---------- utilidades ----------

function storage(key, fallback, value) {
    const name = 'info-editor:' + key;

    try {
        if (value !== undefined) {
            localStorage.setItem(name, JSON.stringify(value));
            return value;
        }

        const stored = localStorage.getItem(name);
        return stored === null ? fallback : JSON.parse(stored);
    } catch {
        return value !== undefined ? value : fallback;
    }
}

function h(tag, attrs = {}, ...children) {
    const el = document.createElement(tag);

    for (const [key, value] of Object.entries(attrs)) {
        if (value === undefined || value === null || value === false) {
            continue;
        }

        if (key.startsWith('on')) {
            el.addEventListener(key.slice(2), value);
        } else if (key === 'class') {
            el.className = value;
        } else if (key === 'value') {
            el.value = value;
        } else {
            el.setAttribute(key, value === true ? '' : value);
        }
    }

    for (const child of children.flat()) {
        if (child !== null && child !== undefined && child !== false) {
            el.append(child instanceof Node ? child : String(child));
        }
    }

    return el;
}

const ICONS = {
    undo: ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
    redo: ['m15 14 5-5-5-5', 'M20 9H9.5a5.5 5.5 0 0 0 0 11H13'],
    reload: ['M21 12a9 9 0 1 1-3-6.7L21 8', 'M21 3v5h-5'],
    reset: ['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5'],
    move: ['M12 2v20', 'M2 12h20', 'm9 5 3-3 3 3', 'm9 19 3 3 3-3', 'm5 9-3 3 3 3', 'm19 9 3 3-3 3'],
    eye: ['M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z'],
    power: ['M12 2v10', 'M18.4 6.6a9 9 0 1 1-12.8 0'],
    save: ['M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z', 'M7 3v5h8', 'M7 21v-7h10v7'],
    pencil: ['M12 20h9', 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z'],
    left: ['m15 18-6-6 6-6'],
    right: ['m9 18 6-6-6-6'],
    down: ['m6 9 6 6 6-6'],
    search: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z', 'm21 21-4.3-4.3'],
    fold: ['m7 20 5-5 5 5', 'm7 4 5 5 5-5'],
    compact: ['M4 5h16', 'M4 10h16', 'M4 15h16', 'M4 20h16'],
    help: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3', 'M12 17h.01'],
};

function icon(name) {
    const span = document.createElement('span');
    span.className = 'ie-icon';
    span.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" '
        + 'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
        + ICONS[name].map((d) => `<path d="${d}"/>`).join('') + '</svg>';
    return span;
}

const getAt = (obj, path) => path.reduce((node, key) => (node == null ? undefined : node[key]), obj);

// Valor de `path` tal como está en disco (último guardado), para marcar campos modificados.
const savedCache = {};

function savedValue(path) {
    const key = path[0];
    const text = S.saved[key];

    if (text === undefined) {
        return undefined;
    }

    if (!savedCache[key] || savedCache[key].text !== text) {
        savedCache[key] = { text, data: { [key]: JSON.parse(text) } };
    }

    return getAt(savedCache[key].data, path);
}

const isChanged = (path) => JSON.stringify(getAt(S.models, path)) !== JSON.stringify(savedValue(path));

function setAt(obj, path, value) {
    let node = obj;

    for (let i = 0; i < path.length - 1; i++) {
        if (node[path[i]] == null || typeof node[path[i]] !== 'object') {
            node[path[i]] = typeof path[i + 1] === 'number' ? [] : {};
        }

        node = node[path[i]];
    }

    const last = path[path.length - 1];

    if (value === undefined) {
        Array.isArray(node) ? node.splice(last, 1) : delete node[last];
    } else {
        node[last] = value;
    }
}

const samePath = (a, b) => !!a && !!b && a.length === b.length && a.every((key, i) => key === b[i]);
const startsWith = (path, prefix) => !!path && prefix.every((key, i) => path[i] === key);

function parseOffset(value) {
    const [x, y] = String(value || '0,0').split(',').map((n) => parseFloat(n) || 0);
    return { x, y };
}

const formatOffset = (x, y) => `${Math.round(x)},${Math.round(y)}`;

function annotate(node, path) {
    if (!node || typeof node !== 'object') {
        return;
    }

    Object.defineProperty(node, '__path', { value: path, enumerable: false, configurable: true });

    for (const key of Object.keys(node)) {
        annotate(node[key], [...path, Array.isArray(node) ? Number(key) : key]);
    }
}

async function api(route, init) {
    const res = await fetch(API + route, init);
    const text = await res.text();

    if (!res.ok) {
        let message = text;

        try {
            message = JSON.parse(text).error;
        } catch { /* texto plano */ }

        throw new Error(message || res.statusText);
    }

    return text;
}

function rgbToHex(color) {
    const value = String(color || '').trim();

    if (/^#[0-9a-f]{6}$/i.test(value)) {
        return value;
    }

    const match = value.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);

    if (!match) {
        return '#ffffff';
    }

    return '#' + match.slice(1, 4).map((n) => Number(n).toString(16).padStart(2, '0')).join('');
}

function hexToSameFormat(hex, previous) {
    if (previous && /^#/.test(previous)) {
        return hex;
    }

    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    return `rgb(${r},${g},${b})`;
}

// ---------- estado / historial ----------

const snapshot = () => JSON.stringify(S.models);
const isDirtyKey = (key) => JSON.stringify(S.models[key]) !== S.saved[key];
const isDirty = () => Object.keys(S.models).some(isDirtyKey);

function commit(key, mutate, { render = false } = {}) {
    const now = Date.now();

    if (S.lastCommit.key !== key || now - S.lastCommit.time > 1200) {
        S.undo.push(snapshot());

        if (S.undo.length > 200) {
            S.undo.shift();
        }

        S.redo = [];
    }

    S.lastCommit = { key, time: now };
    mutate();
    updateHeader();
    schedulePreview();

    if (render) {
        renderPanel();
    }
}

function restore(snap) {
    S.models = JSON.parse(snap);
    S.lastCommit = { key: null, time: 0 };
    preview();
    renderPanel();
    updateHeader();
}

function undo() {
    if (S.undo.length) {
        S.redo.push(snapshot());
        restore(S.undo.pop());
    }
}

function redo() {
    if (S.redo.length) {
        S.undo.push(snapshot());
        restore(S.redo.pop());
    }
}

// ---------- archivos ----------

async function loadKey(key) {
    const id = S.keyToId[key];
    const text = await api(`/file?lang=${lang}&file=${id}`);
    S.models[key] = JSON.parse(text);
    S.saved[key] = JSON.stringify(S.models[key]);
}

async function loadAll() {
    S.models = {};
    S.saved = {};

    for (const [id, file] of Object.entries(S.meta.files)) {
        S.keyToId[file.key] = id;

        if ((S.meta.available[lang] || []).includes(id)) {
            await loadKey(file.key);
        }

        if (lang !== BASE_LANG && (S.meta.available[BASE_LANG] || []).includes(id)) {
            S.base[file.key] = JSON.parse(await api(`/file?lang=${BASE_LANG}&file=${id}`));
        }
    }
}

async function save() {
    const dirty = Object.keys(S.models).filter(isDirtyKey);

    if (!dirty.length) {
        setStatus('Sin cambios por guardar');
        return true;
    }

    let ok = true;

    try {
        const saved = [];

        for (const key of dirty) {
            const text = JSON.stringify(S.models[key]);
            const result = JSON.parse(await api(`/file?lang=${lang}&file=${S.keyToId[key]}`, { method: 'PUT', body: text }));
            S.saved[key] = text;
            S.savedFiles.add(result.path);
            saved.push(result.path + (result.minimal ? '' : ' (reformateado completo)'));
        }

        const fullRewrite = saved.some((each) => each.endsWith('(reformateado completo)'));
        setStatus('Guardado: ' + saved.join(', '), fullRewrite ? 'warn' : 'ok');
    } catch (error) {
        setStatus('Error al guardar: ' + error.message, 'error');
        ok = false;
    }

    refreshFields();
    updateHeader();
    return ok;
}

// Guarda si hace falta, apaga el servidor del CLI y deja un aviso en la pestaña.
async function closeEditor() {
    if (isDirty()) {
        if (!(await resolvePending('Cerrar el editor', 'cerrar'))) {
            return;
        }
    } else {
        const choice = await dialog({
            title: 'Cerrar el editor',
            body: h('p', {}, 'Se apagará el servidor del juego. Para volver a editar hay que correr info-editor otra vez.'),
            actions: [CANCEL, { label: 'Cerrar editor', value: 'close', kind: 'danger', focus: true }],
        });

        if (choice !== 'close') {
            return;
        }
    }

    S.closed = true;

    try {
        await api('/shutdown', { method: 'POST' });
    } catch (error) {
        S.closed = false;
        setStatus('No se pudo cerrar el editor: ' + error.message, 'error');
        return;
    }

    const files = [...S.savedFiles];

    document.body.append(h('div', { class: 'ie-closed' },
        h('div', { class: 'ie-closed-box' },
            h('strong', {}, 'Info editor cerrado'),
            files.length
                ? h('p', {}, 'Guardaste cambios en:', h('br'), ...files.map((file) => h('code', {}, file)))
                : h('p', {}, 'No se guardaron cambios.'),
            h('p', { class: 'ie-muted' }, 'El servidor del juego se apagó. Ya puedes cerrar esta pestaña.'),
        ),
    ));

    window.close();
}

async function reloadFromDisk() {
    if (isDirty()) {
        const choice = await dialog({
            title: 'Recargar desde disco',
            body: (done) => [
                h('p', {}, changesSummary() + '. Al recargar se pierden.'),
                h('details', { class: 'ie-dialog-details' }, h('summary', {}, 'Ver cambios'), changesView(done)),
            ],
            actions: [CANCEL, { label: 'Descartar y recargar', value: 'reload', kind: 'danger' }],
        });

        if (choice !== 'reload') {
            return;
        }
    }

    await loadAll();
    S.undo = [];
    S.redo = [];
    preview();
    renderPanel();
    updateHeader();
    setStatus('Recargado desde disco');
}

// ---------- render en pixi ----------

let previewTimer = 0;

function schedulePreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(preview, 120);
}

function preview() {
    clearTimeout(previewTimer);

    if (!S.layer) {
        return;
    }

    const overrides = {};

    for (const key of Object.keys(S.models)) {
        const clone = structuredClone(S.models[key]);
        annotate(clone, [key]);
        overrides[key] = clone;
    }

    try {
        S.layer.rebuild(overrides);
    } catch (error) {
        console.error('[info-editor]', error);
        setStatus('Error al renderizar: ' + error.message, 'error');
        return;
    }

    bindInteractions();
    // El render nuevo trae el texto visible: ocultarlo ya, antes de que se pinte, si se está editando.
    positionInline();
    computeWarnings();
    renderWarnings();
    updateCapacity();
}

function bindInteractions() {
    const pages = new Set(S.layer.pages);
    S.tagged = [];

    const walk = (container) => {
        for (const child of container.children || []) {
            const path = child.__infoSource && child.__infoSource.__path;

            if (path && !pages.has(child)) {
                S.tagged.push({ obj: child, path });
                makeDraggable(child, path);
            }

            walk(child);
        }
    };

    walk(S.layer.canvas);
}

// Dónde se escribe el offset al mover un nodo y desde qué valor se parte.
function offsetTarget(path) {
    const node = getAt(S.models, path) || {};

    if (Array.isArray(node.lines)) {
        return {
            path: [...path, 'setting', 'offset'],
            base: (node.setting && node.setting.offset) || getAt(S.models, [path[0], 'rules', 'settings', 'items', 'offset']) || '0,0',
        };
    }

    const inheritsRules = path.includes('rules') && path.includes('titles');

    return {
        path: [...path, 'offset'],
        base: node.offset || (inheritsRules && getAt(S.models, [path[0], 'rules', 'settings', 'titles', 'offset'])) || '0,0',
    };
}

function moveNode(path, dx, dy, key) {
    const target = offsetTarget(path);
    const base = parseOffset(target.base);
    commit(key || 'move:' + path.join('.'), () => setAt(S.models, target.path, formatOffset(base.x + dx, base.y + dy)), { render: true });
}

function makeDraggable(obj, path) {
    obj.eventMode = 'static';
    obj.cursor = S.moveMode ? 'move' : 'pointer';

    obj.on('pointerover', () => { S.hover = path; });
    obj.on('pointerout', () => { if (samePath(S.hover, path)) S.hover = null; });
    obj.on('pointerdown', (event) => {
        event.stopPropagation();
        select(path);

        // Pixi no tiene dblclick: dos pointerdown seguidos sobre el mismo elemento.
        const now = Date.now();

        if (S.lastDown && samePath(S.lastDown.path, path) && now - S.lastDown.time < 400) {
            S.lastDown = null;
            const point = { x: event.global.x, y: event.global.y };
            // Después del evento: si no, el foco vuelve al canvas y el editor se cierra al abrirse.
            setTimeout(() => openInlineAt(obj, path, point), 0);
            return;
        }

        S.lastDown = { path, time: now };

        if (!S.moveMode) {
            return;
        }

        const parent = obj.parent;
        const start = parent.toLocal(event.global);
        const startPos = { x: obj.position.x, y: obj.position.y };
        const base = parseOffset(offsetTarget(path).base);
        let delta = { x: 0, y: 0 };

        const onMove = (moveEvent) => {
            const point = parent.toLocal(moveEvent.global);
            delta = { x: point.x - start.x, y: point.y - start.y };
            obj.position.set(startPos.x + delta.x, startPos.y + delta.y);
            setStatus(`offset: ${formatOffset(base.x + delta.x, base.y - delta.y)}`);
        };

        const onUp = () => {
            obj.off('globalpointermove', onMove);
            window.removeEventListener('pointerup', onUp, true);

            if (Math.abs(delta.x) >= 0.5 || Math.abs(delta.y) >= 0.5) {
                // En pixi la Y crece hacia abajo; en el json hacia arriba.
                moveNode(path, delta.x, -delta.y, 'drag:' + Date.now());
            }
        };

        obj.on('globalpointermove', onMove);
        window.addEventListener('pointerup', onUp, true);
    });
}

function isShown(obj) {
    for (let node = obj; node; node = node.parent) {
        if (!node.visible) {
            return false;
        }
    }

    return true;
}

function currentPage() {
    const page = S.layer && S.layer.pages[S.pageIndex];

    if (!page) {
        return null;
    }

    return { page, path: page.__infoSource && page.__infoSource.__path, type: page.config && page.config.type };
}

// Interlineado, offset y tamaño con que el engine dibuja los renglones de `path` (ver HelpPageItems._getItemsSetting).
function itemsLayout(path) {
    const setting = (getAt(S.models, path) || {}).setting || {};
    const rules = getAt(S.models, [path[0], 'rules', 'settings', 'items']) || {};
    const font = setting.font || {};
    const rulesFont = rules.font || {};

    return {
        gap: Number(setting.gap !== undefined ? setting.gap : rules.gap) || 30,
        offset: parseOffset(setting.offset !== undefined ? setting.offset : rules.offset),
        size: Number(font.size !== undefined ? font.size : rulesFont.size) || 26,
    };
}

// El pie del info: lo que el engine dibuja sobre la mitad inferior del fondo fuera de las páginas
// (botones de navegación y aviso de common). Los renglones no deberían llegar ahí.
function footerBounds(area) {
    const layer = S.layer;
    const skip = new Set([...layer.pages, ...Object.values(layer.backgrounds || {}), ...Object.values(layer.logos || {})]);
    const found = [];

    for (const obj of new Set([...layer.canvas.children, ...Object.values(layer.buttons || {})])) {
        if (!obj || skip.has(obj) || !obj.visible) {
            continue;
        }

        const b = obj.getBounds();

        if (b.width > 0 && b.height > 0 && b.y > area.y + area.height / 2) {
            found.push(b);
        }
    }

    return found;
}

// Las cajas de texto traen relleno: solo cuenta si se cruzan más de `inset` px.
const overlaps = (a, b, inset = 0) => a.x + inset < b.x + b.width && b.x < a.x + a.width - inset
    && a.y + inset < b.y + b.height && b.y < a.y + a.height - inset;

// Cuántos renglones caben entre el primero y `bottom`, medido sobre el render.
function measureCapacity(obj, path, bottom) {
    const { gap, offset, size } = itemsLayout(path);
    const first = obj.toGlobal({ x: 0, y: -offset.y }).y;
    const step = obj.toGlobal({ x: 0, y: -offset.y + gap }).y - first;

    if (!(step > 0)) {
        return null;
    }

    // Los renglones tienen anchor 0.5 en Y: medio alto de texto por debajo de su posición.
    const half = size * 0.6 * (step / gap);
    return Math.max(0, Math.floor((bottom - half - first) / step) + 1);
}

function computeWarnings() {
    S.warnings = [];
    S.capacity = null;
    const current = currentPage();

    if (!current || !current.path) {
        return;
    }

    const background = S.layer.backgrounds[current.type];

    if (!background) {
        return;
    }

    const area = background.getBounds();
    const margin = 2;
    const outside = (b) => b.x < area.x - margin || b.y < area.y - margin
        || b.x + b.width > area.x + area.width + margin || b.y + b.height > area.y + area.height + margin;

    for (const { obj, path } of S.tagged) {
        if (!startsWith(path, current.path)) {
            continue;
        }

        const node = getAt(S.models, path) || {};

        if (Array.isArray(node.lines)) {
            const footer = footerBounds(area);
            const bottom = Math.min(area.y + area.height, ...footer.map((b) => b.y));
            const capacity = measureCapacity(obj, path, bottom + margin);

            if (capacity !== null) {
                S.capacity = { id: path.join('.'), value: capacity };

                if (node.lines.length > capacity) {
                    const pagePath = path.slice(0, 4);
                    S.warnings.push({
                        path,
                        label: `Página llena: ${node.lines.length} renglones, caben ${capacity}`,
                        action: isRulesPage(pagePath) && path.length === 5 && capacity > 0
                            ? { label: 'Pasar a página nueva', title: 'Pasar los renglones que sobran a una página nueva después de esta', run: () => moveOverflow(pagePath, capacity, false) }
                            : null,
                    });
                }
            }

            const lineOf = renderedLines(node.lines, obj.children.length);
            const rowsLeft = Math.min(...obj.children.map((row) => row.getBounds().x));
            // Margen derecho igual al izquierdo (acotado) para que el texto partido no quede pegado al borde.
            const limit = area.x + area.width - Math.min(Math.max(rowsLeft - area.x, margin), area.width * 0.15);

            obj.children.forEach((row, i) => {
                const b = row.getBounds();
                const text = row.children.map((part) => part.text || '◆').join('').trim().slice(0, 40);
                const lineIndex = lineOf ? lineOf[i] : -1;
                const n = lineIndex >= 0 ? lineIndex + 1 : i + 1;

                if (outside(b)) {
                    let action = null;

                    if (lineIndex >= 0 && b.x + b.width > area.x + area.width + margin) {
                        const at = wrapIndex(node.lines[lineIndex], row, limit);

                        if (at > 0) {
                            action = { label: 'Partir', title: 'Partir el renglón en la última palabra que cabe y bajar el resto al renglón de debajo (como un Enter)', run: () => splitLine(path, lineIndex, at) };
                        }
                    }

                    S.warnings.push({ path, label: `Renglón ${n} se sale: "${text}"`, action });
                } else if (text && row.children.some((part) => footer.some((f) => overlaps(part.getBounds(), f, 4)))) {
                    S.warnings.push({ path, label: `Renglón ${n} tapa el pie (botones / aviso): "${text}"` });
                }
            });
        } else if (outside(obj.getBounds())) {
            S.warnings.push({ path, label: `Se sale de la página: ${node.text || node.path || node.src || path.join('.')}` });
        }
    }
}

// ---------- overlay de selección ----------

function screenRatio() {
    const canvas = document.getElementById('gameCanvas');

    if (!canvas) {
        return null;
    }

    const rect = canvas.getBoundingClientRect();
    const screenWidth = parseFloat(canvas.style.width) || rect.width;

    return { rect, ratio: rect.width / screenWidth };
}

function drawOverlay() {
    const view = screenRatio();
    const boxes = [];

    if (view && S.layer && S.layer.visible) {
        const current = currentPage();
        const warned = new Set(S.warnings.map((w) => w.path.join('.')));

        for (const { obj, path } of S.tagged) {
            if (!isShown(obj) || !current || !startsWith(path, current.path || [])) {
                continue;
            }

            const selected = samePath(path, S.selection);
            const hovered = samePath(path, S.hover);
            const warn = warned.has(path.join('.'));

            if (!selected && !hovered && !warn && !S.moveMode) {
                continue;
            }

            const b = obj.getBounds();
            boxes.push({
                x: view.rect.left + b.x * view.ratio,
                y: view.rect.top + b.y * view.ratio,
                w: b.width * view.ratio,
                h: b.height * view.ratio,
                cls: selected ? 'sel' : warn ? 'warn' : hovered ? 'hover' : 'faint',
            });
        }
    }

    while (els.overlay.children.length < boxes.length) {
        els.overlay.append(h('div'));
    }

    [...els.overlay.children].forEach((box, i) => {
        const data = boxes[i];
        box.style.display = data ? 'block' : 'none';

        if (data) {
            box.className = 'ie-box ie-box-' + data.cls;
            box.style.transform = `translate(${data.x}px, ${data.y}px)`;
            box.style.width = data.w + 'px';
            box.style.height = data.h + 'px';
        }
    });
}

function tick() {
    if (S.layer) {
        if (S.layer.pageId !== S.pageIndex) {
            S.pageIndex = S.layer.pageId;
            const current = currentPage();

            if (!current || !startsWith(S.selection, current.path || ['-'])) {
                S.selection = null;
            }

            computeWarnings();
            renderPanel();
        }

        if (S.layer.visible !== S.infoVisible) {
            S.infoVisible = S.layer.visible;
            updateHeader();
        }
    }

    // Y al revés: pasar el mouse por un elemento del juego marca su tarjeta en el panel.
    const hoverKey = S.hover ? S.hover.join('.') : '';

    if (hoverKey !== S.hoverKey && els.body) {
        S.hoverKey = hoverKey;
        els.body.querySelectorAll('.ie-card[data-path]').forEach((card) => card.classList.toggle('hov', card.dataset.path === hoverKey));
    }

    drawOverlay();
    positionInline();
    requestAnimationFrame(tick);
}

// ---------- traducción ----------

// Un texto se puede traducir si, sin los ##símbolos## ni números, todavía tiene palabras.
const hasWords = (text) => typeof text === 'string' && /\p{L}{2,}/u.test(text.replace(/##[^#]*##/g, ''));
const asText = (value) => (Array.isArray(value) ? value.join('\n') : value);

// Para comparar con el idioma base: ignora espacios sobrantes y mayúsculas
// (p. ej. "• Play up to 25 lines. " en eng vs "• Play up to 25 lines." pegado en otro idioma).
const sameText = (text) => (typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().toLowerCase() : text);

// true si el texto de `path` es idéntico al del idioma base (probablemente sin traducir).
function sameAsBase(path) {
    if (lang === BASE_LANG) {
        return false;
    }

    const value = asText(getAt(S.models, path));
    return hasWords(value) && sameText(value) === sameText(asText(baseValue(path)));
}

// ---------- alineación de páginas de reglas con el idioma base ----------
//
// Cada idioma puede partir las reglas en un número distinto de páginas, así que la página N de
// este idioma no siempre es la página N de eng. Se alinea por secciones: páginas seguidas con el
// mismo título. Al partir una página cambia el número de páginas, pero no el de secciones.

const pageTitleKey = (page) => sameText(String(asText(page && page.titles && page.titles[0] && page.titles[0].text) || ''));

function sectionsOf(pages) {
    const sections = [];

    pages.forEach((page, i) => {
        const title = pageTitleKey(page);
        const last = sections[sections.length - 1];

        if (last && last.title === title) {
            last.count++;
        } else {
            sections.push({ title, start: i, count: 1 });
        }
    });

    return sections;
}

// Elección manual de página de eng, por `${listPath}:${index}`. Se limpia al crear/borrar/mover páginas.
const baseChoice = {};

/**
 * Página de eng que corresponde a la página `index` de `listPath` ([key, 'rules', 'pages']).
 * how: 'page' (misma página), 'split' (aquí se partió en varias una sola página de eng),
 *      'section' (dentro de la misma sección, posición aproximada), 'manual' (elegida a mano)
 *      o 'guess' (no se pudo alinear; mismo número de página).
 */
function baseRulesMatch(listPath, index) {
    const mine = getAt(S.models, listPath) || [];
    const base = getAt(S.base, listPath) || [];

    if (lang === BASE_LANG || !base.length) {
        return null;
    }

    const choice = baseChoice[listPath.join('.') + ':' + index];
    const result = (page, how, section = null) => ({ page: Math.min(page, base.length - 1), how, section, total: base.length });

    if (choice !== undefined && choice < base.length) {
        return result(choice, 'manual');
    }

    if (mine.length === base.length) {
        return result(index, 'page');
    }

    const mySections = sectionsOf(mine);
    const baseSections = sectionsOf(base);

    if (mySections.length !== baseSections.length) {
        return result(index, 'guess');
    }

    const k = mySections.findIndex((s) => index >= s.start && index < s.start + s.count);
    const mySection = mySections[k];
    const baseSection = baseSections[k];
    const offset = index - mySection.start;

    if (mySection.count === baseSection.count) {
        return result(baseSection.start + offset, 'page', baseSection);
    }

    // En eng es una sola página que aquí se partió: todas corresponden a esa.
    if (baseSection.count === 1) {
        return { ...result(baseSection.start, 'split', baseSection), parts: mySection.count };
    }

    // Posición proporcional dentro de la sección (p. ej. 2.ª de 7 aquí ~ 2.ª de 6 en eng).
    return result(baseSection.start + Math.min(baseSection.count - 1, Math.floor(offset * baseSection.count / mySection.count)), 'section', baseSection);
}

// Ruta equivalente en el idioma base: igual, salvo que dentro de rules.pages se cambia el número de página.
function basePath(path) {
    if (path.length > 3 && path[1] === 'rules' && path[2] === 'pages' && typeof path[3] === 'number') {
        const match = baseRulesMatch(path.slice(0, 3), path[3]);
        return match ? [...path.slice(0, 3), match.page, ...path.slice(4)] : path;
    }

    return path;
}

const baseValue = (path) => getAt(S.base, basePath(path));

// Qué tan segura es la página de eng que se muestra para `path` (null si no es página de reglas).
function baseMatchFor(path) {
    return path.length > 3 && path[1] === 'rules' && path[2] === 'pages' && typeof path[3] === 'number'
        ? baseRulesMatch(path.slice(0, 3), path[3])
        : null;
}

// ---------- cambios sin guardar ----------

const PATH_NAMES = {
    payTables: 'Pagos', payLines: 'Líneas', rules: 'Reglas', pages: 'Página', titles: 'Título', images: 'Imagen',
    items: 'Renglones', lines: null, settings: 'Ajustes', setting: 'Ajustes', size: 'Tamaño', scale: 'Escala',
    offset: 'Offset', color: 'Color', stroke: 'Borde', align: 'Alinear', text: 'Texto', gap: 'Interlineado',
    font: 'Fuente', symbols: 'Símbolos',
};

function describePath(path) {
    const parts = [];

    for (const key of path.slice(1)) {
        if (typeof key === 'number') {
            parts.length ? (parts[parts.length - 1] += ' ' + (key + 1)) : parts.push(String(key + 1));
        } else if (PATH_NAMES[key] !== null) {
            parts.push(PATH_NAMES[key] || key);
        }
    }

    return parts.join(' › ');
}

const isStringArray = (value) => Array.isArray(value) && value.every((each) => typeof each === 'string');

// Lista de cambios {path, before, after}. Los renglones (arrays de texto) se comparan como un bloque.
function diffValues(before, after, path, out = []) {
    if (JSON.stringify(before) === JSON.stringify(after)) {
        return out;
    }

    const isObject = (value) => value !== null && typeof value === 'object';

    if (isStringArray(before) && isStringArray(after)) {
        out.push({ path, before, after, lines: true });
    } else if (isObject(before) && isObject(after) && Array.isArray(before) === Array.isArray(after)) {
        for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
            diffValues(before[key], after[key], [...path, Array.isArray(after) ? Number(key) : key], out);
        }
    } else {
        out.push({ path, before, after });
    }

    return out;
}

function pendingChanges() {
    return Object.keys(S.models).filter(isDirtyKey).map((key) => ({
        key,
        file: S.meta.files[S.keyToId[key]].path,
        changes: diffValues(JSON.parse(S.saved[key]), S.models[key], [key]),
    }));
}

function formatValue(value) {
    if (value === undefined) {
        return h('em', {}, '(heredado)');
    }

    const text = typeof value === 'string' ? `"${value}"` : JSON.stringify(value);
    return text.length > 120 ? text.slice(0, 117) + '…' : text;
}

// Diff por líneas (LCS): solo muestra las líneas quitadas y agregadas.
function linesDiff(before, after) {
    const n = before.length;
    const m = after.length;
    const lcs = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));

    for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
            lcs[i][j] = before[i] === after[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
        }
    }

    const rows = [];
    let i = 0;
    let j = 0;

    while (i < n || j < m) {
        if (i < n && j < m && before[i] === after[j]) {
            i++;
            j++;
        } else if (i < n && (j >= m || lcs[i + 1][j] >= lcs[i][j + 1])) {
            rows.push(h('div', { class: 'ie-del' }, '− ' + (before[i++] || '(línea vacía)')));
        } else {
            rows.push(h('div', { class: 'ie-add' }, '+ ' + (after[j++] || '(línea vacía)')));
        }
    }

    return h('div', { class: 'ie-lines-diff' }, rows);
}

// Lleva a la página y tarjeta del cambio.
// `after(card)` se llama con la tarjeta ya visible y seleccionada.
function reveal(path, after) {
    if (!S.layer) {
        return;
    }

    const index = S.layer.pages.findIndex((page) => {
        const pagePath = page.__infoSource && page.__infoSource.__path;
        return pagePath && startsWith(path, pagePath);
    });

    const show = () => {
        const best = [...els.body.querySelectorAll('.ie-card[data-path]')]
            .map((card) => card.dataset.path.split('.'))
            .filter((cardPath) => cardPath.every((key, i) => String(path[i]) === key))
            .sort((a, b) => b.length - a.length)[0];

        if (best) {
            select(path.slice(0, best.length));

            if (after) {
                after(els.body.querySelector(`.ie-card[data-path="${CSS.escape(best.join('.'))}"]`));
            }
        }
    };

    if (index >= 0 && index !== S.pageIndex) {
        goToPage(index);
        // tick() redibuja el panel en el siguiente frame al detectar el cambio de página.
        requestAnimationFrame(() => requestAnimationFrame(show));
    } else {
        show();
    }
}

function changesView(done) {
    return h('div', { class: 'ie-changes' }, pendingChanges().map(({ file, changes }) => h('section', { class: 'ie-changes-file' },
        h('div', { class: 'ie-changes-head' }, h('code', {}, file), h('span', { class: 'ie-muted' }, `${changes.length} cambio${changes.length === 1 ? '' : 's'}`)),
        changes.map((change) => h('div', {
            class: 'ie-change',
            role: 'button',
            tabindex: 0,
            title: 'Ir a este campo',
            onclick: () => { done(null); reveal(change.path); },
            onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); done(null); reveal(change.path); } },
        },
        h('div', { class: 'ie-change-path' }, describePath(change.path)),
        change.lines
            ? linesDiff(change.before, change.after)
            : h('div', { class: 'ie-change-values' }, h('span', { class: 'ie-del' }, formatValue(change.before)), icon('right'), h('span', { class: 'ie-add' }, formatValue(change.after))),
        )),
    )));
}

function changesSummary() {
    const files = pendingChanges();
    const total = files.reduce((sum, file) => sum + file.changes.length, 0);
    return `${total} cambio${total === 1 ? '' : 's'} sin guardar en ${files.map((file) => file.file).join(', ')}`;
}

// ---------- búsqueda ----------

const SEARCH_LIMIT = 60;

// Texto normalizado (sin mayúsculas ni acentos) + posición de cada carácter en el original,
// para resaltar la coincidencia en el texto real.
function fold(text) {
    let folded = '';
    const map = [];

    for (let i = 0; i < text.length; i++) {
        for (const ch of text[i].normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()) {
            folded += ch;
            map.push(i);
        }
    }

    map.push(text.length);
    return { folded, map };
}

function highlight(text, query) {
    const { folded, map } = fold(text);
    const needle = fold(query).folded;
    const at = needle ? folded.indexOf(needle) : -1;

    if (at < 0) {
        return null;
    }

    const start = map[at];
    const end = map[at + needle.length - 1] + 1;
    const from = Math.max(0, start - 30);
    const to = Math.min(text.length, end + 60);

    return h('span', {},
        (from > 0 ? '…' : '') + text.slice(from, start),
        h('mark', {}, text.slice(start, end)),
        text.slice(end, to) + (to < text.length ? '…' : ''));
}

// Todos los textos editables: títulos y renglones de cada página del info.
function searchEntries() {
    const entries = [];

    (S.layer ? S.layer.pages : []).forEach((page, index) => {
        const pagePath = page.__infoSource && page.__infoSource.__path;

        if (!pagePath) {
            return;
        }

        const node = getAt(S.models, pagePath) || {};
        const info = pageInfo(page);

        (node.titles || []).forEach((title, i) => {
            const text = asText(title && title.text);

            if (typeof text === 'string' && text) {
                entries.push({ index, info, path: [...pagePath, 'titles', i], text, where: `Título ${i + 1}` });
            }
        });

        const lines = node.items && node.items.lines;

        if (Array.isArray(lines)) {
            lines.forEach((line, i) => {
                if (line) {
                    entries.push({ index, info, path: [...pagePath, 'items'], line: i, text: line, where: `Renglón ${i + 1}` });
                }
            });
        }
    });

    return entries;
}

function setActiveResult(index) {
    const items = [...els.searchResults.querySelectorAll('.ie-search-item')];

    if (!items.length) {
        return;
    }

    S.searchActive = (index + items.length) % items.length;
    items.forEach((item, i) => item.classList.toggle('act', i === S.searchActive));
    items[S.searchActive].scrollIntoView({ block: 'nearest' });
}

function renderSearch() {
    const query = els.search.value.trim();
    S.searchResults = [];

    if (!query || !S.layer) {
        els.searchResults.hidden = true;
        return;
    }

    for (const entry of searchEntries()) {
        const snippet = highlight(entry.text, query);

        if (snippet) {
            S.searchResults.push({ ...entry, snippet });

            if (S.searchResults.length >= SEARCH_LIMIT) {
                break;
            }
        }
    }

    const count = S.searchResults.length;
    els.searchResults.hidden = false;
    els.searchResults.replaceChildren(
        h('div', { class: 'ie-search-count' }, count
            ? `${count}${count >= SEARCH_LIMIT ? '+' : ''} resultado${count === 1 ? '' : 's'} · ↑↓ para elegir, Enter para ir`
            : 'Sin resultados'),
        ...S.searchResults.map((result, i) => h('div', {
            class: 'ie-search-item',
            role: 'option',
            // pointerdown + preventDefault: no quita el foco del buscador antes de navegar.
            onpointerdown: (e) => { e.preventDefault(); goToResult(i); },
        },
        h('div', { class: 'ie-search-meta' },
            h('span', { class: 'ie-page-num' }, result.index + 1),
            h('span', { class: 'ie-chip' }, result.info.kind),
            h('span', {}, result.info.title),
            h('span', { class: 'ie-muted' }, '· ' + result.where)),
        h('div', { class: 'ie-search-text' }, result.snippet))),
    );
    setActiveResult(0);
}

function goToResult(index) {
    const result = S.searchResults[index];

    if (!result) {
        return;
    }

    els.searchResults.hidden = true;
    els.search.blur();

    reveal(result.path, (card) => {
        if (!card) {
            return;
        }

        if (result.line !== undefined) {
            // Selecciona el renglón encontrado dentro del textarea.
            const textarea = card.querySelector('.ie-lines');
            const lines = textarea.value.split('\n');
            const start = lines.slice(0, result.line).reduce((sum, line) => sum + line.length + 1, 0);
            textarea.focus();
            textarea.setSelectionRange(start, start + (lines[result.line] || '').length);
        } else {
            card.querySelector('textarea').focus();
        }

        card.scrollIntoView({ block: 'center' });
    });
}

function onSearchKey(event) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        setActiveResult(S.searchActive + (event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Enter') {
        event.preventDefault();
        goToResult(S.searchActive);
    } else if (event.key === 'Escape') {
        event.preventDefault();

        if (els.search.value) {
            els.search.value = '';
            renderSearch();
        } else {
            els.search.blur();
        }
    }
}

// ---------- arrastrar sobre la etiqueta (scrub) ----------

/**
 * Arrastrar sobre la etiqueta cambia el valor, como en Figma. Un clic sin arrastrar sigue
 * enfocando el campo. `apply(base, dx, dy)` recibe el desplazamiento en px ya multiplicado
 * por el modificador (Shift ×10, Alt ×0.1).
 */
function makeScrubbable(label, { start, apply }) {
    label.classList.add('ie-scrub');
    label.title = label.classList.contains('ie-xy-scrub') ? 'Arrastra para mover x,y (Shift ×10, Alt ×0.1)' : 'Arrastra para cambiar el valor (Shift ×10, Alt ×0.1)';

    label.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) {
            return;
        }

        const origin = { x: event.clientX, y: event.clientY };
        const base = start();
        let moved = false;

        label.setPointerCapture(event.pointerId);

        const onMove = (ev) => {
            const dx = ev.clientX - origin.x;
            const dy = ev.clientY - origin.y;

            if (!moved && Math.abs(dx) + Math.abs(dy) < 3) {
                return;
            }

            if (!moved) {
                moved = true;
                document.documentElement.classList.add('ie-scrubbing');
            }

            const mult = ev.shiftKey ? 10 : ev.altKey ? 0.1 : 1;
            apply(base, dx * mult, dy * mult);
        };

        const onUp = () => {
            label.removeEventListener('pointermove', onMove);
            label.removeEventListener('pointerup', onUp);
            label.removeEventListener('pointercancel', onUp);
            document.documentElement.classList.remove('ie-scrubbing');

            if (moved) {
                // Que soltar después de arrastrar no cuente como clic en la etiqueta.
                const stop = (e) => e.preventDefault();
                label.addEventListener('click', stop, { capture: true, once: true });
                setTimeout(() => label.removeEventListener('click', stop, { capture: true }), 0);
            }
        };

        label.addEventListener('pointermove', onMove);
        label.addEventListener('pointerup', onUp);
        label.addEventListener('pointercancel', onUp);
    });
}

// ---------- ayuda de atajos ----------

const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';

const SHORTCUTS = [
    ['General', [
        [[MOD, 'S'], 'Revisar cambios y guardar'],
        [[MOD, 'Z'], 'Deshacer (fuera de un campo; dentro, deshace el texto)'],
        [['⇧', MOD, 'Z'], 'Rehacer'],
        [['/'], 'Buscar texto en todas las páginas'],
        [['?'], 'Mostrar esta ayuda'],
        [['Esc'], 'Cerrar la lista de páginas, quitar la selección o limpiar la búsqueda'],
    ]],
    ['Búsqueda', [
        [['↑', '↓'], 'Elegir resultado'],
        [['Enter'], 'Ir al resultado'],
    ]],
    ['Editar en el juego', [
        ['Doble clic en un título o renglón', 'Editar ese texto encima del juego (también con el panel oculto)'],
        [['Enter'], 'Guardar el texto (con un elemento seleccionado: empezar a editarlo)'],
        [['⇧', 'Enter'], 'Salto de línea (en renglones: parte el renglón en dos y sangra la continuación)'],
        [['Tab'], 'Guardar y pasar al renglón siguiente (⇧Tab: anterior)'],
        [['Esc'], 'Cancelar la edición'],
        [['H'], 'Ocultar / mostrar el panel'],
    ]],
    ['Mover elementos', [
        [['←', '↑', '→', '↓'], 'Mover el elemento seleccionado 1 px'],
        [['⇧', 'flechas'], 'Mover de a 10 px'],
        [['Supr'], 'Borrar el título o imagen seleccionado, o vaciar los renglones (también ⌫)'],
        [[MOD, 'C'], 'Copiar el título, imagen o renglones seleccionados'],
        [[MOD, 'X'], 'Cortar lo seleccionado'],
        [[MOD, 'V'], 'Pegar en la página visible (después del elemento seleccionado)'],
        ['Arrastrar en el juego', 'Mover textos e imágenes (con «Mover» activo)'],
    ]],
    ['Campos', [
        ['Arrastrar la etiqueta', 'Cambiar el número (Offset: en x e y)'],
        [['⇧'], 'mientras arrastras: ×10'],
        [['Alt'], 'mientras arrastras: ×0.1'],
        ['Clic en el título de una tarjeta', 'Plegarla o desplegarla'],
    ]],
    ['Diálogos y panel', [
        [['Enter'], 'Botón resaltado'],
        [['Esc'], 'Cancelar'],
        ['Doble clic en el borde del panel', 'Volver al ancho por defecto'],
    ]],
];

function keys(combo) {
    if (typeof combo === 'string') {
        return h('span', { class: 'ie-muted' }, combo);
    }

    return h('span', {}, combo.flatMap((key, i) => [i ? ' ' : null, h('kbd', {}, key)]));
}

function showShortcuts() {
    dialog({
        title: 'Atajos de teclado',
        // Una sola tabla, con una fila de título por grupo, para que las columnas queden alineadas.
        body: h('table', { class: 'ie-shortcuts' }, h('tbody', {}, SHORTCUTS.flatMap(([group, rows]) => [
            h('tr', {}, h('th', { colspan: 2, class: 'ie-shortcuts-group' }, group)),
            ...rows.map(([combo, text]) => h('tr', {}, h('td', {}, keys(combo)), h('td', {}, text))),
        ]))),
        actions: [{ label: 'Cerrar', value: null, focus: true }],
    });
}

// ---------- diálogos ----------

/**
 * Diálogo modal propio (reemplaza a confirm()). Resuelve con el `value` de la acción elegida, o null
 * si se cancela con Esc. `body` puede ser una función que recibe `done` para cerrar desde adentro.
 */
function dialog({ title, body, actions }) {
    if (S.dialog) {
        return Promise.resolve(null);
    }

    return new Promise((resolve) => {
        const el = h('dialog', { class: 'ie-dialog ie-ui', 'aria-label': title });

        const done = (value) => {
            if (S.dialog !== el) {
                return;
            }

            S.dialog = null;
            el.close();
            el.remove();
            resolve(value);
        };

        el.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
        el.addEventListener('click', (e) => { if (e.target === el) done(null); });

        const buttons = actions.map((action) => h('button', {
            type: 'button',
            class: action.kind ? 'ie-' + action.kind : '',
            onclick: () => done(action.value),
        }, action.label));

        el.append(h('div', { class: 'ie-dialog-box' },
            h('h2', {}, title),
            h('div', { class: 'ie-dialog-body' }, typeof body === 'function' ? body(done) : body),
            h('div', { class: 'ie-dialog-actions' }, buttons),
        ));

        document.body.append(el);
        S.dialog = el;
        el.showModal();
        (buttons[actions.findIndex((action) => action.focus)] || buttons[buttons.length - 1]).focus();
    });
}

const CANCEL = { label: 'Cancelar', value: null };

async function reviewAndSave() {
    if (!isDirty()) {
        setStatus('Sin cambios por guardar');
        return true;
    }

    const choice = await dialog({
        title: 'Revisar cambios',
        body: (done) => [h('p', { class: 'ie-muted' }, 'Clic en un cambio para ir a ese campo.'), changesView(done)],
        actions: [CANCEL, { label: 'Guardar', value: 'save', kind: 'primary', focus: true }],
    });

    return choice === 'save' ? save() : false;
}

// Pregunta qué hacer con los cambios pendientes antes de una acción que los perdería.
// Devuelve true si se puede continuar (se guardó o se eligió descartar).
async function resolvePending(title, verb) {
    if (!isDirty()) {
        return true;
    }

    const choice = await dialog({
        title,
        body: (done) => [
            h('p', {}, changesSummary() + '.'),
            h('details', { class: 'ie-dialog-details' }, h('summary', {}, 'Ver cambios'), changesView(done)),
        ],
        actions: [
            CANCEL,
            { label: `Descartar y ${verb}`, value: 'discard', kind: 'danger' },
            { label: `Guardar y ${verb}`, value: 'save', kind: 'primary', focus: true },
        ],
    });

    if (choice === 'save') {
        return save();
    }

    return choice === 'discard';
}

// ---------- panel ----------

function setStatus(text, kind = '') {
    els.status.textContent = text;
    els.status.className = 'ie-status ' + kind;
}

// Solo cambia la marca de la tarjeta: redibujar el panel quitaría el foco del campo que se está por editar.
function select(path) {
    S.selection = path;
    const id = path ? path.join('.') : null;
    let found = null;

    els.body.querySelectorAll('.ie-card[data-path]').forEach((card) => {
        const on = card.dataset.path === id;
        card.classList.toggle('sel', on);
        found = on ? card : found;
    });

    if (found) {
        // Seleccionar desde el juego, la búsqueda o un cambio abre la tarjeta si estaba plegada.
        if (found.classList.contains('ie-collapsed')) {
            setCollapsed(found, false);
        }

        found.scrollIntoView({ block: 'nearest' });
    }
}

function refreshFields() {
    els.body.querySelectorAll('.ie-field').forEach((el) => el.__refresh && el.__refresh());
}

function goToPage(index) {
    if (!S.layer) {
        return;
    }

    S.layer.showPage(index);
}

function openInfo() {
    if (S.layer && !S.layer.visible) {
        S.layer.data.changeState(STATE_INFO);
    }
}

function setOpen(open) {
    S.open = storage('open', true, open);
    document.documentElement.classList.toggle('ie-open', open);
}

// ---------- barra mínima (panel oculto) ----------

function buildMini() {
    const m = {};
    m.save = h('button', { class: 'ie-primary', onclick: reviewAndSave }, icon('save'), h('span', { class: 'ie-btn-label' }, 'Guardar'));
    m.undo = h('button', { class: 'ie-icon-btn', title: 'Deshacer (⌘Z)', 'aria-label': 'Deshacer', onclick: undo }, icon('undo'));
    m.redo = h('button', { class: 'ie-icon-btn', title: 'Rehacer (⇧⌘Z)', 'aria-label': 'Rehacer', onclick: redo }, icon('redo'));
    m.move = h('button', { class: 'ie-icon-btn', title: 'Arrastrar textos e imágenes en el juego', 'aria-label': 'Mover', onclick: () => setMoveMode(!S.moveMode) }, icon('move'));
    m.warn = h('button', { class: 'ie-mini-warn', hidden: true, title: 'Ver avisos en el panel', onclick: () => setOpen(true) });
    els.miniParts = m;

    return h('div', { class: 'ie-mini ie-ui', role: 'toolbar', 'aria-label': 'Info editor' },
        h('button', { class: 'ie-mini-open', onclick: () => setOpen(true), title: 'Mostrar el panel (H)' }, icon('pencil'), 'Info'),
        m.warn,
        h('div', { class: 'ie-group ie-joined' }, m.undo, m.redo),
        m.move,
        m.save,
    );
}

function updateMini() {
    const m = els.miniParts;

    if (!m) {
        return;
    }

    const dirty = isDirty();
    m.save.disabled = !dirty;
    m.save.title = dirty ? 'Revisar cambios y guardar (⌘S)' : 'No hay cambios por guardar';
    m.undo.disabled = !S.undo.length;
    m.redo.disabled = !S.redo.length;
    m.move.classList.toggle('on', S.moveMode);
    m.move.setAttribute('aria-pressed', String(S.moveMode));
    m.warn.hidden = !S.warnings.length || !S.layer;
    m.warn.textContent = '⚠ ' + S.warnings.length;
    m.warn.title = S.warnings.map((w) => w.label).join('\n') + '\n\nClic: abrir el panel';
}

// ---------- edición de texto directo en el juego ----------

// Qué texto edita un elemento del juego: un renglón de `lines` o el `text` de un título.
function inlineTarget(path, lineIndex) {
    const node = getAt(S.models, path);

    if (node && Array.isArray(node.lines)) {
        return lineIndex >= 0 && lineIndex < node.lines.length ? { value: node.lines[lineIndex], line: lineIndex } : null;
    }

    if (node && (typeof node.text === 'string' || isStringArray(node.text))) {
        return { value: asText(node.text), line: -1, array: Array.isArray(node.text) };
    }

    return null;
}

// Renglón dibujado (hijo de `obj`) de la línea `lineIndex`, o null si el engine no la dibuja.
function rowOfLine(obj, path, lineIndex) {
    const lines = (getAt(S.models, path) || {}).lines || [];
    const lineOf = renderedLines(lines, obj.children.length);
    const rowIndex = lineOf ? lineOf.indexOf(lineIndex) : lineIndex;
    return obj.children[rowIndex] || null;
}

function openInlineAt(obj, path, point) {
    const node = getAt(S.models, path) || {};
    let lineIndex = -1;

    if (Array.isArray(node.lines)) {
        // El renglón más cercano en Y al punto donde se hizo doble clic.
        let best = Infinity;
        const lineOf = renderedLines(node.lines, obj.children.length);

        obj.children.forEach((row, i) => {
            const b = row.getBounds();
            const distance = Math.abs(b.y + b.height / 2 - point.y);

            if (distance < best) {
                best = distance;
                lineIndex = lineOf ? lineOf[i] : i;
            }
        });
    }

    const target = inlineTarget(path, lineIndex);
    const row = lineIndex >= 0 ? rowOfLine(obj, path, lineIndex) : null;
    openInline(path, lineIndex, target ? caretAt(target.value, row || obj, point, !!row) : null);
}

// Posición en el texto más cercana al punto del doble clic (aprox.: el ancho se reparte por carácter).
function caretAt(text, obj, point, isRow) {
    const b = obj.getBounds();

    if (isRow) {
        const segments = text.split(/(##[^#]+##)/g);

        if (segments.length === obj.children.length) {
            let offset = 0;

            for (let k = 0; k < segments.length; k++) {
                const part = obj.children[k].getBounds();

                if (point.x < part.x + part.width || k === segments.length - 1) {
                    const frac = Math.max(0, Math.min(1, (point.x - part.x) / (part.width || 1)));
                    // Un símbolo no se parte: el cursor va antes o después.
                    return offset + (segments[k].startsWith('##') ? (frac < 0.5 ? 0 : segments[k].length) : Math.round(segments[k].length * frac));
                }

                offset += segments[k].length;
            }
        }

        return Math.round(text.length * Math.max(0, Math.min(1, (point.x - b.x) / (b.width || 1))));
    }

    // Título: la línea según la altura y, dentro de ella, según el ancho (centrada respecto a la más larga).
    const lines = text.split('\n');
    const index = Math.max(0, Math.min(lines.length - 1, Math.floor(((point.y - b.y) / (b.height || 1)) * lines.length)));
    const longest = Math.max(1, ...lines.map((line) => line.length));
    const width = b.width * (lines[index].length / longest);
    const left = b.x + (b.width - width) / 2;
    const frac = Math.max(0, Math.min(1, (point.x - left) / (width || 1)));
    return lines.slice(0, index).reduce((sum, line) => sum + line.length + 1, 0) + Math.round(lines[index].length * frac);
}

function openInline(path, lineIndex = -1, caret = null) {
    closeInline(true);
    const target = inlineTarget(path, lineIndex);

    if (!target) {
        setStatus('Este elemento no tiene texto para editar aquí', 'warn');
        return;
    }

    const input = h('textarea', {
        class: 'ie-inline-input',
        spellcheck: false,
        rows: Math.max(1, target.value.split('\n').length),
        value: target.value,
    });
    const hint = h('div', { class: 'ie-inline-hint' },
        target.line >= 0
            ? 'Enter guarda · ⇧Enter parte el renglón · Tab siguiente · Esc cancela'
            : 'Enter guarda · ⇧Enter salto de línea · Esc cancela');
    const el = h('div', { class: 'ie-inline ie-ui' }, input, hint);

    S.inline = { path, line: target.line, span: 1, array: target.array, snap: snapshot(), pushed: false, el, input, hidden: [], opened: Date.now() };
    select(path);
    document.body.append(el);
    positionInline();
    input.focus();

    if (caret === null) {
        input.select();
    } else {
        input.setSelectionRange(caret, caret);
    }

    input.addEventListener('input', () => {
        input.rows = Math.max(1, input.value.split('\n').length);
        applyInline(input.value);
        positionInline();
    });
    input.addEventListener('keydown', (e) => {
        // Que el juego no reciba las teclas (p. ej. espacio = girar).
        e.stopPropagation();

        if (e.key === 'Escape') {
            e.preventDefault();
            closeInline(false);
        } else if (e.key === 'Enter' && e.shiftKey && !e.isComposing && S.inline.line >= 0) {
            e.preventDefault();
            insertIndentedBreak(input, getAt(S.models, [...path, 'lines']) || []);
        } else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            closeInline(true);
        } else if (e.key === 'Tab' && S.inline.line >= 0) {
            e.preventDefault();
            const { line, span } = S.inline;
            const next = e.shiftKey ? line - 1 : line + span;
            closeInline(true);

            if (inlineTarget(path, next)) {
                openInline(path, next);
            }
        }
    });
    input.addEventListener('keyup', (e) => e.stopPropagation());
    input.addEventListener('keypress', (e) => e.stopPropagation());
    input.addEventListener('blur', () => {
        if (!S.inline || S.inline.input !== input) {
            return;
        }

        // El clic que lo abrió puede robarle el foco justo después.
        if (Date.now() - S.inline.opened < 300) {
            input.focus();
            return;
        }

        closeInline(true);
    });
}

function applyInline(value) {
    const edit = S.inline;

    if (!edit.pushed) {
        S.undo.push(edit.snap);
        S.redo = [];
        edit.pushed = true;
    }

    if (edit.line >= 0) {
        // ⇧Enter parte el renglón: el texto con saltos ocupa varias líneas seguidas.
        const lines = getAt(S.models, [...edit.path, 'lines']);
        const parts = value.split('\n');
        lines.splice(edit.line, edit.span, ...parts);
        edit.span = parts.length;
    } else {
        setAt(S.models, [...edit.path, 'text'], edit.array ? value.split('\n') : value);
    }

    S.lastCommit = { key: null, time: 0 };
    updateHeader();
    updateCapacity();
    schedulePreview();
}

// Mientras se edita, el texto del juego se oculta y el editor ocupa su lugar.
function setHidden(edit, objs) {
    for (const obj of edit.hidden) {
        if (!obj.destroyed && !objs.includes(obj)) {
            obj.alpha = 1;
        }
    }

    objs.forEach((obj) => { obj.alpha = 0; });
    edit.hidden = objs;
}

function closeInline(keep) {
    const edit = S.inline;

    if (!edit) {
        return;
    }

    S.inline = null;
    setHidden(edit, []);
    edit.el.remove();

    if (!edit.pushed) {
        return;
    }

    if (keep && snapshot() !== edit.snap) {
        preview();
        renderPanel();
        setStatus('Texto editado en el juego');
    } else {
        // Cancelado (o sin cambios): vuelve todo como estaba y quita el paso de deshacer.
        S.undo.pop();
        restore(edit.snap);
    }
}

// Primer texto de pixi dentro de `obj`, para copiar su fuente, tamaño y color.
function firstText(obj) {
    if (!obj) {
        return null;
    }

    if (obj.style && typeof obj.text === 'string') {
        return obj;
    }

    for (const child of obj.children || []) {
        const found = firstText(child);

        if (found) {
            return found;
        }
    }

    return null;
}

function cssColor(value) {
    if (typeof value === 'number') {
        return '#' + value.toString(16).padStart(6, '0');
    }

    if (typeof value === 'string') {
        return value;
    }

    if (Array.isArray(value)) {
        return cssColor(value[0]);
    }

    return value && typeof value === 'object' && value.color !== undefined ? cssColor(value.color) : null;
}

// Copia el aspecto del texto del juego: fuente, tamaño en pantalla, color y borde.
function inlineFont(textObj, ratio, fallbackHeight) {
    const style = textObj && textObj.style;

    if (!style) {
        return { size: Math.max(10, fallbackHeight / 1.2), family: 'inherit', color: '#fff', stroke: null, weight: 'normal' };
    }

    const wt = textObj.worldTransform;
    const scale = wt ? Math.hypot(wt.c, wt.d) || 1 : 1;
    const stroke = style.stroke;
    const strokeWidth = stroke && typeof stroke === 'object' && !Array.isArray(stroke) ? Number(stroke.width) || 0 : Number(style.strokeThickness) || 0;

    return {
        size: Math.max(8, (Number(style.fontSize) || 26) * scale * ratio),
        family: Array.isArray(style.fontFamily) ? style.fontFamily.join(', ') : style.fontFamily || 'inherit',
        weight: style.fontWeight || 'normal',
        color: cssColor(style.fill) || '#fff',
        stroke: strokeWidth > 0 ? { color: cssColor(stroke) || '#000', width: Math.max(1, strokeWidth * scale * ratio / 2) } : null,
    };
}

// Pone el editor justo encima del texto que edita, con su mismo aspecto. Se llama en cada frame
// porque el render cambia al escribir.
function positionInline() {
    const edit = S.inline;
    const view = edit && screenRatio();

    if (!view) {
        return;
    }

    const tagged = S.tagged.find((each) => samePath(each.path, edit.path));

    if (!tagged) {
        return;
    }

    const rows = edit.line >= 0
        ? Array.from({ length: edit.span }, (_, i) => rowOfLine(tagged.obj, edit.path, edit.line + i)).filter(Boolean)
        : [];
    const target = edit.line >= 0 ? rows[0] : tagged.obj;

    if (!target) {
        return;
    }

    setHidden(edit, edit.line >= 0 ? rows : [tagged.obj]);

    const b = target.getBounds();
    const box = { x: view.rect.left + b.x * view.ratio, y: view.rect.top + b.y * view.ratio, w: b.width * view.ratio, h: b.height * view.ratio };
    const font = inlineFont(firstText(target), view.ratio, edit.line >= 0 ? box.h : box.h / Math.max(1, edit.input.rows));
    const input = edit.input;
    const style = input.style;

    style.fontSize = font.size.toFixed(1) + 'px';
    style.fontFamily = font.family;
    style.fontWeight = font.weight;
    style.color = font.color;
    style.textShadow = font.stroke
        ? [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]]
            .map(([dx, dy]) => `${dx * font.stroke.width}px ${dy * font.stroke.width}px 0 ${font.stroke.color}`).join(', ')
        : 'none';

    // Títulos: centrados (o según su align). Renglones: desde su borde izquierdo.
    const node = getAt(S.models, edit.path) || {};
    const align = edit.line >= 0 ? 'left' : (node.align === 'left' || node.align === 'right' ? node.align : 'center');
    style.textAlign = align;
    style.minWidth = Math.ceil(box.w + 8) + 'px';

    const w = input.offsetWidth;
    const hgt = input.offsetHeight;
    let x = align === 'left' ? box.x - 4 : align === 'right' ? box.x + box.w + 4 - w : box.x + box.w / 2 - w / 2;
    // Renglones: la primera línea del editor centrada sobre el renglón. Títulos: todo el bloque sobre el título.
    let y = edit.line >= 0 ? box.y + box.h / 2 - 1 - (font.size * 1.2) / 2 : box.y + box.h / 2 - hgt / 2;

    x = Math.max(4, Math.min(window.innerWidth - w - 4, x));
    y = Math.max(4, Math.min(window.innerHeight - hgt - 4, y));
    edit.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
}

// persist = false al arrancar: así el modo automático (por tamaño de pantalla) no queda fijo
// hasta que se elija a mano.
function setCompact(on, persist = true) {
    S.compact = persist ? storage('compact', false, on) : on;
    document.documentElement.classList.toggle('ie-compact', on);

    if (els.compact) {
        els.compact.classList.toggle('on', on);
        els.compact.setAttribute('aria-pressed', String(on));
    }

    // El mínimo cambia con el modo; avisa al juego para que se reacomode al nuevo ancho.
    setPanelWidth(S.panelWidth || PANEL_WIDTH, persist);
}

function setMoveMode(on) {
    S.moveMode = storage('moveMode', true, on);
    S.tagged.forEach(({ obj }) => { obj.cursor = on ? 'move' : 'pointer'; });
    updateHeader();
}

async function changeLang(value) {
    // El select vuelve al idioma actual mientras se decide; solo cambia si se confirma.
    els.lang.value = lang;

    if (!(await resolvePending(`Cambiar a ${value}`, 'cambiar'))) {
        return;
    }

    S.closed = true; // evita el aviso nativo de beforeunload: ya se resolvieron los cambios
    params.set('lang', value);
    location.search = params.toString();
}

function updateHeader() {
    if (!els.save) {
        return;
    }

    const dirty = isDirty();
    const dirtyFiles = Object.keys(S.models).filter(isDirtyKey).length;
    els.save.disabled = !dirty;
    els.save.replaceChildren(icon('save'), h('span', { class: 'ie-btn-label' }, dirty ? 'Guardar' : 'Sin cambios'));
    els.save.setAttribute('aria-label', dirty ? 'Guardar' : 'Sin cambios');
    els.save.title = dirty ? `Guardar ${dirtyFiles} archivo${dirtyFiles === 1 ? '' : 's'} (⌘S)` : 'No hay cambios por guardar';
    els.panel.classList.toggle('ie-dirty', dirty);
    els.undo.disabled = !S.undo.length;
    els.redo.disabled = !S.redo.length;
    els.move.classList.toggle('on', S.moveMode);
    els.move.setAttribute('aria-pressed', String(S.moveMode));
    els.info.disabled = !S.layer || S.infoVisible;
    els.info.title = S.infoVisible ? 'El info ya está abierto en el juego' : 'Abrir el info en el juego';
    document.title = (dirty ? '● ' : '') + document.title.replace(/^● /, '');
    updateMini();
}

function buildShell() {
    els.overlay = h('div', { class: 'ie-overlay' });
    els.status = h('div', { class: 'ie-status' }, 'Cargando…');
    els.body = h('div', { class: 'ie-body' });
    els.lang = h('select', { class: 'ie-lang', title: 'Idioma (recarga el juego)', onchange: (e) => changeLang(e.target.value) });
    els.game = h('span', { class: 'ie-game' });
    els.save = h('button', { class: 'ie-primary', disabled: true, onclick: reviewAndSave }, icon('save'), h('span', { class: 'ie-btn-label' }, 'Sin cambios'));
    els.undo = h('button', { class: 'ie-icon-btn', title: 'Deshacer (⌘Z)', 'aria-label': 'Deshacer', disabled: true, onclick: undo }, icon('undo'));
    els.redo = h('button', { class: 'ie-icon-btn', title: 'Rehacer (⇧⌘Z)', 'aria-label': 'Rehacer', disabled: true, onclick: redo }, icon('redo'));
    els.move = h('button', { title: 'Arrastrar textos e imágenes en el juego', 'aria-label': 'Mover', onclick: () => setMoveMode(!S.moveMode) }, icon('move'), h('span', { class: 'ie-btn-label' }, 'Mover'));
    els.info = h('button', { disabled: true, 'aria-label': 'Abrir info', onclick: openInfo }, icon('eye'), h('span', { class: 'ie-btn-label' }, 'Abrir info'));
    els.compact = h('button', { class: 'ie-icon-btn', title: 'Modo compacto', 'aria-label': 'Modo compacto', onclick: () => setCompact(!S.compact) }, icon('compact'));

    els.panel = h('aside', { class: 'ie-panel ie-ui' },
        h('div', { class: 'ie-resizer', title: 'Arrastrar para cambiar el ancho (doble clic: restablecer)', onpointerdown: startResize, ondblclick: () => setPanelWidth(PANEL_WIDTH, true) }),
        h('header', { class: 'ie-header' },
            h('div', { class: 'ie-row' },
                h('span', { class: 'ie-brand', title: 'Info editor' }, icon('pencil'), h('strong', {}, 'Info editor')),
                els.game,
                els.lang,
                h('span', { class: 'ie-grow' }),
                els.compact,
                h('button', { class: 'ie-icon-btn', title: 'Atajos de teclado (?)', 'aria-label': 'Atajos de teclado', onclick: showShortcuts }, icon('help')),
                h('button', { class: 'ie-icon-btn ie-danger', title: 'Cerrar editor (guarda si hace falta y apaga el servidor)', 'aria-label': 'Cerrar editor', onclick: closeEditor }, icon('power')),
                h('button', { class: 'ie-icon-btn', title: 'Ocultar panel', 'aria-label': 'Ocultar panel', onclick: () => setOpen(false) }, icon('right')),
            ),
            h('div', { class: 'ie-toolbar' },
                h('div', { class: 'ie-group' }, els.info, els.move),
                h('div', { class: 'ie-group ie-joined' },
                    els.undo,
                    els.redo,
                    h('button', { class: 'ie-icon-btn', title: 'Recargar desde disco', 'aria-label': 'Recargar desde disco', onclick: reloadFromDisk }, icon('reload')),
                ),
                h('span', { class: 'ie-grow' }),
                els.save,
            ),
            h('div', { class: 'ie-search' },
                icon('search'),
                els.search = h('input', {
                    type: 'search',
                    placeholder: 'Buscar texto en todas las páginas   /',
                    'aria-label': 'Buscar texto en todas las páginas',
                    oninput: renderSearch,
                    onfocus: renderSearch,
                    onkeydown: onSearchKey,
                    onblur: () => setTimeout(() => { if (document.activeElement !== els.search) els.searchResults.hidden = true; }, 100),
                }),
                els.searchResults = h('div', { class: 'ie-search-results', role: 'listbox', hidden: true }),
            ),
            els.status,
        ),
        els.body,
    );

    els.mini = buildMini();

    document.body.append(els.overlay, els.panel, els.mini);
    setPanelWidth(storage('panelWidth', PANEL_WIDTH));
    window.addEventListener('resize', () => setPanelWidth(S.panelWidth));
    setOpen(S.open);
    setCompact(S.compact, false);
}

function clampPanelWidth(width) {
    const min = S.compact ? PANEL_MIN_WIDTH_COMPACT : PANEL_MIN_WIDTH;
    const max = Math.max(min, window.innerWidth - 200);
    return Math.round(Math.min(max, Math.max(min, width)));
}

function setPanelWidth(width, persist = false) {
    S.panelWidth = clampPanelWidth(width);
    document.documentElement.style.setProperty('--ie-panel-w', S.panelWidth + 'px');

    if (persist) {
        storage('panelWidth', PANEL_WIDTH, S.panelWidth);
        window.dispatchEvent(new Event('resize'));
    }
}

function startResize(e) {
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    document.documentElement.classList.add('ie-resizing');

    const onMove = (ev) => setPanelWidth(window.innerWidth - ev.clientX);
    const onUp = () => {
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('pointerup', onUp);
        handle.removeEventListener('pointercancel', onUp);
        document.documentElement.classList.remove('ie-resizing');
        setPanelWidth(S.panelWidth, true);
    };

    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
}

function renderPanel() {
    if (!els.body) {
        return;
    }

    const scroll = els.body.scrollTop;
    S.hoverKey = null;
    els.capacity = null;
    els.reflow = null;
    els.body.replaceChildren();

    if (!S.layer) {
        els.body.append(h('p', { class: 'ie-muted' }, 'Esperando a que el juego cree el info…'));
        return;
    }

    els.body.append(renderPageList());
    const current = currentPage();

    if (!current) {
        return;
    }

    if (!current.path) {
        els.body.append(h('p', { class: 'ie-muted' }, 'Esta página viene de common y no es parte del info del juego.'));
        return;
    }

    const pagePath = current.path;

    if (isRulesPage(pagePath)) {
        els.body.append(pageToolbar(pagePath));
    }

    els.warnings = h('div', { class: 'ie-warnings' });
    els.body.append(els.warnings);
    renderWarnings();

    const node = getAt(S.models, pagePath) || {};

    (node.titles || []).forEach((_, i) => els.body.append(titleCard([...pagePath, 'titles', i])));
    els.body.append(addTitleActions(pagePath));

    if (node.items && Array.isArray(node.items.lines)) {
        els.body.append(itemsCard([...pagePath, 'items']));
    }

    (node.images || []).forEach((_, i) => els.body.append(imageCard([...pagePath, 'images', i])));

    if (pagePath.includes('rules')) {
        els.body.append(rulesSettingsCard([pagePath[0], 'rules', 'settings']));
    }

    els.body.append(rawCard(pagePath));
    els.body.scrollTop = scroll;
}

function renderWarnings() {
    updateMini();

    if (!els.warnings) {
        return;
    }

    els.warnings.replaceChildren(...S.warnings.map((w) => {
        const main = h('button', { class: 'ie-warning', onclick: () => select(w.path) }, '⚠ ' + w.label);

        if (!w.action) {
            return main;
        }

        return h('div', { class: 'ie-warning-row' }, main,
            h('button', { class: 'ie-warning-fix', title: w.action.title, onclick: w.action.run }, w.action.label));
    }));
}

// ---------- páginas de reglas ----------

// Solo las páginas de `rules.pages` se pueden crear, borrar o mover (Pagos y Líneas no).
const isRulesPage = (path) => !!path && path.length === 4 && path[1] === 'rules' && path[2] === 'pages' && typeof path[3] === 'number';

// Página vacía que sigue a `source`: mismo título y mismos ajustes de renglones, sin texto ni imágenes.
function blankPageAfter(source) {
    const page = { items: { lines: [] } };

    if (source.items && source.items.setting) {
        page.items.setting = structuredClone(source.items.setting);
    }

    return page;
}

// Cambia la lista de páginas, redibuja y va a la página que devuelve `mutate` (índice en la lista).
function editPages(listPath, mutate, status) {
    let target = 0;
    commit('pages:' + Date.now(), () => { target = mutate(getAt(S.models, listPath)); });

    // Las elecciones manuales de página de eng se guardan por número de página, que acaba de cambiar.
    for (const key of Object.keys(baseChoice)) {
        if (key.startsWith(listPath.join('.') + ':')) {
            delete baseChoice[key];
        }
    }
    preview();

    const targetPath = [...listPath, target];
    const index = S.layer.pages.findIndex((page) => samePath(page.__infoSource && page.__infoSource.__path, targetPath));
    S.selection = null;

    if (index >= 0) {
        S.layer.showPage(index);
        S.pageIndex = index;
    }

    computeWarnings();
    renderPanel();
    setStatus(typeof status === 'function' ? status() : status);
}

async function deletePage(listPath, index) {
    const page = getAt(S.models, [...listPath, index]) || {};
    const lines = (page.items && page.items.lines) || [];
    const text = lines.filter((line) => line.trim()).length;

    const choice = await dialog({
        title: 'Borrar página',
        body: h('p', {}, `Se borra la página ${index + 1} de las reglas`
            + (text ? ` con ${text} ${text === 1 ? 'renglón' : 'renglones'} de texto` : ' (sin texto)')
            + '. Se puede deshacer con ' + MOD + 'Z.'),
        actions: [CANCEL, { label: 'Borrar página', value: 'delete', kind: 'danger', focus: true }],
    });

    if (choice === 'delete') {
        editPages(listPath, (pages) => {
            pages.splice(index, 1);
            return Math.min(index, pages.length - 1);
        }, `Página ${index + 1} borrada`);
    }
}

function pageToolbar(pagePath) {
    const listPath = pagePath.slice(0, 3);
    const index = pagePath[3];
    const total = (getAt(S.models, listPath) || []).length;
    const baseTotal = lang === BASE_LANG ? total : (getAt(S.base, listPath) || []).length;
    const button = (label, title, onclick, disabled = false) => h('button', { title, 'aria-label': title, onclick, disabled }, label);

    return h('div', { class: 'ie-page-actions' },
        h('span', { class: 'ie-muted' }, `Reglas ${index + 1}/${total}`,
            baseTotal && baseTotal !== total
                ? h('span', { class: 'ie-base-count', title: `${BASE_LANG} tiene ${baseTotal} páginas de reglas y este idioma ${total}. Es normal si el texto se partió distinto.` }, ` · ${BASE_LANG}: ${baseTotal}`)
                : null),
        button('+ Nueva', 'Añadir una página vacía después de esta', () => editPages(listPath, (pages) => {
            pages.splice(index + 1, 0, blankPageAfter(pages[index]));
            return index + 1;
        }, `Página ${index + 2} creada`)),
        button('Duplicar', 'Duplicar esta página', () => editPages(listPath, (pages) => {
            pages.splice(index + 1, 0, structuredClone(pages[index]));
            return index + 1;
        }, `Página ${index + 1} duplicada`)),
        button('↑', 'Mover antes', () => editPages(listPath, (pages) => {
            [pages[index - 1], pages[index]] = [pages[index], pages[index - 1]];
            return index - 1;
        }, 'Página movida'), index === 0),
        button('↓', 'Mover después', () => editPages(listPath, (pages) => {
            [pages[index + 1], pages[index]] = [pages[index], pages[index + 1]];
            return index + 1;
        }, 'Página movida'), index >= total - 1),
        h('button', {
            class: 'ie-danger',
            title: total > 1 ? 'Borrar esta página' : 'Es la única página de reglas',
            'aria-label': 'Borrar esta página',
            disabled: total <= 1,
            onclick: () => deletePage(listPath, index),
        }, 'Borrar'),
    );
}

// ---------- reparto de renglones entre páginas ----------
// Convención de los json: "• texto", "" (espacio), "   continuación". Un bloque es una viñeta con todo lo que la sigue hasta la próxima;
// al repartir se corta entre bloques siempre que se pueda. Nada de esto se hace solo: siempre es un botón.

const isBlank = (line) => !String(line).trim();
const isBullet = (line) => /^\s*•/.test(line);
// Inicio de bloque: una viñeta. En páginas sin viñetas, cualquier renglón con texto que no esté sangrado.
const blockTest = (lines) => (lines.some(isBullet) ? isBullet : (line) => !isBlank(line) && !/^\s/.test(line));

function trimStart(lines) {
    let i = 0;

    while (i < lines.length && isBlank(lines[i])) {
        i++;
    }

    return lines.slice(i);
}

function trimEnd(lines) {
    let i = lines.length;

    while (i > 0 && isBlank(lines[i - 1])) {
        i--;
    }

    return lines.slice(0, i);
}

// Une dos tandas de renglones dejando un renglón vacío entre ellas.
function joinLines(a, b) {
    const head = trimEnd(a);
    const tail = trimStart(b);
    return head.length && tail.length ? [...head, '', ...tail] : [...head, ...tail];
}

// Si `lines` cabe en `capacity`. Un símbolo es más alto que el texto: en el último renglón que cabe toca el pie.
const fits = (lines, capacity) => lines.length < capacity || (lines.length === capacity && !String(lines[capacity - 1]).includes('##'));

// Dónde cortar `lines` para que arriba queden como mucho `max` renglones con texto.
// Prefiere el inicio de un bloque; si un bloque solo ya no cabe, corta antes de una continuación.
function cutIndex(lines, max, cleanOnly = false) {
    const limit = Math.min(max, lines.length - 1);
    const find = (test) => {
        for (let k = limit; k > 0; k--) {
            const head = trimEnd(lines.slice(0, k));

            if (test(lines[k]) && head.length && fits(head, max)) {
                return k;
            }
        }

        return -1;
    };

    const clean = find(blockTest(lines));

    if (clean > 0 || cleanOnly) {
        return { index: clean, clean: clean > 0 };
    }

    const loose = find((line) => !isBlank(line));
    return { index: loose > 0 ? loose : Math.max(1, Math.min(max, lines.length - 1)), clean: false };
}

// Reparte `lines` en tandas de como mucho `capacity` renglones.
function paginate(lines, capacity) {
    const chunks = [];
    let rest = lines;
    let clean = true;

    while (rest.length > capacity) {
        const cut = cutIndex(rest, capacity);
        clean = clean && cut.clean;
        chunks.push(trimEnd(rest.slice(0, cut.index)));
        rest = trimStart(rest.slice(cut.index));
    }

    chunks.push(rest);
    return { chunks, clean };
}

// Índice en `lines` de cada renglón dibujado: el engine se salta los de {fixedJackpot} o #currency# según el casino.
function renderedLines(lines, rowCount) {
    const all = lines.map((_, i) => i);

    if (rowCount === lines.length) {
        return all;
    }

    for (const marks of [['{fixedJackpot}'], ['#currency#'], ['{fixedJackpot}', '#currency#']]) {
        const kept = all.filter((i) => !marks.some((mark) => lines[i].includes(mark)));

        if (kept.length === rowCount) {
            return kept;
        }
    }

    return null;
}

// Posición del espacio donde partir `line` para que lo dibujado en `row` no pase de `limit` (x global).
function wrapIndex(line, row, limit) {
    const segments = line.split(/(##[^#]+##)/g);

    if (segments.length !== row.children.length) {
        return -1;
    }

    let offset = 0;
    let cut = -1;

    for (let k = 0; k < segments.length; k++) {
        const segment = segments[k];
        const b = row.children[k].getBounds();

        if (!segment || b.x + b.width <= limit) {
            offset += segment.length;
            continue;
        }

        // Dentro de un texto se reparte el ancho a partes iguales por carácter: basta para elegir la palabra.
        cut = segment.startsWith('##') ? offset : offset + Math.floor(segment.length * Math.max(0, limit - b.x) / b.width);
        break;
    }

    if (cut < 0) {
        return -1;
    }

    const head = /^\s*(?:[•·\-*]\s*)?/.exec(line)[0].length;
    const space = line.lastIndexOf(' ', cut);
    return space > head ? space : -1;
}

function afterLinesEdit(status) {
    preview();
    renderPanel();
    setStatus(status);
}

function continuationIndent(line, lines = []) {
    line = String(line);

    if (isBullet(line)) {
        const counts = {};

        for (const other of lines) {
            const m = /^( +)\S/.exec(String(other));

            if (m && !isBullet(other)) {
                counts[m[1]] = (counts[m[1]] || 0) + 1;
            }
        }

        const best = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
        return best || ' '.repeat(/^\s*/.exec(line)[0].length + 3);
    }

    return isBlank(line) ? '' : /^\s*/.exec(line)[0];
}

// En un textarea de renglones, Enter/⇧Enter parte el renglón y sangra la continuación.
function insertIndentedBreak(textarea, lines) {
    const { value } = textarea;
    let start = textarea.selectionStart;
    let end = textarea.selectionEnd;
    const line = value.slice(value.lastIndexOf('\n', start - 1) + 1, start);
    const indent = continuationIndent(line, lines);

    // Fuera los espacios a los lados del corte (no los de la sangría del propio renglón).
    if (line.trim()) {
        while (start > 0 && value[start - 1] === ' ') {
            start--;
        }
    }

    while (end < value.length && value[end] === ' ') {
        end++;
    }

    textarea.setSelectionRange(start, end);
    const text = '\n' + indent;

    if (!document.execCommand || !document.execCommand('insertText', false, text)) {
        textarea.setRangeText(text, start, end, 'end');
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
    }
}

function splitLine(itemsPath, i, at) {
    const linesPath = [...itemsPath, 'lines'];

    commit('split:' + Date.now(), () => {
        const lines = getAt(S.models, linesPath);
        const line = lines[i];
        lines.splice(i, 1, line.slice(0, at).trimEnd(), continuationIndent(line, lines) + line.slice(at).trim());
    });

    afterLinesEdit(`Renglón ${i + 1} partido`);
}

const pageLines = (page) => (page && page.items && page.items.lines) || [];
const hasImages = (page) => !!page && !!page.images && Object.keys(page.images).length > 0;

// Pasa lo que no cabe en la página a páginas nuevas (con el mismo título) o al inicio de la siguiente.
function moveOverflow(pagePath, capacity, toNext) {
    const listPath = pagePath.slice(0, 3);
    const index = pagePath[3];
    let moved = 0;
    let added = 0;
    let clean = true;

    editPages(listPath, (pages) => {
        const page = pages[index];
        const lines = pageLines(page);

        if (toNext) {
            const cut = cutIndex(lines, capacity);
            const rest = trimStart(lines.slice(cut.index));
            const next = pages[index + 1];
            clean = cut.clean;
            moved = rest.filter((line) => !isBlank(line)).length;
            page.items.lines = trimEnd(lines.slice(0, cut.index));
            next.items = next.items || {};
            next.items.lines = joinLines(rest, pageLines(next));
            return index + 1;
        }

        const result = paginate(lines, capacity);
        clean = result.clean;
        page.items.lines = result.chunks[0];
        result.chunks.slice(1).forEach((chunk, k) => {
            const fresh = blankPageAfter(page);
            fresh.items.lines = chunk;
            pages.splice(index + 1 + k, 0, fresh);
            moved += chunk.filter((line) => !isBlank(line)).length;
            added++;
        });
        return index + 1;
    }, () => (toNext ? `${moved} renglones pasados a la página ${index + 2}` : `${moved} renglones pasados a ${added === 1 ? 'una página nueva' : added + ' páginas nuevas'}`)
        + (clean ? '' : ' · un párrafo quedó partido entre páginas, revísalo'));
}

// Sube a esta página los primeros bloques de la siguiente (todos si caben: las une y borra la siguiente).
function pullFromNext(pagePath, take) {
    const listPath = pagePath.slice(0, 3);
    const index = pagePath[3];
    const merge = take >= pageLines(getAt(S.models, [...listPath, index + 1])).length;

    editPages(listPath, (pages) => {
        const page = pages[index];
        const below = pageLines(pages[index + 1]);

        if (merge) {
            page.items.lines = joinLines(pageLines(page), below);
            pages.splice(index + 1, 1);
        } else {
            page.items.lines = joinLines(pageLines(page), trimEnd(below.slice(0, take)));
            pages[index + 1].items.lines = trimStart(below.slice(take));
        }

        return index;
    }, merge ? `Página ${index + 2} unida a esta` : 'Renglones subidos de la página siguiente');
}

// Botones para repartir renglones según lo que cabe en la página.
function reflowActions(itemsPath, capacity) {
    const pagePath = itemsPath.slice(0, 4);

    if (!isRulesPage(pagePath) || itemsPath.length !== 5 || !(capacity > 0)) {
        return [];
    }

    const pages = getAt(S.models, pagePath.slice(0, 3)) || [];
    const index = pagePath[3];
    const lines = pageLines(pages[index]);
    const next = pages[index + 1];
    const sameSection = !!next && pageTitleKey(next) === pageTitleKey(pages[index]);
    const button = (label, title, onclick) => h('button', { title, onclick }, label);

    if (lines.length > capacity) {
        return [
            button('Pasar sobrantes a página nueva', 'Deja en esta página los bloques que caben y pasa el resto a una página nueva (con el mismo título) justo después.',
                () => moveOverflow(pagePath, capacity, false)),
            sameSection
                ? button('… o al inicio de la siguiente', `Pasa los renglones que sobran al principio de la página ${index + 2}, que tiene el mismo título. Si allí tampoco caben, el medidor de esa página lo indicará.`,
                    () => moveOverflow(pagePath, capacity, true))
                : null,
        ];
    }

    if (!sameSection || hasImages(next)) {
        return [];
    }

    const nextLines = pageLines(next);
    const room = capacity - trimEnd(lines).length - (trimEnd(lines).length ? 1 : 0);

    if (fits(joinLines(lines, nextLines), capacity)) {
        return [button('Unir con la siguiente', `El texto de la página ${index + 2} cabe aquí: se sube y esa página se borra.`,
            () => pullFromNext(pagePath, nextLines.length))];
    }

    const cut = cutIndex(nextLines, room, true);

    if (cut.clean && cut.index < nextLines.length) {
        const count = trimEnd(nextLines.slice(0, cut.index)).filter((line) => !isBlank(line)).length;
        return [button(`Subir ${count} ${count === 1 ? 'renglón' : 'renglones'} de la siguiente`, `Sube los primeros bloques completos de la página ${index + 2} que caben aquí.`,
            () => pullFromNext(pagePath, cut.index))];
    }

    return [];
}

const GROUPS = { game: 'Info', jackpot: 'Jackpot' };

function pageInfo(page) {
    const path = page.__infoSource && page.__infoSource.__path;
    const type = page.config && page.config.type;

    if (!path) {
        return { group: 'Common (solo lectura)', kind: type || 'página', title: '', editable: false };
    }

    const node = getAt(S.models, path) || {};
    const text = node.titles && node.titles[0] && node.titles[0].text;
    const title = Array.isArray(text) ? text.join(' ') : String(text || '');
    const kinds = { payTables: 'Pagos', payLines: 'Líneas', rules: path[0] === 'jackpot' ? 'Jackpot' : 'Reglas' };

    return { group: GROUPS[path[0]] || path[0], kind: kinds[path[1]] || path[1], title: title.replace(/\s+/g, ' ').trim(), editable: true };
}

function togglePages(open = !S.pagesOpen) {
    S.pagesOpen = open;
    renderPanel();
}

function renderPageList() {
    const pages = S.layer.pages;
    const total = pages.length;
    const current = pages[S.pageIndex] ? pageInfo(pages[S.pageIndex]) : null;

    const bar = h('div', { class: 'ie-pages-bar' },
        h('button', { class: 'ie-icon-btn', title: 'Página anterior', 'aria-label': 'Página anterior', onclick: () => goToPage((S.layer.pageId - 1 + total) % total) }, icon('left')),
        h('button', { class: 'ie-page-current' + (S.pagesOpen ? ' on' : ''), title: 'Ver todas las páginas', 'aria-expanded': String(S.pagesOpen), onclick: () => togglePages() },
            h('span', { class: 'ie-page-num' }, `${S.pageIndex + 1}/${total}`),
            current && h('span', { class: 'ie-chip' }, current.kind),
            h('span', { class: 'ie-page-title' }, current ? current.title || current.group : '—'),
            icon('down'),
        ),
        h('button', { class: 'ie-icon-btn', title: 'Página siguiente', 'aria-label': 'Página siguiente', onclick: () => goToPage((S.layer.pageId + 1) % total) }, icon('right')),
        h('button', { class: 'ie-icon-btn', title: 'Plegar / desplegar todas las tarjetas', 'aria-label': 'Plegar o desplegar todas las tarjetas', onclick: toggleAllCards }, icon('fold')),
    );

    const wrap = h('nav', { class: 'ie-pages' }, bar);

    if (S.pagesOpen) {
        const groups = new Map();

        pages.forEach((page, i) => {
            const info = pageInfo(page);

            if (!groups.has(info.group)) {
                groups.set(info.group, []);
            }

            groups.get(info.group).push({ i, info });
        });

        // Las páginas de common (no editables) van al final.
        const ordered = [...groups].sort(([, a], [, b]) => Number(!a[0].info.editable) - Number(!b[0].info.editable));

        wrap.append(h('div', { class: 'ie-page-list' }, ordered.map(([group, items]) => h('div', { class: 'ie-page-group' },
            h('div', { class: 'ie-page-group-title' }, group, h('span', {}, items.length)),
            items.map(({ i, info }) => h('button', {
                class: 'ie-page-item' + (i === S.pageIndex ? ' cur' : '') + (info.editable ? '' : ' ro'),
                onclick: () => {
                    S.pagesOpen = false;
                    i === S.pageIndex ? renderPanel() : goToPage(i);
                },
            },
            h('span', { class: 'ie-page-num' }, i + 1),
            h('span', { class: 'ie-chip' }, info.kind),
            h('span', { class: 'ie-page-title' }, info.title))),
        ))));
    }

    return wrap;
}

// Tarjetas plegadas, por juego (las rutas son del json de cada juego).
function collapsedSet() {
    if (!S.collapsed) {
        S.collapsed = new Set(storage('collapsed:' + (S.meta ? S.meta.game : ''), []));
    }

    return S.collapsed;
}

function setCollapsed(cardEl, collapsed) {
    const set = collapsedSet();
    collapsed ? set.add(cardEl.dataset.path) : set.delete(cardEl.dataset.path);
    storage('collapsed:' + (S.meta ? S.meta.game : ''), [], [...set]);
    cardEl.classList.toggle('ie-collapsed', collapsed);
    cardEl.querySelector('.ie-card-title').setAttribute('aria-expanded', String(!collapsed));
}

// Si alguna tarjeta de la página está abierta, pliega todas; si no, despliega todas.
function toggleAllCards() {
    const cards = [...els.body.querySelectorAll('.ie-card[data-path]')];
    const collapse = cards.some((each) => !each.classList.contains('ie-collapsed'));
    cards.forEach((each) => setCollapsed(each, collapse));
}

// `title` puede ser un texto o { name, preview }: el preview solo se ve con la tarjeta plegada.
function card(path, kind, title, ...children) {
    const selected = samePath(path, S.selection);
    const collapsed = collapsedSet().has(path.join('.'));
    const { name, preview: rawPreview } = typeof title === 'object' && title ? title : { name: title, preview: '' };
    // Sin repetir: si el texto es igual al nombre (p. ej. tag SCATTER y texto SCATTER) no se muestra dos veces.
    const preview = rawPreview && rawPreview.trim().toLowerCase() !== String(name || '').trim().toLowerCase() ? rawPreview : '';
    let el;

    el = h('section', {
        class: 'ie-card' + (selected ? ' sel' : '') + (collapsed ? ' ie-collapsed' : ''),
        'data-path': path.join('.'),
        onclick: (e) => {
            if (!samePath(S.selection, path) && !e.target.closest('input, textarea, select, button')) {
                select(path);
            }
        },
        // Resalta en el juego el elemento de esta tarjeta (drawOverlay usa S.hover).
        onmouseenter: () => { S.hover = path; },
        onmouseleave: () => { if (samePath(S.hover, path)) S.hover = null; },
    },
    h('button', {
        type: 'button',
        class: 'ie-card-title',
        'aria-expanded': String(!collapsed),
        title: 'Plegar / desplegar',
        onclick: () => setCollapsed(el, !el.classList.contains('ie-collapsed')),
    },
    icon('right'),
    h('span', { class: 'ie-chip' }, kind),
    name ? h('span', { class: 'ie-card-name' }, name) : null,
    preview ? h('span', { class: 'ie-card-preview' }, preview) : null),
    h('div', { class: 'ie-card-body' }, children));

    return el;
}

function baseHint(path) {
    if (lang === BASE_LANG) {
        return null;
    }

    const value = baseValue(path);

    if (value === undefined) {
        return null;
    }

    const match = baseMatchFor(path);
    const approx = match && (match.how === 'section' || match.how === 'guess');
    const label = match && match.how !== 'page' ? `${BASE_LANG} (pág. ${match.page + 1}${approx ? ', aprox.' : ''})` : BASE_LANG;

    return h('div', { class: 'ie-hint', title: 'Texto en ' + BASE_LANG }, `${label}: ${Array.isArray(value) ? value.join(' ⏎ ') : value}`);
}

// "Ver en eng" de los renglones: el texto de la página de eng alineada, con selector para elegir otra.
function baseLinesHint(itemsPath) {
    const linesPath = [...itemsPath, 'lines'];

    if (lang === BASE_LANG) {
        return null;
    }

    const match = baseMatchFor(itemsPath);

    if (!match) {
        const lines = getAt(S.base, linesPath);
        return lines ? h('details', { class: 'ie-hint' }, h('summary', {}, `Ver en ${BASE_LANG}`), h('pre', {}, lines.join('\n'))) : null;
    }

    const listPath = itemsPath.slice(0, 3);
    const index = itemsPath[3];
    const basePages = getAt(S.base, listPath) || [];
    const pre = h('pre', {});
    const note = h('div', { class: 'ie-base-note' });

    const show = (current) => {
        const lines = getAt(basePages, [current.page, 'items', 'lines']);
        pre.textContent = lines ? lines.join('\n') : '(esa página de ' + BASE_LANG + ' no tiene renglones)';

        const section = current.section && current.section.count > 1
            ? ` La sección tiene ${current.section.count} páginas en ${BASE_LANG} (${current.section.start + 1}–${current.section.start + current.section.count}).`
            : '';
        const notes = {
            page: `Misma página que en ${BASE_LANG}.`,
            split: `En ${BASE_LANG} es una sola página que aquí se partió en ${current.parts}: esta lleva una parte de ese texto.`,
            section: `Este idioma partió la sección en otro número de páginas: es la página más parecida por posición.${section}`,
            manual: 'Página elegida a mano.',
            guess: `No se pudo alinear (este idioma tiene otras secciones que ${BASE_LANG}): se muestra la del mismo número. Elige la correcta.`,
        };
        note.textContent = notes[current.how];
        note.className = 'ie-base-note' + (current.how === 'section' || current.how === 'guess' ? ' warn' : '');
    };

    const select = h('select', {
        title: 'Página de ' + BASE_LANG + ' a mostrar',
        onchange: () => {
            baseChoice[listPath.join('.') + ':' + index] = Number(select.value);
            // Se redibuja todo: el hint del título usa la misma página.
            S.baseOpen = true;
            renderPanel();
        },
    }, basePages.map((page, i) => {
        const title = String(asText(page.titles && page.titles[0] && page.titles[0].text) || '').replace(/\s+/g, ' ').trim();
        return h('option', { value: i, selected: i === match.page }, `${i + 1} · ${title.slice(0, 40)}`);
    }));

    show(match);

    return h('details', {
        class: 'ie-hint ie-base',
        open: S.baseOpen || undefined,
        ontoggle: (e) => { S.baseOpen = e.target.open; },
    },
    h('summary', {}, `Ver en ${BASE_LANG} · pág. ${match.page + 1} de ${match.total}` + (match.how === 'section' || match.how === 'guess' ? ' (aprox.)' : '')),
    h('div', { class: 'ie-row' }, select),
    note,
    pre);
}

// Un campo vacío muestra el valor heredado como placeholder. Al entrar al campo se copia ese valor,
// para editar (o usar las flechas) a partir de lo que se ve; si se sale sin cambiarlo, vuelve a quedar vacío.
function editFromPlaceholder(input, inherited) {
    if (inherited === undefined || inherited === null || inherited === '') {
        return;
    }

    let touched = false;

    input.addEventListener('focus', () => {
        touched = false;

        // Sin seleccionar: el cursor queda al final para corregir el valor, no reemplazarlo.
        if (input.value === '') {
            input.value = String(inherited);
        }
    });
    input.addEventListener('input', () => { touched = true; });
    input.addEventListener('blur', () => {
        if (!touched && input.value === String(inherited)) {
            input.value = '';
        }
    });
}

let fieldSeq = 0;

// Envoltorio común: etiqueta, marca de "modificado" y botón para volver al valor heredado.
function fieldShell(label, path, opts, ...nested) {
    const inputs = nested.flat();
    const reset = h('button', {
        type: 'button',
        class: 'ie-reset',
        title: opts.inherited !== undefined && opts.inherited !== '' ? `Quitar valor (usa el heredado: ${opts.inherited})` : 'Quitar valor',
        'aria-label': 'Quitar valor de ' + label,
        onclick: (e) => {
            commit('reset:' + path.join('.') + Date.now(), () => setAt(S.models, path, undefined), { render: true });
        },
    }, icon('reset'));

    // div + <label for>: un <label> que envuelve el botón de quitar lo activaría al hacer clic en el texto.
    const main = inputs.find((input) => input.type !== 'color');
    main.id = 'ie-f' + (++fieldSeq);

    const el = h('div', { class: 'ie-field' + (opts.wide ? ' ie-wide' : '') + (opts.color ? ' ie-color' : '') },
        h('div', { class: 'ie-label' },
            h('label', { for: main.id }, label),
            opts.translatable ? h('span', { class: 'ie-flag', title: `Es idéntico al texto en ${BASE_LANG}. ¿Falta traducirlo?` }, BASE_LANG.toUpperCase()) : null,
            opts.resettable === false ? null : reset),
        h('div', { class: 'ie-input' + (opts.xy ? ' ie-xy' : '') }, inputs));

    el.__refresh = () => {
        el.classList.toggle('ie-set', getAt(S.models, path) !== undefined);
        el.classList.toggle('ie-changed', isChanged(path));

        if (opts.translatable) {
            el.classList.toggle('ie-untranslated', sameAsBase(path));
        }
    };
    el.__refresh();

    return el;
}

// Campo genérico. Vacío = se borra la key y hereda el valor por defecto.
function field(label, path, opts = {}) {
    const value = getAt(S.models, path);
    const type = opts.type || 'text';
    const key = 'field:' + path.join('.');
    let input;
    let el;

    const write = (raw) => {
        let next = raw;

        if (type === 'number') {
            next = raw === '' ? undefined : Number(raw);

            if (Number.isNaN(next)) {
                return;
            }
        } else if (raw === '' && !opts.keepEmpty) {
            next = undefined;
        }

        commit(key, () => setAt(S.models, path, next));
        el.__refresh();
    };

    if (type === 'textarea') {
        input = h('textarea', { rows: opts.rows || 2, placeholder: opts.placeholder, value: value ?? '' });
    } else if (type === 'select') {
        input = h('select', {}, opts.options.map(([v, text]) => h('option', { value: v, selected: (value ?? '') === v }, text)));
    } else {
        input = h('input', { type: type === 'number' ? 'number' : 'text', step: opts.step, placeholder: opts.placeholder, value: value ?? '' });
    }

    input.addEventListener(type === 'select' ? 'change' : 'input', () => write(input.value));

    if (type !== 'select') {
        editFromPlaceholder(input, opts.placeholder);
    }

    const children = [input];

    if (type === 'color') {
        const picker = h('input', { type: 'color', title: 'Elegir color', value: rgbToHex(value || opts.placeholder) });
        picker.addEventListener('input', () => {
            input.value = hexToSameFormat(picker.value, getAt(S.models, path) ?? opts.placeholder);
            write(input.value);
        });
        input.addEventListener('input', () => { picker.value = rgbToHex(input.value || opts.placeholder); });
        children.unshift(picker);
    }

    el = fieldShell(label, path, {
        wide: opts.wide,
        color: type === 'color',
        inherited: opts.placeholder,
        // El texto de un título no se quita: vacío es un valor válido (keepEmpty).
        resettable: !opts.keepEmpty,
        translatable: opts.translatable,
    }, children);

    if (type === 'number') {
        const step = Number(opts.step) || 1;
        const decimals = (String(step).split('.')[1] || '').length;

        makeScrubbable(el.querySelector('.ie-label > label'), {
            // Parte del valor que se ve: el propio, o el heredado si el campo está vacío.
            start: () => {
                const current = Number(input.value === '' ? opts.placeholder : input.value);
                return Number.isFinite(current) ? current : 0;
            },
            // Un paso cada 2 px.
            apply: (base, dx) => {
                const next = Number((base + Math.round(dx / 2) * step).toFixed(decimals));
                input.value = String(next);
                write(input.value);
                setStatus(`${label}: ${next}`);
            },
        });
    }

    return el;
}

function offsetField(label, path, placeholder) {
    const current = getAt(S.models, path);
    const point = current === undefined ? null : parseOffset(current);
    const fallback = parseOffset(placeholder);
    const x = h('input', { type: 'number', 'aria-label': label + ' x', value: point ? point.x : '', placeholder: placeholder ? fallback.x : 'x' });
    const y = h('input', { type: 'number', 'aria-label': label + ' y', value: point ? point.y : '', placeholder: placeholder ? fallback.y : 'y' });
    let el;

    // Se escribe lo que está en los campos, sin redondear: editar X no debe tocar Y.
    const write = () => {
        const next = x.value === '' && y.value === '' ? undefined : `${x.value === '' ? fallback.x : x.value},${y.value === '' ? fallback.y : y.value}`;
        commit('field:' + path.join('.'), () => setAt(S.models, path, next));
        el.__refresh();
    };

    x.addEventListener('input', write);
    y.addEventListener('input', write);

    if (placeholder) {
        editFromPlaceholder(x, fallback.x);
        editFromPlaceholder(y, fallback.y);
    }

    el = fieldShell(label, path, { xy: true, inherited: placeholder }, x, y);

    // Arrastrar en horizontal cambia X; en vertical, Y (en el json la Y crece hacia arriba).
    const offsetLabel = el.querySelector('.ie-label > label');
    offsetLabel.classList.add('ie-xy-scrub');
    makeScrubbable(offsetLabel, {
        start: () => ({
            x: x.value === '' ? fallback.x : Number(x.value) || 0,
            y: y.value === '' ? fallback.y : Number(y.value) || 0,
        }),
        apply: (base, dx, dy) => {
            x.value = String(base.x + Math.round(dx));
            y.value = String(base.y - Math.round(dy));
            write();
            setStatus(`${label}: ${x.value},${y.value}`);
        },
    });

    return el;
}

function titleCard(path) {
    const node = getAt(S.models, path) || {};
    const inherited = path.includes('rules') ? (getAt(S.models, [path[0], 'rules', 'settings', 'titles']) || {}) : {};
    const font = inherited.font || {};

    return card(path, `Título ${path[path.length - 1] + 1}`, { name: node.tag || '', preview: String(asText(node.text) || '').replace(/\s+/g, ' ') },
        field('Texto', [...path, 'text'], { type: 'textarea', wide: true, keepEmpty: true, translatable: true }),
        baseHint([...path, 'text']),
        h('div', { class: 'ie-grid' },
            field('Tamaño', [...path, 'size'], { type: 'number', placeholder: font.size }),
            field('Escala', [...path, 'scale'], { type: 'number', step: 0.05, placeholder: 1 }),
            field('Alinear', [...path, 'align'], { type: 'select', options: [['', '(centro)'], ['left', 'izquierda'], ['center', 'centro'], ['right', 'derecha']] }),
            offsetField('Offset x,y', [...path, 'offset'], inherited.offset),
            field('Color', [...path, 'color'], { type: 'color', placeholder: font.color }),
            field('Borde', [...path, 'stroke', 'size'], { type: 'number', placeholder: font.stroke && font.stroke.size }),
            field('Color borde', [...path, 'stroke', 'color'], { type: 'color', placeholder: font.stroke && font.stroke.color }),
        ),
    );
}

// Título nuevo: en reglas, el primero hereda todo de rules.settings.titles (como "GAME RULES").
// Los demás copian el estilo del primer título de la página y se colocan debajo del último.
// Subtítulo: más chico (~75 %), como los "… FEATURE" de los json existentes.
function newTitle(pagePath, sub) {
    const titles = getAt(S.models, [...pagePath, 'titles']) || [];
    const settings = getAt(S.models, [pagePath[0], 'rules', 'settings', 'titles']) || {};
    const rules = pagePath.includes('rules');
    const first = titles[0] || {};
    const text = sub ? 'NUEVO SUBTÍTULO' : 'NUEVO TÍTULO';

    if (!sub && !titles.length && rules) {
        return { text };
    }

    const size = Number(first.size || (settings.font && settings.font.size)) || 55;
    const offsetOf = (title) => parseOffset(title.offset || (rules ? settings.offset : '0,0'));
    const last = titles.length ? offsetOf(titles[titles.length - 1]) : offsetOf({});
    const y = titles.length ? last.y - Math.round(size * 1.2) : last.y;
    const title = structuredClone(first);

    delete title.tag;
    title.text = text;
    title.offset = formatOffset(titles.length ? offsetOf(first).x : last.x, y);

    if (sub) {
        title.size = Math.round(size * 0.75);
    }

    return title;
}

function addTitle(pagePath, sub) {
    const listPath = [...pagePath, 'titles'];
    const index = (getAt(S.models, listPath) || []).length;
    const path = [...listPath, index];

    commit('add-title:' + Date.now(), () => setAt(S.models, path, newTitle(pagePath, sub)), { render: true });
    select(path);
    setStatus(`${sub ? 'Subtítulo' : 'Título'} añadido · ${MOD}Z para deshacer`);

    const textarea = els.body.querySelector(`.ie-card[data-path="${path.join('.')}"] textarea`);

    if (textarea) {
        textarea.scrollIntoView({ block: 'nearest' });
        textarea.focus();
        textarea.select();
    }
}

function addTitleActions(pagePath) {
    return h('div', { class: 'ie-page-actions ie-add-actions' },
        h('button', { title: 'Añadir un título a esta página', onclick: () => addTitle(pagePath, false) }, '+ Título'),
        h('button', { title: 'Añadir un subtítulo (más chico, debajo del último título)', onclick: () => addTitle(pagePath, true) }, '+ Subtítulo'),
    );
}

function imageCard(path) {
    const node = getAt(S.models, path) || {};

    return card(path, 'Imagen', node.path || node.src || String(path[path.length - 1] + 1),
        h('div', { class: 'ie-grid' },
            offsetField('Offset x,y', [...path, 'offset']),
            field('Escala', [...path, 'scale'], { type: 'number', step: 0.05, placeholder: 1 }),
        ),
    );
}

function symbolNames(rulesRoot) {
    const symbols = getAt(S.models, [rulesRoot, 'rules', 'settings', 'items', 'symbols']) || {};
    const names = new Set(Object.keys(symbols).filter((name) => name !== 'default'));
    const text = JSON.stringify(S.models[rulesRoot] || {});

    for (const match of text.matchAll(/##([^#]+?)##/g)) {
        names.add(match[1].split('.')[0]);
    }

    return [...names].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

// Medidor "usados / caben" de la tarjeta de renglones. La capacidad sale del último render;
// los usados se leen del modelo, así se actualiza al escribir sin esperar al render.
function updateCapacity() {
    const el = els.capacity;

    if (!el) {
        return;
    }

    const capacity = S.capacity && S.capacity.id === el.dataset.path ? S.capacity.value : null;

    if (capacity === null) {
        el.hidden = true;

        if (els.reflow) {
            els.reflow.replaceChildren();
        }

        return;
    }

    const used = (getAt(S.models, [...el.__path, 'lines']) || []).length;
    const free = capacity - used;
    const state = free < 0 ? 'over' : free === 0 ? 'full' : 'ok';
    const fill = capacity > 0 ? Math.min(100, (used / capacity) * 100) : 100;

    el.hidden = false;
    el.className = 'ie-capacity ' + state;
    el.replaceChildren(
        h('span', { class: 'ie-capacity-bar' }, h('span', { style: `width: ${fill}%` })),
        h('span', { class: 'ie-capacity-count' }, `${used} / ${capacity}`),
        h('span', { class: 'ie-capacity-note' }, free < 0 ? `sobran ${-free}` : free === 0 ? 'página llena' : `caben ${free} más`),
    );

    if (els.reflow) {
        els.reflow.replaceChildren(...reflowActions(el.__path, capacity).filter(Boolean));
    }
}

function itemsCard(path) {
    const linesPath = [...path, 'lines'];
    const lines = getAt(S.models, linesPath) || [];
    const settings = getAt(S.models, [path[0], 'rules', 'settings', 'items']) || {};
    const textarea = h('textarea', { class: 'ie-lines', rows: Math.max(4, lines.length + 1), value: lines.join('\n'), spellcheck: false });

    textarea.addEventListener('input', () => {
        textarea.rows = Math.max(4, textarea.value.split('\n').length + 1);
        commit('lines:' + linesPath.join('.'), () => setAt(S.models, linesPath, textarea.value.split('\n')));
        updateCapacity();
    });
    textarea.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing && !e.altKey && !e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            insertIndentedBreak(textarea, textarea.value.split('\n'));
        }
    });

    els.capacity = h('div', {
        class: 'ie-capacity',
        'data-path': path.join('.'),
        title: 'Renglones usados / renglones que caben antes del pie (botones y aviso) o del borde del fondo. Cuenta también los que se ocultan '
            + 'según el casino ({fixedJackpot}, #currency#) y las líneas vacías.',
    });
    els.capacity.__path = path;
    els.reflow = h('div', { class: 'ie-reflow' });
    updateCapacity();

    const insert = h('select', {
        onchange: (e) => {
            if (!e.target.value) {
                return;
            }

            const token = `##${e.target.value}.png##`;
            const { selectionStart: start, selectionEnd: end } = textarea;
            textarea.setRangeText(token, start, end, 'end');
            textarea.dispatchEvent(new Event('input'));
            textarea.focus();
            e.target.value = '';
        },
    }, h('option', { value: '' }, '+ símbolo'), symbolNames(path[0]).map((name) => h('option', { value: name }, name)));

    return card(path, 'Renglones', { name: '', preview: `${lines.length} ${lines.length === 1 ? 'renglón' : 'renglones'}` },
        els.capacity,
        els.reflow,
        textarea,
        h('div', { class: 'ie-row' }, insert, h('span', { class: 'ie-muted ie-help' }, 'Cada línea es un renglón. Línea vacía = espacio. ##sym_X.png## = símbolo.')),
        baseLinesHint(path),
        h('div', { class: 'ie-subtitle' }, 'Solo esta página', h('span', { class: 'ie-muted' }, ' · vacío = usa los ajustes de reglas')),
        h('div', { class: 'ie-grid' },
            field('Tamaño', [...path, 'setting', 'font', 'size'], { type: 'number', placeholder: settings.font && settings.font.size }),
            field('Interlineado', [...path, 'setting', 'gap'], { type: 'number', placeholder: settings.gap }),
            offsetField('Offset x,y', [...path, 'setting', 'offset'], settings.offset),
        ),
    );
}

function rulesSettingsCard(path) {
    const symbolsPath = [...path, 'items', 'symbols'];
    const symbols = getAt(S.models, symbolsPath) || {};
    const newName = h('input', { type: 'text', placeholder: 'sym_10' });

    const rows = Object.keys(symbols).map((name) => h('div', { class: 'ie-symbol' },
        h('code', {}, name),
        field('Escala', [...symbolsPath, name, 'scale'], { type: 'number', step: 0.05 }),
        field('gapX', [...symbolsPath, name, 'gapX'], { type: 'number', step: 1 }),
        field('gapY', [...symbolsPath, name, 'gapY'], { type: 'number', step: 0.05 }),
        h('button', {
            title: 'Quitar',
            onclick: () => commit('symbol-remove', () => setAt(S.models, [...symbolsPath, name], undefined), { render: true }),
        }, '×'),
    ));

    return h('details', { class: 'ie-card', open: storage('settingsOpen', false) || undefined, ontoggle: (e) => storage('settingsOpen', false, e.target.open) },
        h('summary', { class: 'ie-card-title ie-summary' }, icon('right'), 'Ajustes de reglas', h('span', { class: 'ie-muted' }, 'todas las páginas')),
        h('div', { class: 'ie-subtitle' }, 'Títulos'),
        h('div', { class: 'ie-grid' },
            field('Tamaño', [...path, 'titles', 'font', 'size'], { type: 'number' }),
            field('Color', [...path, 'titles', 'font', 'color'], { type: 'color' }),
            offsetField('Offset x,y', [...path, 'titles', 'offset']),
        ),
        h('div', { class: 'ie-subtitle' }, 'Renglones'),
        h('div', { class: 'ie-grid' },
            field('Tamaño', [...path, 'items', 'font', 'size'], { type: 'number' }),
            field('Color', [...path, 'items', 'font', 'color'], { type: 'color' }),
            field('Interlineado', [...path, 'items', 'gap'], { type: 'number' }),
            offsetField('Offset x,y', [...path, 'items', 'offset']),
        ),
        h('div', { class: 'ie-subtitle' }, 'Tamaño de símbolos en el texto'),
        rows,
        h('div', { class: 'ie-row' },
            newName,
            h('button', {
                onclick: () => {
                    const name = newName.value.trim().replace(/\.png$/, '');

                    if (name && !symbols[name]) {
                        commit('symbol-add', () => setAt(S.models, [...symbolsPath, name], { scale: 0.35, gapX: 0 }), { render: true });
                    }
                },
            }, '+ Agregar símbolo'),
        ),
    );
}

function rawCard(path) {
    const textarea = h('textarea', { class: 'ie-raw', rows: 12, spellcheck: false, value: JSON.stringify(getAt(S.models, path), null, 2) });
    const error = h('div', { class: 'ie-muted' });

    const apply = () => {
        try {
            const value = JSON.parse(textarea.value);
            commit('raw:' + Date.now(), () => setAt(S.models, path, value), { render: true });
        } catch (e) {
            error.textContent = 'JSON inválido: ' + e.message;
        }
    };

    return h('details', { class: 'ie-card' },
        h('summary', { class: 'ie-card-title ie-summary' }, icon('right'), 'JSON de la página', h('span', { class: 'ie-muted' }, 'avanzado')),
        textarea,
        h('div', { class: 'ie-row' }, h('button', { onclick: apply }, 'Aplicar'), error),
    );
}

// ---------- borrar, cortar, copiar y pegar lo seleccionado ----------

const LISTS = { titles: 'Título', images: 'Imagen' };

function selectionKind(path) {
    const last = path && path[path.length - 1];

    if (!path || getAt(S.models, path) === undefined) {
        return null;
    }

    if (typeof last === 'number' && LISTS[path[path.length - 2]]) {
        return { type: 'list', list: path[path.length - 2], pagePath: path.slice(0, -2) };
    }

    if (last === 'items' && Array.isArray(getAt(S.models, [...path, 'lines']))) {
        return { type: 'lines', pagePath: path.slice(0, -1) };
    }

    return null;
}

function describeItem(list, value) {
    const text = list === 'titles'
        ? String(asText(value && value.text) || '').replace(/\s+/g, ' ').trim()
        : String((value && (value.path || value.src)) || '');

    return LISTS[list] + (text ? ` «${text.slice(0, 40)}»` : '');
}

const usedLines = (lines) => (lines || []).filter((line) => String(line).trim()).length;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function writeSystemClipboard(text) {
    try {
        navigator.clipboard.writeText(text).catch(() => {});
    } catch {
        // Sin permiso o sin contexto seguro: el portapapeles interno basta.
    }
}

function removeSelection(path, verb) {
    const kind = selectionKind(path);

    if (kind.type === 'list') {
        const label = describeItem(kind.list, getAt(S.models, path));
        commit('delete:' + Date.now(), () => setAt(S.models, path, undefined), { render: true });
        select(null);
        setStatus(`${label} ${verb} · ${MOD}Z para deshacer`);
    } else {
        commit('delete:' + Date.now(), () => setAt(S.models, [...path, 'lines'], []), { render: true });
        select(null);
        setStatus(`Renglones ${verb === 'borrado' ? 'borrados' : 'cortados'} · ${MOD}Z para deshacer`);
    }
}

async function deleteSelection() {
    const path = S.selection;
    const kind = selectionKind(path);

    if (!kind) {
        setStatus('Este elemento no se puede borrar con Supr', 'warn');
        return;
    }

    if (kind.type === 'lines') {
        const used = usedLines(getAt(S.models, [...path, 'lines']));

        if (!used) {
            setStatus('Los renglones ya están vacíos');
            return;
        }

        const choice = await dialog({
            title: 'Borrar renglones',
            body: h('p', {}, `Se borran los ${plural(used, 'renglón', 'renglones')} de texto de esta página. Se puede deshacer con ${MOD}Z.`),
            actions: [CANCEL, { label: 'Borrar renglones', value: 'delete', kind: 'danger', focus: true }],
        });

        if (choice !== 'delete') {
            return;
        }
    }

    removeSelection(path, 'borrado');
}

function copySelection(cut) {
    const path = S.selection;
    const kind = selectionKind(path);

    if (!kind) {
        setStatus(`Este elemento no se puede ${cut ? 'cortar' : 'copiar'}`, 'warn');
        return;
    }

    if (kind.type === 'lines') {
        const lines = structuredClone(getAt(S.models, [...path, 'lines']));
        const used = usedLines(lines);

        if (!used) {
            setStatus('Los renglones están vacíos, no hay nada que copiar');
            return;
        }

        S.clipboard = { type: 'lines', lines };
        writeSystemClipboard(lines.map(String).join('\n'));

        if (cut) {
            removeSelection(path, 'cortado');
        } else {
            setStatus(`${plural(used, 'renglón copiado', 'renglones copiados')} · ${MOD}V para pegar`);
        }

        return;
    }

    const value = structuredClone(getAt(S.models, path));
    S.clipboard = { type: 'list', list: kind.list, value };
    writeSystemClipboard(kind.list === 'titles' ? String(asText(value.text) || '') : JSON.stringify(value, null, 2));

    if (cut) {
        removeSelection(path, 'cortado');
    } else {
        setStatus(`${describeItem(kind.list, value)} copiado · ${MOD}V para pegar`);
    }
}

async function pasteClipboard() {
    const clip = S.clipboard;
    const current = currentPage();
    const pagePath = current && current.path;

    if (!clip) {
        setStatus('No hay nada copiado', 'warn');
        return;
    }

    if (!pagePath) {
        setStatus('No se puede pegar en esta página', 'warn');
        return;
    }

    if (clip.type === 'list') {
        const listPath = [...pagePath, clip.list];
        const list = getAt(S.models, listPath) || [];
        const sel = selectionKind(S.selection);
        const index = sel && sel.type === 'list' && sel.list === clip.list && samePath(sel.pagePath, pagePath)
            ? S.selection[S.selection.length - 1] + 1
            : list.length;
        const value = structuredClone(clip.value);

        if (value.offset !== undefined) {
            const taken = new Set(list.filter((el) => el && el.offset !== undefined).map((el) => {
                const { x, y } = parseOffset(el.offset);
                return formatOffset(x, y);
            }));
            const { x } = parseOffset(value.offset);
            let { y } = parseOffset(value.offset);

            if (taken.has(formatOffset(x, y))) {
                while (taken.has(formatOffset(x, y))) {
                    y -= 20;
                }

                value.offset = formatOffset(x, y);
            }
        }

        commit('paste:' + Date.now(), () => {
            const target = getAt(S.models, listPath);
            Array.isArray(target) ? target.splice(index, 0, value) : setAt(S.models, listPath, [value]);
        }, { render: true });
        select([...listPath, index]);
        setStatus(`${describeItem(clip.list, value)} pegado · ${MOD}Z para deshacer`);
        return;
    }

    const linesPath = [...pagePath, 'items', 'lines'];
    const lines = getAt(S.models, linesPath);

    if (!Array.isArray(lines)) {
        setStatus('Esta página no tiene renglones donde pegar', 'warn');
        return;
    }

    let mode = 'replace';
    const used = usedLines(lines);

    if (used) {
        mode = await dialog({
            title: 'Pegar renglones',
            body: h('p', {}, `La página ya tiene ${plural(used, 'renglón', 'renglones')}. ¿Añadir los ${plural(usedLines(clip.lines), 'renglón copiado', 'renglones copiados')} al final o reemplazarlos?`),
            actions: [CANCEL, { label: 'Reemplazar', value: 'replace', kind: 'danger' }, { label: 'Añadir al final', value: 'append', kind: 'primary', focus: true }],
        });

        if (!mode) {
            return;
        }
    }

    const keep = mode === 'append' ? lines.slice(0, lines.length - [...lines].reverse().findIndex((line) => String(line).trim())) : [];
    commit('paste:' + Date.now(), () => setAt(S.models, linesPath, [...structuredClone(keep), ...structuredClone(clip.lines)]), { render: true });
    select([...pagePath, 'items']);
    setStatus(`Renglones pegados${mode === 'append' ? ' al final' : ''} · ${MOD}Z para deshacer`);
}

// ---------- teclado ----------

function onKeyDown(event) {
    const mod = event.metaKey || event.ctrlKey;
    const editing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement && document.activeElement.tagName);

    // Con un diálogo abierto, el teclado es suyo (Enter, Esc, Tab).
    if (S.dialog || (S.inline && mod && event.key.toLowerCase() === 'z')) {
        if (mod && event.key.toLowerCase() === 's') {
            event.preventDefault();
        }

        return;
    }

    if (mod && event.key.toLowerCase() === 's') {
        event.preventDefault();
        reviewAndSave();
    } else if (mod && event.key.toLowerCase() === 'z' && !editing) {
        event.preventDefault();
        event.shiftKey ? redo() : undo();
    } else if (!editing && S.selection && event.key.startsWith('Arrow')) {
        event.preventDefault();
        const step = event.shiftKey ? 10 : 1;
        const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
        moveNode(S.selection, ...moves[event.key], 'nudge:' + S.selection.join('.'));
    } else if (mod && !event.altKey && !editing && !S.inline && !String(window.getSelection() || '')
        && ((['c', 'x'].includes(event.key.toLowerCase()) && S.selection) || (event.key.toLowerCase() === 'v' && S.clipboard))) {
        event.preventDefault();
        event.key.toLowerCase() === 'v' ? pasteClipboard() : copySelection(event.key.toLowerCase() === 'x');
    } else if (!editing && !S.inline && S.selection && (event.key === 'Delete' || event.key === 'Backspace')) {
        event.preventDefault();
        deleteSelection();
    } else if (!editing && !mod && !event.altKey && event.key.toLowerCase() === 'h') {
        event.preventDefault();
        setOpen(!S.open);
    } else if (S.selection && event.key === 'Enter' && [document.body, document.getElementById('gameCanvas')].includes(document.activeElement)) {
        event.preventDefault();
        openInline(S.selection, 0);
    } else if (!editing && event.key === '?') {
        event.preventDefault();
        showShortcuts();
    } else if (!editing && event.key === '/') {
        event.preventDefault();
        els.search.focus();
    } else if (!editing && event.key === 'Escape') {
        if (S.pagesOpen) {
            S.pagesOpen = false;
            renderPanel();
        } else {
            select(null);
        }
    }
}

// ---------- inicio ----------

function attachLayer(layer, deferred = false) {
    if (S.layer) {
        return;
    }

    // Nunca reconstruir dentro del initialize() del engine que nos avisó.
    if (!deferred) {
        setTimeout(() => attachLayer(layer, true), 0);
        return;
    }

    S.layer = layer;
    S.pageIndex = layer.pageId;
    preview();
    renderPanel();
    updateHeader();
    setStatus(`Listo · ${Object.keys(S.models).map((key) => S.meta.files[S.keyToId[key]].path).join(', ')}`);
}

async function init() {
    injectStyles();
    buildShell();
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('beforeunload', (event) => {
        if (isDirty() && !S.closed) {
            event.preventDefault();
        }
    });
    requestAnimationFrame(tick);

    if (adapterError) {
        setStatus(adapterError, 'error');
        return;
    }

    try {
        S.meta = JSON.parse(await api('/meta'));
        await loadAll();
    } catch (error) {
        setStatus('No se pudieron leer los json: ' + error.message, 'error');
        return;
    }

    els.lang.replaceChildren(...S.meta.langs.map((each) => h('option', { value: each, selected: each === lang }, each)));
    els.game.textContent = S.meta.game;

    if (!Object.keys(S.models).length) {
        setStatus(`No hay archivos de info para "${lang}"`, 'error');
        return;
    }

    setStatus('Esperando al juego…');
    renderPanel();

    if (window.__gdpHelpPagesLayer) {
        attachLayer(window.__gdpHelpPagesLayer);
    } else {
        window.addEventListener('gdp:helppages-ready', (e) => attachLayer(e.detail));
    }

    if (import.meta.hot) {
        import.meta.hot.on('info-editor:changed', async ({ lang: changedLang, file }) => {
            const key = S.meta.files[file] && S.meta.files[file].key;

            if (changedLang !== lang || !key) {
                return;
            }

            if (isDirtyKey(key)) {
                setStatus(`${file} cambió en disco, pero tienes cambios sin guardar`, 'warn');
                return;
            }

            await loadKey(key);
            preview();
            renderPanel();
            updateHeader();
            setStatus(`${file} recargado (cambió en disco)`);
        });
    }
}

function injectStyles() {
    const css = `
    html.ie-open #gameCanvas { width: calc(100vw - var(--ie-panel-w, ${PANEL_WIDTH}px)) !important; height: auto !important; }
    .ie-ui, .ie-closed {
        --bg: #17191d; --surface: #1f2228; --surface-2: #262a31; --border: #30353d; --border-strong: #3d434d;
        --text: #e7e9ec; --text-2: #a3a9b3; --text-3: #7d8490; --input: #121418;
        --accent: #4a8fe0; --accent-soft: rgba(74,143,224,.16); --ok: #4fbf7f; --warn: #f2c46d; --danger: #ff7b7b; --changed: #e0a84a;
        font: 12px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: var(--text); }
    .ie-ui * { box-sizing: border-box; }
    .ie-ui [hidden] { display: none !important; }
    .ie-panel { position: fixed; top: 0; right: 0; bottom: 0; width: var(--ie-panel-w, ${PANEL_WIDTH}px); z-index: 100000; display: none;
        flex-direction: column; background: var(--bg); border-left: 1px solid var(--border); box-sizing: border-box; }
    html.ie-open .ie-panel { display: flex; }
    html.ie-open .ie-mini { display: none; }
    .ie-mini { position: fixed; top: 8px; right: 8px; z-index: 100000; display: flex; align-items: center; gap: 6px; padding: 4px;
        background: rgba(23,25,29,.92); border: 1px solid var(--border-strong); border-radius: 8px; box-shadow: 0 6px 20px rgba(0,0,0,.45); }
    .ie-ui .ie-mini-warn { background: #3a2a12; border-color: #7a5a1c; color: var(--warn); }
    @media (max-width: 900px) { .ie-mini .ie-btn-label { display: none; } }

    /* editor de texto sobre el juego */
    .ie-inline { position: fixed; left: 0; top: 0; z-index: 100001; }
    .ie-ui .ie-inline-input { display: block; resize: none; overflow: hidden; line-height: 1.2; padding: 0 4px; min-height: 0; white-space: pre;
        field-sizing: content; width: auto; max-width: calc(100vw - 8px); border-radius: 3px;
        background: rgba(0,0,0,.35); border: 1px dashed rgba(120,170,255,.95); box-shadow: none; caret-color: #fff; }
    .ie-ui .ie-inline-input:focus { border-color: rgba(120,170,255,.95); box-shadow: 0 0 0 2px rgba(74,143,224,.25); }
    .ie-inline-hint { position: absolute; bottom: calc(100% + 4px); left: 0; white-space: nowrap; font-size: 10px; color: var(--text-2);
        background: rgba(18,20,24,.9); border-radius: 4px; padding: 1px 6px; pointer-events: none; }
    .ie-resizer { position: absolute; top: 0; bottom: 0; left: -4px; width: 8px; cursor: col-resize; z-index: 2; touch-action: none; }
    .ie-resizer:hover, html.ie-resizing .ie-resizer { background: rgba(74,143,224,.45); }
    html.ie-resizing, html.ie-resizing * { cursor: col-resize !important; user-select: none !important; }

    /* cabecera */
    .ie-header { padding: 10px 10px 8px; border-bottom: 1px solid var(--border); display: flex; flex-direction: column; gap: 8px; background: var(--bg); }
    .ie-row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
    .ie-toolbar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .ie-group { display: flex; gap: 4px; }
    .ie-joined { gap: 0; }
    .ie-joined > button { border-radius: 0; margin-left: -1px; }
    .ie-joined > button:first-child { border-radius: 6px 0 0 6px; margin-left: 0; }
    .ie-joined > button:last-child { border-radius: 0 6px 6px 0; }
    .ie-grow { flex: 1; }
    .ie-brand { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--text); }
    .ie-brand .ie-icon { color: var(--accent); }
    .ie-game { color: var(--text-2); font-family: ui-monospace, Menlo, monospace; font-size: 11px; padding: 1px 6px; border-radius: 4px; background: var(--surface-2); }
    .ie-game:empty { display: none; }
    .ie-status { color: var(--text-3); min-height: 16px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 11px; }
    .ie-status.ok { color: var(--ok); } .ie-status.error { color: var(--danger); white-space: normal; } .ie-status.warn { color: var(--warn); }

    /* botones */
    .ie-ui button { display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 28px;
        background: var(--surface-2); color: inherit; border: 1px solid var(--border-strong); border-radius: 6px;
        padding: 4px 9px; cursor: pointer; font: inherit; white-space: nowrap; }
    .ie-ui button:hover:not(:disabled) { background: #30353e; border-color: #4a515c; }
    .ie-ui button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    .ie-ui button:disabled { opacity: .4; cursor: default; }
    .ie-ui button.on { background: var(--accent-soft); border-color: var(--accent); color: #cfe2fb; }
    .ie-ui .ie-icon-btn { padding: 4px 7px; }
    .ie-ui .ie-primary { font-weight: 600; }
    .ie-ui .ie-primary:disabled { opacity: 1; color: var(--text-3); background: transparent; border-color: var(--border); }
    .ie-ui .ie-primary:not(:disabled) { background: #2f7d4f; border-color: #3c9a62; color: #fff; }
    .ie-ui .ie-primary:not(:disabled):hover { background: #36905b; }
    .ie-ui .ie-danger:hover:not(:disabled) { background: #5a2626; border-color: #8a3a3a; color: #ffd0d0; }
    .ie-icon { display: inline-flex; flex: none; }
    .ie-icon svg { display: block; }

    /* controles */
    .ie-ui input, .ie-ui select, .ie-ui textarea { background: var(--input); color: inherit; border: 1px solid var(--border-strong);
        border-radius: 5px; padding: 5px 7px; font: inherit; min-width: 0; min-height: 28px; }
    .ie-ui textarea { width: 100%; resize: vertical; line-height: 1.5; }
    .ie-ui input::placeholder, .ie-ui textarea::placeholder { color: var(--text-3); font-style: italic; opacity: 1; }
    .ie-ui input:focus, .ie-ui select:focus, .ie-ui textarea:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-soft); }

    /* cuerpo y páginas */
    .ie-body { overflow-y: auto; padding: 0 10px 12px; display: flex; flex-direction: column; gap: 10px; flex: 1; }
    .ie-pages { position: sticky; top: 0; z-index: 3; background: var(--bg); padding: 10px 0 4px; display: flex; flex-direction: column; gap: 6px; }
    .ie-pages-bar { display: flex; gap: 4px; }
    .ie-ui .ie-page-current { flex: 1; min-width: 0; justify-content: flex-start; text-align: left; }
    .ie-page-current > .ie-icon { margin-left: auto; color: var(--text-3); transition: transform .15s; }
    .ie-page-current.on > .ie-icon { transform: rotate(180deg); }
    .ie-page-num { color: var(--text-3); font-variant-numeric: tabular-nums; flex: none; min-width: 18px; }
    .ie-page-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
    .ie-page-list { max-height: 50vh; overflow-y: auto; background: var(--surface); border: 1px solid var(--border-strong); border-radius: 8px;
        padding: 4px; box-shadow: 0 8px 24px rgba(0,0,0,.45); }
    .ie-page-group + .ie-page-group { margin-top: 4px; padding-top: 4px; border-top: 1px solid var(--border); }
    .ie-page-group-title { display: flex; justify-content: space-between; padding: 4px 6px; color: var(--text-3); font-size: 10px;
        font-weight: 600; text-transform: uppercase; letter-spacing: .06em; }
    .ie-ui .ie-page-item { width: 100%; justify-content: flex-start; background: transparent; border-color: transparent; text-align: left; min-height: 26px; }
    .ie-ui .ie-page-item:hover:not(:disabled) { background: var(--surface-2); border-color: transparent; }
    .ie-ui .ie-page-item.cur { background: var(--accent-soft); color: #cfe2fb; }
    .ie-page-item.ro { color: var(--text-3); }
    .ie-chip { flex: none; font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: var(--text-2);
        background: var(--surface-2); border: 1px solid var(--border); border-radius: 4px; padding: 0 5px; line-height: 16px; }

    /* tarjetas */
    .ie-card { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 10px; display: flex; flex-direction: column; gap: 8px; }
    .ie-card.sel { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
    .ie-card-title { display: flex; align-items: center; gap: 6px; font-weight: 600; color: var(--text); cursor: pointer; min-width: 0; }
    .ie-card.sel .ie-card-title .ie-chip { background: var(--accent-soft); border-color: var(--accent); color: #cfe2fb; }
    .ie-card-name { color: var(--text-2); font-weight: 400; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ie-summary { list-style: none; user-select: none; }
    .ie-summary::-webkit-details-marker { display: none; }
    .ie-summary > .ie-icon { color: var(--text-3); transition: transform .15s; }
    details[open] > .ie-summary > .ie-icon { transform: rotate(90deg); }
    .ie-summary .ie-muted { font-weight: 400; }
    .ie-subtitle { color: var(--text-2); font-weight: 600; margin-top: 2px; padding-top: 8px; border-top: 1px solid var(--border); }

    /* campos */
    .ie-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px 10px; }
    .ie-field { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
    .ie-wide { grid-column: 1 / -1; }
    .ie-label { display: flex; align-items: center; gap: 4px; min-height: 18px; }
    .ie-label > label { color: var(--text-2); font-size: 11px; cursor: pointer; }
    .ie-set .ie-label > label { color: var(--text); }
    .ie-changed .ie-label > label::after { content: ""; display: inline-block; width: 6px; height: 6px; margin-left: 5px; border-radius: 50%;
        background: var(--changed); vertical-align: middle; }
    .ie-changed .ie-input > input:not([type=color]), .ie-changed .ie-input > select, .ie-changed .ie-input > textarea { border-color: rgba(224,168,74,.55); }
    .ie-ui .ie-reset { visibility: hidden; margin-left: auto; min-height: 18px; padding: 0 4px; background: transparent; border-color: transparent; color: var(--text-3); }
    .ie-ui .ie-reset:hover:not(:disabled) { background: var(--surface-2); border-color: transparent; color: var(--text); }
    .ie-set:hover .ie-reset, .ie-set:focus-within .ie-reset, .ie-set.ie-changed .ie-reset { visibility: visible; }
    .ie-input { display: flex; gap: 4px; }
    .ie-input > input, .ie-input > select, .ie-input > textarea { flex: 1; width: 100%; }
    .ie-ui .ie-color input[type=color] { flex: 0 0 30px; width: 30px; padding: 2px; cursor: pointer; }
    .ie-xy input { width: 50%; }
    .ie-hint { color: var(--text-3); font-size: 11px; font-style: italic; overflow-wrap: anywhere; }
    .ie-hint summary { cursor: pointer; }
    .ie-hint pre { white-space: pre-wrap; font-style: normal; margin: 4px 0 0; }
    .ie-base[open] { display: flex; flex-direction: column; gap: 4px; }
    .ie-base select { max-width: 100%; font-style: normal; }
    .ie-base-note { font-style: normal; }
    .ie-base-note.warn, .ie-base-count { color: var(--warn); }
    .ie-muted { color: var(--text-3); }
    .ie-lines, .ie-raw { font-family: ui-monospace, Menlo, monospace; font-size: 12px; white-space: pre; overflow-x: auto; }
    .ie-symbol { display: grid; grid-template-columns: 70px 1fr 1fr 1fr 28px; gap: 6px; align-items: end; }
    .ie-symbol code { padding-bottom: 7px; overflow: hidden; text-overflow: ellipsis; }
    /* acciones de página de reglas */
    .ie-page-actions { display: flex; gap: 4px; align-items: center; flex-wrap: wrap; }
    .ie-page-actions > .ie-muted { margin-right: auto; font-variant-numeric: tabular-nums; }
    .ie-ui .ie-page-actions button { padding: 3px 8px; }
    .ie-add-actions { justify-content: flex-end; }

    /* renglones usados / que caben */
    .ie-capacity { display: flex; gap: 8px; align-items: center; font-variant-numeric: tabular-nums; }
    .ie-capacity-bar { flex: 1; height: 6px; border-radius: 3px; background: var(--surface-2); overflow: hidden; }
    .ie-capacity-bar > span { display: block; height: 100%; background: var(--ok); }
    .ie-capacity-count { font-weight: 600; }
    .ie-capacity-note { color: var(--text-3); }
    .ie-capacity.full .ie-capacity-bar > span { background: var(--warn); }
    .ie-capacity.over .ie-capacity-bar > span { background: var(--danger); }
    .ie-capacity.over .ie-capacity-count, .ie-capacity.over .ie-capacity-note { color: var(--danger); }
    .ie-reflow { display: flex; flex-wrap: wrap; gap: 6px; }
    .ie-reflow:empty { display: none; }
    .ie-warning-row { display: flex; gap: 4px; }
    .ie-warning-row .ie-warning { flex: 1; min-width: 0; }
    .ie-ui .ie-warning-fix { flex: none; }

    .ie-warnings { display: flex; flex-direction: column; gap: 4px; }
    .ie-warnings:empty { display: none; }
    .ie-ui .ie-warning { justify-content: flex-start; text-align: left; white-space: normal; background: #3a2a12; border-color: #7a5a1c; color: var(--warn); }

    /* sin traducir */
    .ie-flag { display: none; font-size: 10px; font-weight: 600; color: var(--warn); background: #4a3512; border: 1px solid #7a5a1c; border-radius: 4px; padding: 0 5px; line-height: 15px; }
    .ie-untranslated .ie-flag { display: inline-block; }
    .ie-untranslated .ie-input > textarea { border-color: #7a5a1c; }

    /* diálogos */
    .ie-dialog { padding: 0; border: 1px solid var(--border-strong); border-radius: 12px; background: var(--surface); color: var(--text);
        width: min(560px, calc(100vw - 32px)); max-height: calc(100vh - 64px); box-shadow: 0 20px 60px rgba(0,0,0,.6); }
    .ie-dialog::backdrop { background: rgba(8,9,12,.6); }
    .ie-dialog-box { display: flex; flex-direction: column; max-height: calc(100vh - 66px); }
    .ie-dialog h2 { margin: 0; padding: 16px 18px 0; font-size: 15px; }
    .ie-dialog-body { padding: 10px 18px; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; }
    .ie-dialog-body p { margin: 0; }
    .ie-dialog-actions { display: flex; justify-content: flex-end; gap: 8px; padding: 12px 18px 16px; border-top: 1px solid var(--border); }
    .ie-dialog .ie-danger { color: #ffb3b3; border-color: #6a3030; }
    .ie-dialog-details > summary { cursor: pointer; color: var(--text-2); margin-bottom: 8px; }
    .ie-changes { display: flex; flex-direction: column; gap: 12px; }
    .ie-changes-file { display: flex; flex-direction: column; gap: 4px; }
    .ie-changes-head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; padding-bottom: 4px; border-bottom: 1px solid var(--border); }
    .ie-changes-head code { color: var(--text); font-size: 11px; }
    .ie-change { padding: 6px 8px; border-radius: 6px; cursor: pointer; display: flex; flex-direction: column; gap: 3px; }
    .ie-change:hover, .ie-change:focus-visible { background: var(--surface-2); outline: none; }
    .ie-change-path { color: var(--text-2); font-size: 11px; }
    .ie-change-values { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-family: ui-monospace, Menlo, monospace; font-size: 11px; }
    .ie-change-values .ie-icon { color: var(--text-3); }
    .ie-change .ie-del { color: #ff9b9b; overflow-wrap: anywhere; }
    .ie-change-values .ie-del { text-decoration: line-through; text-decoration-color: rgba(255,155,155,.5); }
    .ie-change .ie-add { color: #7fdca4; overflow-wrap: anywhere; }
    .ie-lines-diff { font-family: ui-monospace, Menlo, monospace; font-size: 11px; white-space: pre-wrap; }

    /* búsqueda */
    .ie-search { position: relative; display: flex; align-items: center; }
    .ie-search > .ie-icon { position: absolute; left: 9px; color: var(--text-3); pointer-events: none; }
    .ie-ui .ie-search > input { flex: 1; padding-left: 28px; }
    .ie-search-results { position: absolute; top: calc(100% + 4px); left: 0; right: 0; z-index: 10; max-height: 60vh; overflow-y: auto;
        background: var(--surface); border: 1px solid var(--border-strong); border-radius: 8px; padding: 4px; box-shadow: 0 8px 24px rgba(0,0,0,.45); }
    .ie-search-count { padding: 4px 8px 6px; color: var(--text-3); font-size: 11px; }
    .ie-search-item { padding: 6px 8px; border-radius: 6px; cursor: pointer; display: flex; flex-direction: column; gap: 2px; }
    .ie-search-item.act, .ie-search-item:hover { background: var(--surface-2); }
    .ie-search-item.act { box-shadow: inset 2px 0 0 var(--accent); }
    .ie-search-meta { display: flex; align-items: center; gap: 6px; font-size: 11px; color: var(--text-2); min-width: 0; white-space: nowrap; overflow: hidden; }
    .ie-search-text { overflow-wrap: anywhere; color: var(--text); }
    .ie-search-text mark { background: rgba(242,196,109,.3); color: inherit; border-radius: 2px; padding: 0 1px; }

    /* hover tarjeta <-> juego, scrub */
    .ie-card.hov:not(.sel) { border-color: rgba(120,170,255,.6); }
    .ie-ui .ie-scrub { cursor: ew-resize; user-select: none; }
    .ie-ui .ie-xy-scrub { cursor: move; }
    html.ie-scrubbing, html.ie-scrubbing * { cursor: ew-resize !important; user-select: none !important; }

    /* tarjetas plegables */
    .ie-ui .ie-card-title { width: 100%; min-height: 0; padding: 0; border: none; background: none; justify-content: flex-start; text-align: left; font-weight: 600; }
    .ie-ui .ie-card-title:hover:not(:disabled) { background: none; border: none; }
    .ie-card-title > .ie-icon { color: var(--text-3); transition: transform .15s; transform: rotate(90deg); }
    .ie-collapsed .ie-card-title > .ie-icon { transform: none; }
    .ie-card-body { display: flex; flex-direction: column; gap: 8px; }
    .ie-collapsed .ie-card-body { display: none; }
    .ie-card-preview { display: none; color: var(--text-3); font-weight: 400; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
    .ie-collapsed .ie-card-preview { display: inline; }
    .ie-collapsed { padding-top: 8px; padding-bottom: 8px; }

    /* ayuda de atajos */
    .ie-shortcuts { width: 100%; border-collapse: collapse; }
    .ie-shortcuts td { padding: 5px 0; border-bottom: 1px solid var(--border); vertical-align: top; }
    .ie-shortcuts td:first-child { white-space: nowrap; padding-right: 16px; width: 1%; }
    .ie-shortcuts tr:last-child td { border-bottom: none; }
    .ie-shortcuts th.ie-shortcuts-group { text-align: left; color: var(--text-3); font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: .06em; padding: 14px 0 4px; }
    .ie-shortcuts tr:first-child th.ie-shortcuts-group { padding-top: 0; }
    .ie-ui kbd { display: inline-block; min-width: 20px; padding: 1px 5px; border: 1px solid var(--border-strong); border-bottom-width: 2px; border-radius: 4px;
        background: var(--surface-2); font: 11px/16px ui-monospace, Menlo, monospace; text-align: center; color: var(--text); }

    /* modo compacto: menos espacio, controles más bajos y botones solo con icono */
    html.ie-compact .ie-ui { font-size: 11px; }
    html.ie-compact .ie-header { padding: 6px 8px; gap: 6px; }
    html.ie-compact .ie-brand strong, html.ie-compact .ie-btn-label, html.ie-compact .ie-help { display: none; }
    html.ie-compact .ie-ui button { min-height: 24px; padding: 2px 6px; gap: 4px; }
    html.ie-compact .ie-ui .ie-card-title { min-height: 0; padding: 0; }
    html.ie-compact .ie-ui .ie-reset { min-height: 16px; padding: 0 3px; }
    html.ie-compact .ie-ui input, html.ie-compact .ie-ui select, html.ie-compact .ie-ui textarea { min-height: 24px; padding: 3px 5px; }
    html.ie-compact .ie-ui .ie-color input[type=color] { flex-basis: 24px; width: 24px; }
    html.ie-compact .ie-ui .ie-search > input { padding-left: 26px; }
    html.ie-compact .ie-search > .ie-icon { left: 8px; }
    html.ie-compact .ie-body { padding: 0 8px 8px; gap: 6px; }
    html.ie-compact .ie-pages { padding: 6px 0 2px; }
    html.ie-compact .ie-card { padding: 7px 8px; gap: 6px; border-radius: 6px; }
    html.ie-compact .ie-card-body { gap: 6px; }
    html.ie-compact .ie-collapsed { padding-top: 5px; padding-bottom: 5px; }
    html.ie-compact .ie-grid { grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 5px 8px; }
    html.ie-compact .ie-field { gap: 1px; }
    html.ie-compact .ie-label { min-height: 16px; }
    html.ie-compact .ie-label > label { font-size: 10px; }
    html.ie-compact .ie-subtitle { padding-top: 6px; margin-top: 0; }
    html.ie-compact .ie-lines, html.ie-compact .ie-raw { font-size: 11px; }
    html.ie-compact .ie-symbol { grid-template-columns: 56px 1fr 1fr 1fr 24px; gap: 4px; }
    html.ie-compact .ie-chip { font-size: 9px; line-height: 14px; padding: 0 4px; }
    /* panel muy angosto: que la primera fila de la cabecera entre en una línea */
    .ie-panel { container-type: inline-size; }
    @container (max-width: 300px) {
        .ie-game { display: none; }
        .ie-ui .ie-lang { max-width: 64px; }
        .ie-header .ie-row { gap: 4px; }
    }

    /* pantalla de cerrado */
    .ie-closed { position: fixed; inset: 0; z-index: 100001; background: rgba(10,11,14,.92); display: flex;
        align-items: center; justify-content: center; font-size: 14px; }
    .ie-closed-box { background: var(--surface); border: 1px solid var(--border-strong); border-radius: 10px; padding: 24px 28px; max-width: 460px; }
    .ie-closed-box strong { font-size: 18px; }
    .ie-closed-box code { display: block; color: var(--ok); margin-top: 4px; }

    /* overlay sobre el juego */
    .ie-overlay { position: fixed; inset: 0; pointer-events: none; z-index: 99999; }
    .ie-box { position: absolute; left: 0; top: 0; border: 1px dashed rgba(120,170,255,.35); }
    .ie-box-hover { border: 1px solid rgba(120,170,255,.9); }
    .ie-box-sel { border: 2px solid #4a8fe0; background: rgba(74,143,224,.08); }
    .ie-box-warn { border: 2px solid #ff9d3c; }
    `;

    document.head.append(h('style', {}, css));
}

init();
