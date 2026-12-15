// Where the prompter is showing right now: the app's own window, or the
// floating always-on-top window. Anything that looks up prompter elements,
// measures the window or waits on a timer goes through here, because the
// prompter's elements move between the two documents and the app's own window
// slows its timers right down once it is covered or minimised.

let floatWin: Window | null = null;

export function setFloatWindow(w: Window | null): void { floatWin = w; }
export function isFloating(): boolean { return floatWin !== null; }
export function viewWin(): Window { return floatWin ?? window; }
export function viewDoc(): Document { return viewWin().document; }

/** Find an element in whichever window holds it. */
export function byId<T extends HTMLElement = HTMLElement>(id: string): T | null {
    return ((floatWin?.document.getElementById(id) ?? document.getElementById(id)) as T | null);
}

/** Same, for every match across both windows. */
export function allInView<T extends HTMLElement = HTMLElement>(selector: string): T[] {
    const found = [...document.querySelectorAll<T>(selector)];
    return floatWin ? [...floatWin.document.querySelectorAll<T>(selector), ...found] : found;
}

/** setTimeout on the visible window. Returns a cancel function, since timer ids aren't shared between windows. */
export function later(fn: () => void, ms: number): () => void {
    const w = viewWin();
    const id = w.setTimeout(fn, ms);
    return () => w.clearTimeout(id);
}
