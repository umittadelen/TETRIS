// Helpers for both pages
const $ = id => document.getElementById(id);
function make(tag, className, text = '') {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    return el;
}

// Fills a score list, or shows that there are no scores
function showRows(id, rows) {
    $(id).replaceChildren(...rows);
    $('no-scores').hidden = rows.length > 0;
}

// Keeps the pixel font sharp. A font pixel must cover a whole number of screen
// pixels, and text must start exactly on one, whatever the display scaling is.
(function () {
    // CSS size of one font pixel for small, normal, large and title text
    const SIZES = { small: 1.7, normal: 2, large: 5, title: 8, titlePhone: 6 };

    function setSizes() {
        const dpr = window.devicePixelRatio || 1, phone = window.innerWidth <= 600;
        const set = (name, px) => document.documentElement.style.setProperty(name, px + 'px');
        for (const name of ['small', 'normal', 'large', 'title'])
            set('--px-' + name, Math.max(1, Math.round(SIZES[phone && name === 'title' ? 'titlePhone' : name] * dpr)) / dpr);
        set('--dot', 1 / dpr);
        // Smallest step that is whole in both CSS and device pixels (4px at 125%)
        let step = 1;
        while (step < 8 && Math.abs(step * dpr - Math.round(step * dpr)) > 0.001) step++;
        set('--step', step);
    }

    // Centring often puts text on half pixels: nudge it back on
    const BOXES = '#game-wrapper, .box, button, .field, .field input, .mobile-mini-box, table';
    const TEXTS = '.small, .normal:not(.rolling), .large, .line, .help > *, h1 > span, button, #highscores-list > li, td';
    const range = document.createRange();

    function snap(el, rect) {
        if (!rect.width) return false;
        let moved = false;
        const dpr = window.devicePixelRatio || 1;
        for (const [edge, prop] of [['left', '--nudge-x'], ['top', '--nudge-y']]) {
            const off = Math.round(rect[edge] * dpr) / dpr - rect[edge];
            if (Math.abs(off) < 0.02) continue;
            const old = parseFloat(el.style.getPropertyValue(prop)) || 0;
            let now = old + off;
            if (Math.abs(now) > 1) now %= 1 / dpr;      // never drift
            now = Math.ceil(now * 64) / 64;             // browsers lay out in 1/64 px, so round up
            if (now === old) continue;
            moved = true;
            el.style.setProperty(prop, now + 'px');
            el.classList.add('nudged');
        }
        return moved;
    }

    let passes = 0;
    function snapAll() {
        queued = 0;
        let moved = false;
        for (const el of document.querySelectorAll(BOXES)) moved = snap(el, el.getBoundingClientRect()) || moved;
        for (const el of document.querySelectorAll(TEXTS)) {
            let target = el;
            if (el.matches('button')) {
                // The box is snapped already, but its centred label can still be off
                const text = [...el.childNodes].find(n => n.nodeType === 3 && n.textContent.trim());
                if (text) {
                    const span = make('span', 'label', text.textContent.trim());
                    text.replaceWith(span);
                }
                target = el.querySelector('.label');
                if (!target) continue;
            }
            range.selectNodeContents(target);
            moved = snap(target, range.getBoundingClientRect()) || moved;
        }
        // Moving one thing can shift another: repeat until it settles
        if (moved && ++passes < 6) queued = setTimeout(snapAll, 0); else passes = 0;
    }

    let queued = 0;
    window.snapText = () => { if (!queued) queued = setTimeout(snapAll, 60); };

    setSizes();
    window.addEventListener('resize', () => { setSizes(); window.snapText(); });
    document.addEventListener('DOMContentLoaded', () => {
        if (navigator.userAgent.includes('Windows')) {
            document.body.insertAdjacentHTML('beforeend', `<svg width="0" height="0" style="position:absolute" aria-hidden="true">
                <filter id="hard-text" x="-.2" y="-.5" width="1.4" height="2" color-interpolation-filters="sRGB">
                <feComponentTransfer><feFuncA type="discrete" tableValues="0 1"/></feComponentTransfer></filter></svg>`);
            document.documentElement.classList.add('hard-text');
        }
        window.snapText();
        document.fonts.ready.then(window.snapText);
        // Screens opening, closing or finishing an animation
        for (const el of document.querySelectorAll('#overlay, #pause-overlay, #scores-body'))
            new MutationObserver(window.snapText).observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'hidden'] });
    });
})();
