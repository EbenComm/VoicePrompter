// Interview edition: answer-by-answer navigation, per-answer timer with a
// target length and pace marker, notes-file loading and saved settings.
import { state } from './state';
import { updateHighlight, scrollToCurrent, advancePastSkipped, moveLine, coverCutLine } from './render';
import { describeScript } from './script-parser';
import { closeScriptList } from './script-switcher';
import { viewWin, viewDoc, byId, allInView, later } from './view';

const SETTINGS_KEY = 'vp_interview_settings';
const $ = <T extends HTMLElement = HTMLElement>(id: string) => byId<T>(id) as T;

// ── Saved settings ────────────────────────────────────────────────────────
export function loadInterviewSettings(): void {
    try {
        const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
        if (saved) {
            Object.assign(state.interview, saved.interview || {});
            if (saved.config) Object.assign(state.config, saved.config);
            // v2: voice commands now start off (they could fire on the panel's own words)
            if ((saved.v ?? 1) < 2) state.config.voiceCommandsEnabled = false;
            // v3: line position default moved from 35% to 15% (nearer the webcam)
            if ((saved.v ?? 1) < 3 && state.config.activeLinePosition === 35) state.config.activeLinePosition = 15;
            if (saved.language) state.languageSetting = saved.language;
        }
    } catch { /* storage unavailable */ }
}

export function saveInterviewSettings(): void {
    try {
        const { fontSize, lineHeight, margin, textColor, bgColor, textAlign, fontFamily, paragraphSpacing,
            activeLinePosition, lookaheadWords, dockOpacity, voiceCommandsEnabled, highlightActiveWord,
            smoothAnimations, scrollingMode, scrollSpeed } = state.config;
        localStorage.setItem(SETTINGS_KEY, JSON.stringify({
            v: 3,
            interview: state.interview,
            config: { fontSize, lineHeight, margin, textColor, bgColor, textAlign, fontFamily, paragraphSpacing,
                activeLinePosition, lookaheadWords, dockOpacity, voiceCommandsEnabled, highlightActiveWord,
                smoothAnimations, scrollingMode, scrollSpeed },
            language: state.languageSetting
        }));
    } catch { /* storage unavailable */ }
}

// ── Toast ────────────────────────────────────────────────────────────────
let cancelToast: (() => void) | null = null;
export function showToast(msg: string, ms = 5000, sticky = false): void {
    // While the prompter is open, messages go in the answer bar, never over the script
    const prompterOpen = !byId('prompterContainer')?.classList.contains('hidden');
    const bar = $('barStatus');
    if (prompterOpen && bar) {
        bar.textContent = msg.replace(/\s*\([a-z_-]+\)\s*$/i, '');
        bar.title = msg;
        bar.classList.toggle('is-alert', sticky);
        bar.classList.remove('hidden');
        fitBar();
        cancelToast?.();
        cancelToast = sticky ? null : later(() => { bar.classList.add('hidden'); fitBar(); }, ms);
        return;
    }
    const t = $('vpToast');
    if (!t) return;
    t.textContent = msg;
    t.classList.toggle('is-sticky', sticky);
    t.classList.remove('hidden');
    cancelToast?.();
    cancelToast = sticky ? null : later(() => t.classList.add('hidden'), ms);
}
export function hideToast(): void {
    $('vpToast')?.classList.add('hidden');
    $('barStatus')?.classList.add('hidden');
    fitBar();
}

// ── Sections ─────────────────────────────────────────────────────────────
export function currentSection(): number {
    const w = state.scriptWords[Math.min(state.currentIndex, state.scriptWords.length - 1)];
    return w?.section ?? 0;
}

function lastSpeakable(si: number): number {
    const s = state.sections[si];
    for (let i = s.end; i >= s.start; i--) if (!state.scriptWords[i].skip) return i;
    return s.start;
}

