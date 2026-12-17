// Counts one visit per page load with GoatCounter (no cookies, nothing stored).
// Sends only a page name, plus the tester code if the link has one (?t=T01).
// No outside script is loaded, so the counter can't see scripts or the mic.
const COUNTER = 'https://ebencomm.goatcounter.com/count';
const OFF_KEY = 'vp_no_count';

/** Page name to count: "/prompter", or "/prompter/T01" for a tester's link. */
export function visitPath(search: string): string {
    const code = new URLSearchParams(search).get('t') || '';
    return /^t\d{1,3}$/i.test(code) ? `/prompter/${code.toUpperCase()}` : '/prompter';
}

export function countVisit(): void {
    try {
        // ?count=off stops this browser being counted (the owner's own visits); ?count=on undoes it
        const choice = new URLSearchParams(location.search).get('count');
        if (choice === 'off') localStorage.setItem(OFF_KEY, '1');
        if (choice === 'on') localStorage.removeItem(OFF_KEY);
        if (localStorage.getItem(OFF_KEY)) return;
    } catch { /* storage unavailable */ }
    if (location.hostname !== 'ebencomm.github.io' || navigator.webdriver) return;
    const q = new URLSearchParams({ p: visitPath(location.search), t: 'VoicePrompter', s: `${screen.width},${screen.height},${devicePixelRatio || 1}`, rnd: String(Date.now()) });
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.src = `${COUNTER}?${q}`;
}
