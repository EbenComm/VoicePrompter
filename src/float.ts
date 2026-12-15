// Keep on top: moves the live prompter into Chrome's Document Picture-in-Picture
// window, which stays above every other app (Teams, Zoom, full-size browsers).
// The elements are moved, not copied, so the mic, position and timers carry on.
import { state } from './state';
import { setFloatWindow, isFloating, viewWin, byId } from './view';
import { attachView, refreshLayout, showToast, hideToast, tick } from './interview';
import { closeScriptList } from './script-switcher';
import { isArtifactHost } from './speech';
import { autoScrollManager } from './autoscroll';

const SIZE_KEY = 'vp_float_size';
// Asked for once per launch: Chrome only puts the window back where it was
// dragged to if the same size is requested each time.
let requestedSize: { width: number; height: number } | null = null;
// Chrome takes some of the requested size for its own bars. Measured on the
// first opening and added back when saving, or the strip would shrink a little
// every launch.
let chromeTakes: { width: number; height: number } | null = null;
let opening = false;

export function canFloat(): boolean {
    return 'documentPictureInPicture' in window && window.top === window && !isArtifactHost();
}

function startSize() {
    if (requestedSize) return requestedSize;
    let saved: any = null;
    try { saved = JSON.parse(localStorage.getItem(SIZE_KEY) || 'null'); } catch { /* storage unavailable */ }
    const ok = saved && saved.width >= 240 && saved.height >= 80;
    requestedSize = ok ? { width: saved.width, height: saved.height }
        : { width: Math.round(Math.min(900, screen.availWidth * 0.6)), height: 240 };
    return requestedSize;
}

function copyStyles(to: Document) {
    for (const sheet of [...document.styleSheets]) {
        try {
            const style = to.createElement('style');
            style.textContent = [...sheet.cssRules].map(r => r.cssText).join('\n');
            to.head.appendChild(style);
        } catch {
            // Fonts from another site: their rules can't be read, so link to them
            if (!sheet.href) continue;
            const link = to.createElement('link');
            link.rel = 'stylesheet';
            link.href = sheet.href;
            to.head.appendChild(link);
        }
    }
}

export async function toggleFloat(): Promise<void> {
    if (isFloating()) { closeFloat(); return; }
    if (opening) return;
    if (!canFloat()) { showToast('Keeping the strip on top needs Chrome or Edge on a computer.'); return; }
    if (state.isVideoMode) { showToast('Turn video mode off first, then keep the strip on top.'); return; }
    opening = true;
    let win: Window;
    try {
        win = await (window as any).documentPictureInPicture.requestWindow(startSize());
    } catch (e) {
        console.error('Floating window refused:', e);
        showToast('Chrome didn’t open the floating window. Click the keep on top button to try again.');
        return;
    } finally {
        opening = false;
    }
    const box = byId('prompterContainer')!;
    if (box.classList.contains('hidden')) { win.close(); return; } // went back to the editor meanwhile
    hideToast();

    const doc = win.document;
    doc.title = 'VoicePrompter';
    doc.documentElement.lang = document.documentElement.lang;
    copyStyles(doc);
    doc.body.className = document.body.className;
    doc.body.classList.remove('strip-awake', 'screen-rotated');
    doc.body.classList.add('is-floating');
    for (const p of ['background-color', 'color', '--base-color']) {
        doc.body.style.setProperty(p, document.body.style.getPropertyValue(p));
    }
    doc.body.appendChild(box);
    setFloatWindow(win);
    document.getElementById('floatPlaceholder')?.classList.remove('hidden');
    updateFloatButton();
    attachView(win);
    win.setInterval(tick, 250);
    doc.addEventListener('click', () => window.dispatchEvent(new Event('click')));
    win.addEventListener('resize', () => {
        window.dispatchEvent(new Event('vp-strip-change')); // keeps the controls at the bottom
        if (!chromeTakes) return; // still opening
        try {
            localStorage.setItem(SIZE_KEY, JSON.stringify({
                width: win.innerWidth + chromeTakes.width, height: win.innerHeight + chromeTakes.height
            }));
        } catch { /* storage unavailable */ }
    });
    if (!chromeTakes) {
        const asked = requestedSize!;
        const taken = (a: number, got: number) => Math.max(0, Math.min(120, a - got));
        win.setTimeout(() => {
            chromeTakes = { width: taken(asked.width, win.innerWidth), height: taken(asked.height, win.innerHeight) };
        }, 500);
    }
    // Closed with its own X or "back to tab" button
    win.addEventListener('pagehide', bringBack);
    autoScrollManager.followView();
    refreshLayout();
}

/** Put the prompter back in the app's window. Safe to call twice. */
function bringBack(): void {
    if (!isFloating()) return;
    const box = byId('prompterContainer')!;
    closeScriptList();
    hideToast();
    setFloatWindow(null);
    document.body.insertBefore(box, document.getElementById('floatPlaceholder'));
    document.getElementById('floatPlaceholder')?.classList.add('hidden');
    updateFloatButton();
    autoScrollManager.followView();
    refreshLayout();
}

export function closeFloat(): void {
    if (!isFloating()) return;
    const win = viewWin();
    bringBack();
    win.close();
}

function updateFloatButton() {
    const b = byId('floatBtn');
    if (!b) return;
    const label = isFloating() ? 'Back to the app window (F)' : 'Keep on top of other apps (F)';
    b.title = label;
    b.setAttribute('aria-label', label);
    b.setAttribute('aria-pressed', String(isFloating()));
    const back = byId('resetAppBtn')!;
    back.title = isFloating() ? 'Recent scripts' : 'Back to Editor';
    back.setAttribute('aria-label', back.title);
}

export function initFloat(): void {
    const ok = canFloat();
    byId('floatBtn')!.classList.toggle('hidden', !ok);
    byId('startFloatingBtn')!.classList.toggle('hidden', !ok);
    byId('floatBtn')!.addEventListener('click', toggleFloat);
    document.getElementById('floatReturnBtn')!.addEventListener('click', closeFloat);
    updateFloatButton();
}