function sectionFinished(si: number): boolean {
    return state.sections[si] && state.currentIndex > lastSpeakable(si);
}

let shownSection = -1;
let shownCue = '';

/** The slide cue you have reached in this answer, e.g. "Slide 2 – Risks". */
function currentCue(): string {
    const s = state.sections[currentSection()];
    if (!s) return '';
    for (let i = Math.min(state.currentIndex, s.end); i >= s.start; i--) {
        const cue = state.scriptWords[i]?.cue;
        if (cue) return cue;
    }
    return '';
}

/** Called after every move through the script. */
export function onPositionChanged(): void {
    const si = currentSection();
    if (si !== shownSection) {
        shownSection = si;
        applyFocusMode();
        renderBar();
        if (state.interview.focusMode) later(scrollToCurrent, 30);
    } else if (currentCue() !== shownCue) {
        renderBar();
    }
    renderTimer();
}

/** delta: +1 next answer, -1 previous answer, 0 restart this answer */
export function goToSection(delta: number, absolute?: number): void {
    if (!state.sections.length) return;
    const cur = currentSection();
    let target = absolute ?? cur + delta;
    // "previous" after reading some of this answer goes to its start first;
    // otherwise (nothing read yet, notes don't count) to the previous answer
    if (absolute === undefined && delta < 0 && wordsRead(cur) >= 3 && !sectionFinished(cur)) target = cur;
    target = Math.max(0, Math.min(state.sections.length - 1, target));
    state.currentIndex = state.sections[target].start;
    advancePastSkipped();
    shownSection = -1;
    onPositionChanged();
    updateHighlight();
    scrollToCurrent();
}

export function applyFocusMode(): void {
    const si = currentSection();
    allInView('.section-block').forEach(el => {
        const i = Number(el.dataset.section);
        el.classList.toggle('hidden', state.interview.focusMode && i !== si);
    });
    const endNote = $('focusEndNote');
    if (endNote) endNote.classList.toggle('hidden', !state.interview.focusMode || si >= state.sections.length - 1);
}

// ── Answer bar ───────────────────────────────────────────────────────────
const fmt = (sec: number) => {
    const s = Math.max(0, Math.round(sec));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function renderBar(): void {
    const bar = $('answerBar');
    if (!bar) return;
    const n = state.sections.length;
    const multi = n > 1;
    // Arrows are only useful when there is another answer to go to
    $('answerNav').classList.toggle('hidden', !multi);
    $('answerNavNext').classList.toggle('hidden', !multi);
    if (!n) return;
    const si = currentSection();
    const s = state.sections[si];
    const title = multi ? `${si + 1}/${n}  ${s.title || 'Untitled'}` : (s.title || 'Your script');
    // The slide cue goes first, unless the title already says the same thing.
    // It is only shown in strip mode, where the script itself hides it.
    shownCue = currentCue();
    const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const cue = shownCue && !norm(s.title).includes(norm(shownCue)) ? shownCue : '';
    const titleEl = $('answerTitle');
    const cueEl = titleEl.ownerDocument.createElement('span');
    cueEl.className = 'bar-cue';
    cueEl.textContent = cue;
    const nameEl = titleEl.ownerDocument.createElement('span');
    nameEl.className = 'bar-name';
    nameEl.textContent = title;
    titleEl.replaceChildren(...(cue ? [cueEl, nameEl] : [nameEl]));
    titleEl.classList.toggle('has-cue', !!cue);
    titleEl.classList.toggle('is-untitled', !multi && !s.title);
    // Hovering shows the whole question when the bar is too narrow for it
    const full = cue ? `${cue}\n${title}` : title;
    titleEl.title = multi ? `${full}\nClick to show all answers` : full;
    ($('answerPrev') as HTMLButtonElement).disabled = si === 0;
    ($('answerNext') as HTMLButtonElement).disabled = si === n - 1;
    fitBar();
}

/** The question comes first: if the strip is too narrow for it, drop the target from the timer. */
export function fitBar(): void {
    const bar = $('answerBar');
    const title = $('answerTitle');
    if (!bar || !title) return;
    bar.classList.toggle('no-timer', !state.interview.showTimer);
    bar.classList.remove('is-tight');
    if ((isStripMode() || state.isVideoMode) && title.scrollWidth > title.clientWidth) bar.classList.add('is-tight');
}

function renderTimer(): void {
    if (!state.sections.length) return;
    const si = currentSection();
    const s = state.sections[si];
    const used = (state.sectionTimes[si] || 0) / 1000;
    const target = s.targetSec;
    const timer = $('answerTimer');
    const usedText = fmt(used), targetText = ` / ${fmt(target)}`;
    const [usedEl, targetEl] = [...timer.children] as HTMLElement[];
    if (usedEl.textContent !== usedText || targetEl.textContent !== targetText) {
        usedEl.textContent = usedText;
        targetEl.textContent = targetText;
        timer.title = `${usedText}${targetText} (time on this answer / target). Click to reset.`;
    }
    const ratio = target ? used / target : 0;
    timer.dataset.level = ratio >= 1 ? 'over' : ratio >= 0.8 ? 'near' : 'ok';

    // Pace: how far through the words vs how far through the time
    const read = wordsRead(si);
    const done = s.speakable ? read / s.speakable : 0;
    ($('paceFill') as HTMLElement).style.width = `${Math.min(100, done * 100)}%`;
    ($('paceMark') as HTMLElement).style.left = `${Math.min(100, ratio * 100)}%`;
    const pace = $('paceLabel');
    if (!read && state.isListening) pace.textContent = 'Timer starts on your first word';
    else if (state.isListening && offScript() && !sectionFinished(si)) pace.textContent = 'Timer paused: not reading from this answer';
    else if (used < 8 || !s.speakable) pace.textContent = '';
    else if (sectionFinished(si)) pace.textContent = ratio > 1 ? `Done, ${fmt(used - target)} over` : `Done, ${fmt(target - used)} to spare`;
    else if (done - ratio > 0.12) pace.textContent = 'Ahead of time: you can slow down';
    else if (ratio - done > 0.12) pace.textContent = 'Behind time: pick up the pace';
    else pace.textContent = 'On pace';
    total();
}

function total(): void {
    const all = state.sectionTimes.reduce((a, b) => a + (b || 0), 0) / 1000;
    const tgt = state.sections.reduce((a, s) => a + (s.speakable ? s.targetSec : 0), 0);
    const el = $('answerTotal');
    if (el) el.textContent = state.sections.length > 1 ? `Total ${fmt(all)} / ${fmt(tgt)}` : '';
}

// Real clock time (keeps counting if the window is covered or throttled).
// An answer's clock starts at its first spoken word and stops at its last.
let lastTick = 0;
function wordsRead(si: number): number {
    const s = state.sections[si];
    let read = 0;
    for (let i = s.start; i <= s.end && i < state.currentIndex; i++) if (!state.scriptWords[i].skip) read++;
    return read;
}
// Off-script pause: the timer only counts while your words are matching the
// answer. After 20 s with no matched words (talking off-script, listening to
// the panel) it holds, and resumes on the next matched word.
const OFF_SCRIPT_MS = 20000;
let lastSpokenMatch = 0;
export function noteSpokenMatch(): void { lastSpokenMatch = Date.now(); }
function offScript(): boolean { return Date.now() - lastSpokenMatch > OFF_SCRIPT_MS; }

export function tick(): void {
    const now = Date.now();
    const timer = byId('answerTimer');
    if (timer) timer.classList.toggle('is-paused', state.isListening && offScript());
    if (lastTick && state.isListening && state.sections.length) {
        const si = currentSection();
        if (!sectionFinished(si) && wordsRead(si) > 0 && !offScript()) {
            state.sectionTimes[si] = (state.sectionTimes[si] || 0) + Math.min(70000, now - lastTick);
        }
        renderTimer();
    }
    lastTick = now;
}

export function resetTimers(): void {
    state.sectionTimes = state.sections.map(() => 0);
    renderTimer();
    renderList();
}

// ── Answer list ──────────────────────────────────────────────────────────
function renderList(): void {
    const list = $('answerList');
    if (!list) return;
    const si = currentSection();
    list.innerHTML = '';
    state.sections.forEach((s, i) => {
        if (!s.speakable && !s.title) return;
        const used = (state.sectionTimes[i] || 0) / 1000;
        const b = document.createElement('button');
        b.className = 'answer-row' + (i === si ? ' is-current' : '');
        const level = !used ? '' : used > s.targetSec ? 'over' : used > s.targetSec * 0.8 ? 'near' : 'ok';
        const num = document.createElement('span'); num.className = 'answer-num'; num.textContent = String(i + 1);
        const title = document.createElement('span'); title.className = 'answer-name'; title.textContent = s.title || 'Untitled';
        const time = document.createElement('span'); time.className = 'answer-time'; time.dataset.level = level;
        time.textContent = used ? `${fmt(used)} / ${fmt(s.targetSec)}` : fmt(s.targetSec);
        b.append(num, title, time);
        b.onclick = () => { goToSection(0, i); closeList(); };
        list.appendChild(b);
    });
}
function openList() { closeScriptList(); renderList(); $('answerListPanel').classList.remove('hidden'); }
function closeList() { $('answerListPanel').classList.add('hidden'); }

// ── Called by loadScript after rendering ─────────────────────────────────
export function onScriptLoaded(): void {
    state.sectionTimes = state.sections.map(() => 0);
    shownSection = -1;
    onPositionChanged();
}

// ── Setup screen helpers ─────────────────────────────────────────────────
export function updateSetupSummary(): void {
    const el = $('scriptSummary');
    const ta = $('inputScript') as HTMLTextAreaElement;
    if (!el || !ta) return;
    el.textContent = describeScript(ta.value, state.interview.splitLevel, state.interview.targetMinutes * 60);
}

// The notes file last opened, so Recent scripts can show its name
let openedFile: { name: string; text: string } | null = null;
/** Name of the opened notes file, if the text box still holds its text unchanged. */
export function openedFileNameFor(text: string): string | null {
    return openedFile && openedFile.text.replace(/\r\n?/g, '\n').trim() === text.replace(/\r\n?/g, '\n').trim() ? openedFile.name : null;
}

async function readFileInto(file: File) {
    const ta = $('inputScript') as HTMLTextAreaElement;
    if (/\.(docx?|pdf|pages|odt|rtf)$/i.test(file.name)) {
        showToast('That file type can’t be read here. Save it as .md or .txt, or copy and paste the text in.');
        return;
    }
    try {
        ta.value = await file.text();
        openedFile = { name: file.name, text: ta.value };
        updateSetupSummary();
        showToast(`Opened ${file.name}`, 2500);
    } catch {
        showToast('Couldn’t read that file.');
    }
}

// ── Wiring ───────────────────────────────────────────────────────────────
export function initInterview(onSettingsChanged: () => void): void {
    // Bar + list
    $('answerPrev').onclick = () => goToSection(-1);
    $('answerNext').onclick = () => goToSection(+1);
    $('answerTitle').onclick = () => (state.sections.length > 1 ? openList() : undefined);
    $('answerListClose').onclick = closeList;
    $('answerResetTimers').onclick = () => { resetTimers(); showToast('Timers reset', 1500); };
    $('answerTimer').onclick = () => {
        const si = currentSection();
        state.sectionTimes[si] = 0;
        renderTimer();
        showToast('Timer for this answer reset', 1500);
    };
    $('focusNextBtn').onclick = () => goToSection(+1);

    // File open + drop
    const fileInput = $('notesFileInput') as HTMLInputElement;
    $('openNotesBtn').onclick = () => fileInput.click();
    fileInput.onchange = () => { const f = fileInput.files?.[0]; if (f) readFileInto(f); fileInput.value = ''; };
    const ta = $('inputScript') as HTMLTextAreaElement;
    ta.addEventListener('dragover', e => { e.preventDefault(); ta.classList.add('drop-target'); });
    ta.addEventListener('dragleave', () => ta.classList.remove('drop-target'));
    ta.addEventListener('drop', e => {
        e.preventDefault();
        ta.classList.remove('drop-target');
        const f = e.dataTransfer?.files?.[0];
        if (f) readFileInto(f);
    });
    ta.addEventListener('input', updateSetupSummary);

    // Settings
    const target = $('targetMinutesInput') as HTMLInputElement;
    const targetVal = $('targetMinutesVal');
    const focus = $('focusModeToggle') as HTMLInputElement;
    const fuzzy = $('fuzzyMatchingToggle') as HTMLInputElement;
    const split = $('splitLevelSelect') as HTMLSelectElement;
    target.value = String(state.interview.targetMinutes);
    targetVal.textContent = fmt(state.interview.targetMinutes * 60);
    focus.checked = state.interview.focusMode;
    fuzzy.checked = state.interview.fuzzyMatching;
    split.value = state.interview.splitLevel;

    target.addEventListener('input', () => {
        const old = state.interview.targetMinutes * 60;
        state.interview.targetMinutes = parseFloat(target.value);
        targetVal.textContent = fmt(state.interview.targetMinutes * 60);
        // Update answers still on the default target (not ones set in their heading)
        state.sections.forEach(s => { if (s.targetSec === old) s.targetSec = state.interview.targetMinutes * 60; });
        renderTimer();
        updateSetupSummary();
        onSettingsChanged();
    });
    focus.addEventListener('change', () => {
        state.interview.focusMode = focus.checked;
        applyFocusMode();
        scrollToCurrent();
        onSettingsChanged();
    });
    const showTimer = $('showTimerToggle') as HTMLInputElement;
    showTimer.checked = state.interview.showTimer;
    showTimer.addEventListener('change', () => {
        state.interview.showTimer = showTimer.checked;
        fitBar();
        scrollToCurrent();
        onSettingsChanged();
    });
    const tint = $('videoTintInput') as HTMLInputElement;
    const showTint = () => { $('videoTintVal').textContent = `${state.interview.videoTint}%`; };
    tint.value = String(state.interview.videoTint);
    showTint();
    tint.addEventListener('input', () => {
        state.interview.videoTint = parseInt(tint.value);
        showTint();
        byId('prompterContainer')?.style.setProperty('--video-tint', tint.value + '%');
        onSettingsChanged();
    });
    fuzzy.addEventListener('change', () => { state.interview.fuzzyMatching = fuzzy.checked; onSettingsChanged(); });
    split.addEventListener('change', () => {
        state.interview.splitLevel = split.value as any;
        updateSetupSummary();
        onSettingsChanged();
        showToast('Applies the next time you start the prompter', 2500);
    });

    updateSetupSummary();
    setInterval(tick, 250);
    initStripMode(onSettingsChanged);
    attachView(window);
}

/** Keys, resizing and "mouse moved" for a window showing the prompter: the app's own, and the floating one. */
export function attachView(win: Window): void {
    // Keyboard: space = mic, ←/→ or PageUp/PageDown = answers, ↑/↓ = lines, F = keep on top
    win.document.addEventListener('keydown', e => {
        const prompterOpen = !$('prompterContainer').classList.contains('hidden');
        const tag = (e.target as HTMLElement)?.tagName;
        if (!prompterOpen || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if ((e.key === ' ' || e.code === 'Space') && tag !== 'BUTTON') { e.preventDefault(); $('micButton').click(); }
        else if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); goToSection(+1); }
        else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); goToSection(-1); }
        else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); moveLine(e.key === 'ArrowUp' ? -1 : 1); }
        else if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) { e.preventDefault(); $('floatBtn').click(); }
        else if (e.key === 'Escape') { closeList(); closeScriptList(); }
    });

    let cancelResize: (() => void) | null = null;
    win.addEventListener('resize', () => {
        if (win !== viewWin()) return;
        applyStrip();
        fitBar();
        // Re-place the current line after any resize (maximise, restore, drag)
        cancelResize?.();
        cancelResize = later(scrollToCurrent, 150);
    });

    // In strip mode the controls appear when the mouse moves, then fade
    let cancelHide: (() => void) | null = null;
    const body = win.document.body;
    const wake = () => {
        if (!isStripMode()) return;
        body.classList.add('strip-awake');
        cancelHide?.();
        cancelHide = later(() => body.classList.remove('strip-awake'), 2500);
    };
    // Scrolling by hand: the cover for a half line no longer lines up
    win.document.addEventListener('wheel', () => coverCutLine(), { passive: true });
    win.document.addEventListener('touchmove', () => coverCutLine(), { passive: true });
    win.document.addEventListener('mousemove', wake);
    win.document.addEventListener('touchstart', wake);
}

/** Re-measure everything after the prompter has moved to another window. */
export function refreshLayout(): void {
    applyStrip();
    applyFontSize();
    applyMargin();
    window.dispatchEvent(new Event('vp-strip-change'));
    later(() => { fitBar(); scrollToCurrent(); }, 50);
}

// ── Strip mode: a short, wide window pinned under the webcam ──────────────
function stripActive(): boolean {
    const m = state.interview.stripMode;
    if (m !== 'auto') return m === 'on';
    const w = viewWin().innerWidth, h = viewWin().innerHeight;
    // Short window, or a wide-and-short one (like a strip under the webcam)
    return h < 420 || (h <= 640 && w >= h * 1.2);
}
/** Side margins for the prompter: strip mode has its own, so it can use the full width. */
export function applyMargin(): void {
    const val = isStripMode() ? state.interview.stripMargin : state.config.margin;
    const el = byId('scriptContent');
    if (el) {
        el.style.setProperty('--vp-margin', `${val}%`);
        el.style.paddingLeft = el.style.paddingRight = `${val}%`;
    }
    const input = byId('marginInput') as HTMLInputElement | null;
    const label = byId('marginVal');
    if (input) input.value = String(val);
    if (label) label.textContent = `${val}%${isStripMode() ? ' (strip)' : ''}`;
}
/** Text size for the prompter: strip mode has its own. */
export function applyFontSize(): void {
    const size = isStripMode() ? state.interview.stripFontSize : state.config.fontSize;
    const el = byId('scriptContent');
    if (el) el.style.fontSize = `${size}px`;
    const input = byId('fontSizeInput') as HTMLInputElement | null;
    const label = byId('fontSizeVal');
    if (input) input.value = String(size);
    if (label) label.textContent = `${size}px${isStripMode() ? ' (strip)' : ''}`;
}
export function isStripMode(): boolean {
    return viewDoc().body.classList.contains('strip-mode');
}
function applyStrip() {
    const on = stripActive();
    if (on !== isStripMode()) {
        viewDoc().body.classList.toggle('strip-mode', on);
        applyFontSize();
        applyMargin();
        window.dispatchEvent(new Event('vp-strip-change'));
        later(() => { fitBar(); scrollToCurrent(); }, 50);
    }
}
function initStripMode(onSettingsChanged: () => void) {
    const sel = $('stripModeSelect') as HTMLSelectElement;
    sel.value = state.interview.stripMode;
    sel.addEventListener('change', () => {
        state.interview.stripMode = sel.value as any;
        applyStrip();
        onSettingsChanged();
    });
    applyStrip();
}
