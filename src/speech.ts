import { state } from './state';
import { els } from './elements';
import { updateMicUI, updateHighlight, scrollToCurrent, advancePastSkipped, restartScript, navigateParagraphs } from './render';
import { matchesScriptWord, wordForms, STOPWORDS, normaliseNumber } from './matcher';
import type { ScriptWord } from './types';
import { goToSection, onPositionChanged, showToast, hideToast, noteSpokenMatch } from './interview';
import { later } from './view';

// Track the last matched word to prevent matching the same word twice in a row
let lastMatchedWord = '';
// Every form of the last matched word, so a piece of it ("data" from
// "data-protection") isn't matched again further ahead.
let lastMatchedForms: string[] = [];
// Position (counted across this listening session) of the last spoken word
// that moved the highlight. Chrome resends earlier words with every update
// ("need" then "needs"), so a word that already moved us must not move us
// again, or an older word like "data" can jump to a later "data".
let consumedSpoken = -1;

// A manual move (click, ↑ ↓) starts the matching afresh from the new place
window.addEventListener('vp-manual-move', () => { lastMatchedWord = ''; lastMatchedForms = []; });

let speechBlocked = false;
let cancelReconnect: (() => void) | null = null;
function reconnected() { if (cancelReconnect) { cancelReconnect(); cancelReconnect = null; hideToast(); } }

// Voice command arming to prevent duplicate triggers
let commandArmed = true;


// Which engine turns speech into text:
//  - 'native'    the browser's Web Speech API (normal website / fork)
//  - 'dictation' the Claude artifact platform's dictation (private Claude page,
//                where the page itself is not allowed to open the microphone)
let engine: 'native' | 'dictation' | 'none' = 'none';
let dictation: any = null;
let dictationRecent = '';
let dictationLastPartial = '';

function showBrowserWarning() {
    els.browserWarning.classList.remove('hidden');
}

export function isArtifactHost(): boolean {
    return typeof (window as any).claude?.use === 'function';
}

export function initSpeech(): void {
    if (isArtifactHost()) {
        // Wait for the platform's dictation; fall back to native if it never comes.
        engine = 'none';
        (window as any).claude.use('dictation').then((d: any) => {
            if (d) {
                dictation = d;
                engine = 'dictation';
                wireDictation(d);
            } else {
                initNative(true);
            }
        }).catch(() => initNative(true));
        return;
    }
    initNative(false);
}

function wireDictation(d: any) {
    d.onPartial(({ text }: { text: string }) => {
        if (!text) return;
        dictationLastPartial = text;
        processTranscript(`${dictationRecent} ${text}`);
    });
    d.onFinal(({ text }: { text: string }) => {
        const same = norm(text) === norm(dictationLastPartial);
        dictationLastPartial = '';
        dictationRecent = tailWords(`${dictationRecent} ${text}`, 12);
        if (!same) processTranscript(dictationRecent);
    });
    d.onState(({ state: st, reason }: { state: string; reason?: string }) => {
        if (st === 'listening') {
            hideToast();
            updateMicUI(true);
        } else if (st === 'idle') {
            const wasListening = state.isListening;
            state.isListening = false;
            updateMicUI(false);
            if (reason && reason !== 'stopped') reportStop(reason, wasListening);
        }
    });
}

const STOP_MESSAGES: Record<string, string> = {
    hidden: 'Listening stopped: the prompter window was covered, minimised or switched away from. Keep it visible (pin it on top), then click the mic to carry on.',
    viewer_stopped: 'Listening stopped because Stop was pressed in Claude’s listening bar. Click the mic to carry on.',
    time_limit: 'Listening stopped: Claude’s dictation allows up to 60 minutes per session. Click the mic to carry on.',
    not_granted: 'Listening stopped: microphone access is off for this page. Switch it on in the page’s Permissions menu, then click the mic.',
    dismissed: 'The microphone question was closed without an answer. Click the mic to be asked again.',
    unavailable: 'Voice tracking isn’t available here. Open the page in Chrome, or use Auto-scroll in settings.',
    rate_limited: 'Listening stopped: the microphone is busy (Claude may be using it elsewhere). Try again in a moment.',
    upstream_error: 'Listening stopped: the microphone or speech service had a problem. Click the mic to try again.'
};

function reportStop(reason: string, wasListening: boolean) {
    const msg = STOP_MESSAGES[reason] ?? STOP_MESSAGES.upstream_error;
    // Unexpected stops stay on screen until the mic is clicked again
    const sticky = wasListening && reason !== 'dismissed';
    showToast(`${msg} (${reason})`, 8000, sticky);
}

function norm(t: string) { return t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim(); }
function tailWords(t: string, n: number) { return t.trim().split(/\s+/).slice(-n).join(' '); }

function initNative(fromArtifact: boolean): void {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
        if (!fromArtifact) showBrowserWarning();
        return;
    }
    engine = 'native';

    state.recognition = new SpeechRecognition();
    state.recognition.continuous = true;
    state.recognition.interimResults = true;
    state.recognition.maxAlternatives = 3;
    state.recognition.lang = state.selectedLanguage;

    state.recognition.onresult = (event: any) => {
        reconnected();
        let transcript = '';
        let base = 0;
        for (let i = 0; i < event.resultIndex; i++) base += countWords(event.results[i][0].transcript);
        for (let i = event.resultIndex; i < event.results.length; i++) {
            transcript += ' ' + event.results[i][0].transcript;
        }
        processTranscript(transcript, base);
    };

    state.recognition.onerror = (e: any) => {
        console.log('error:', e.error, e.message);
        // Silence is normal: Chrome ends a session after a few quiet seconds.
        // onend restarts it while we're still listening.
        if (e.error === 'no-speech') return;
        if (e.error === 'network') {
            // Short drop-outs are normal and reconnect by themselves: say
            // nothing unless listening hasn't come back after 5 seconds
            if (!cancelReconnect) cancelReconnect = later(() => {
                if (state.isListening) showToast('Reconnecting…', 0, true);
            }, 5000);
            return; // onend will try again
        }
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
            showToast('Microphone access is blocked for this page. Click the lock or tune icon next to the address (or the app’s ⋮ menu → App info → Site settings) and allow the microphone. (' + e.error + ')', 10000, true);
        } else if (e.error === 'audio-capture') {
            showToast('No microphone was found. Check your headset is connected and chosen in Windows sound settings. (audio-capture)', 10000, true);
        } else if (e.error === 'aborted') {
            speechBlocked = true;
            const isIPad = navigator.userAgent.includes('iPad') || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 2);
            const isPWA = (window.navigator as any).standalone === true || window.matchMedia('(display-mode: standalone)').matches;
            if (isIPad && isPWA) els.ipadPwaWarning.classList.remove('hidden');
        } else {
            showToast('Speech recognition had a problem. Click the mic to try again. (' + e.error + ')', 8000, true);
        }
        state.isListening = false;
        updateMicUI(false);
    };

    // Each (re)start begins a fresh list of results
    if (typeof state.recognition.addEventListener === 'function') {
        state.recognition.addEventListener('start', () => { consumedSpoken = -1; });
        state.recognition.addEventListener('audiostart', () => reconnected());
    }

    state.recognition.onend = () => {
        if (speechBlocked) return;
        if (state.isListening) {
            try { state.recognition.start(); } catch (error) { console.error('Failed to restart speech recognition:', error); }
        } else {
            updateMicUI(false);
        }
    };
}

export function setRecognitionLanguage(lang: string): void {
    if (state.recognition) state.recognition.lang = lang;
}

export function startListening(): void {
    lastMatchedWord = '';
    lastMatchedForms = [];
    if (engine === 'dictation' && dictation) {
        state.isListening = true;
        dictationRecent = '';
        dictationLastPartial = '';
        // English: let the platform use the viewer's own English variant.
        const lang = state.selectedLanguage.split('-')[0];
        const p = lang === 'en' ? dictation.start() : dictation.start({ language: lang });
        updateMicUI(true);
        p.catch((err: any) => {
            state.isListening = false;
            updateMicUI(false);
            const code = err?.code || 'upstream_error';
            if (code === 'no_gesture') showToast('Click the mic button to start listening. (no_gesture)');
            else if (code !== 'stopped') reportStop(code, false);
        });
        return;
    }
    if (!state.recognition) {
        showToast(engine === 'none' && isArtifactHost()
            ? 'Voice tracking is still loading, or isn’t available in this browser. Try again in a moment, or use Chrome.'
            : 'Voice tracking isn’t available in this browser. Try Chrome or Edge.');
        return;
    }
    state.isListening = true;
    speechBlocked = false;
    try {
        state.recognition.start();
        hideToast();
        updateMicUI(true);
    } catch (error) {
        console.error('Failed to start speech recognition:', error);
        state.isListening = false;
        updateMicUI(false);
    }
}

export function stopListening(): void {
    lastMatchedWord = '';
    lastMatchedForms = [];
    if (engine === 'dictation' && dictation) {
        state.isListening = false;
        dictation.stop().catch(() => { });
        updateMicUI(false);
        return;
    }
    if (!state.recognition) return;
    state.isListening = false;
    try {
        state.recognition.stop();
        updateMicUI(false);
    } catch (error) {
        console.error('Failed to stop speech recognition:', error);
    }
}

// ── Voice commands ────────────────────────────────────────────────────────
const COMMANDS: Record<string, () => void> = {
    'go start': () => restartScript(),
    'go finish': () => {
        state.currentIndex = Math.max(0, state.scriptWords.length - 1);
        updateHighlight();
        scrollToCurrent();
    },
    'go next': () => navigateParagraphs('forward', 1),
    'go back': () => navigateParagraphs('back', 1),
    'next question': () => goToSection(+1),
    'next answer': () => goToSection(+1),
    'previous question': () => goToSection(-1),
    'last question': () => goToSection(-1),
    'previous answer': () => goToSection(-1),
    'start again': () => goToSection(0)
};

function handleCommand(transcript: string): boolean {
    const tokens = transcript.toLowerCase().replace(/[^\w\s]/g, '').split(/\s+/).filter(t => t.length > 0);
    if (tokens.length < 2) { commandArmed = true; return false; }
    const lastTwo = tokens.slice(-2).join(' ');
    const fn = COMMANDS[lastTwo];
    if (!fn) { commandArmed = true; return false; }

    // Don't fire if the words are actually in the script near here
    const [a, b] = lastTwo.split(' ');
    const startIdx = Math.max(0, state.currentIndex - 4);
    const endIdx = Math.min(state.scriptWords.length, state.currentIndex + 10);
    const windowScript = state.scriptWords.slice(startIdx, endIdx).filter(w => !w.skip).map(w => w.clean);
    for (let j = 0; j < windowScript.length - 1; j++) {
        if (windowScript[j] === a && windowScript[j + 1] === b) { commandArmed = true; return false; }
    }
    if (!commandArmed) return true;
    commandArmed = false;
    console.log(`[VoiceCommand] TRIGGER: ${lastTwo}`);
    fn();
    lastMatchedWord = '';
    lastMatchedForms = [];
    dictationRecent = '';
    onPositionChanged();
    return true;
}

function countWords(t: string) { const w = t.trim(); return w ? w.split(/\s+/).length : 0; }

/** base: how many words came before this transcript in the listening session
 *  (native engine). Without it, every word counts as new. */
function processTranscript(transcript: string, base?: number) {
    if (state.config.voiceCommandsEnabled && handleCommand(transcript)) return;
    const all = transcript.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const from = Math.max(0, all.length - 6);
    const positions = all.map((_, i) => base === undefined ? null : base + i).slice(from);
    matchWords(all.slice(from), positions);
}

// ── Word matching ─────────────────────────────────────────────────────────
function cleanSpoken(w: string) {
    return w.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
}

function moveTo(idx: number, cleanWord: string) {
    noteSpokenMatch();
    lastMatchedWord = cleanWord;
    lastMatchedForms = wordForms(state.scriptWords[idx]);
    state.currentIndex = idx + 1;
    advancePastSkipped();
    updateHighlight();
    scrollToCurrent();
    onPositionChanged();
}

// ── Following you back when you re-read ──────────────────────────────────
// Only when the last 5 words heard match, in order, a stretch of the script
// behind the highlight, with at least 3 of them real words (not "the",
// "and"…). If those words also appear from just behind the highlight to a
// little way ahead, you're reading on (or the highlight is a word or two
// behind you), so it stays put. Checked on all of Ebby's saved scripts.
const REREAD_WORDS = 5, REREAD_BACK = 80, REREAD_NEAR = 7, REREAD_AHEAD = 25;

function followReRead(spokenWords: string[], positions: (number | null)[]): boolean {
    const fuzzy = state.interview.fuzzyMatching;
    const tail = spokenWords.map(cleanSpoken).filter(Boolean).slice(-REREAD_WORDS);
    if (tail.length < REREAD_WORDS || tail.filter(w => !STOPWORDS.has(w)).length < 3) return false;
    const words = state.scriptWords;
    const cur = Math.min(state.currentIndex, words.length);
    // Readable words around the highlight; `here` is where the highlight sits in this list
    const list: number[] = [];
    for (let i = cur - 1; i >= 0 && list.length < REREAD_BACK + REREAD_NEAR; i--) if (!words[i].skip) list.unshift(i);
    const here = list.length;
    for (let i = cur; i < words.length && list.length < here + REREAD_AHEAD + REREAD_WORDS; i++) if (!words[i].skip) list.push(i);
    const runAt = (k: number) => k >= 0 && k + REREAD_WORDS <= list.length && tail.every((t, j) => matchesScriptWord(words[list[k + j]], t, fuzzy));
    for (let k = Math.max(0, here - REREAD_NEAR); k <= here + REREAD_AHEAD; k++) if (runAt(k)) return false; // reading on
    for (let k = here - REREAD_NEAR - 1; k >= 0; k--) {
        if (!runAt(k)) continue;
        const end = list[k + REREAD_WORDS - 1];
        state.currentIndex = end + 1;
        lastMatchedWord = words[end].clean;
        lastMatchedForms = wordForms(words[end]);
        for (const p of positions) if (p !== null && p > consumedSpoken) consumedSpoken = p;
        noteSpokenMatch();
        advancePastSkipped();
        updateHighlight();
        scrollToCurrent();
        onPositionChanged();
        showToast('↩ Following you back', 1200);
        return true;
    }
    return false;
}

function matchWords(spokenWords: string[], positions: (number | null)[]) {
    if (followReRead(spokenWords, positions)) return;
    if (state.currentIndex >= state.scriptWords.length) return;
    const spoken: string[] = [], pos: (number | null)[] = [];
    spokenWords.forEach((raw, i) => {
        const w = cleanSpoken(raw);
        const p = positions[i];
        // Skip words that have already moved the highlight
        if (w && (p === null || p > consumedSpoken)) { spoken.push(w); pos.push(p); }
    });
    if (spoken.length === 0) return;
    const consume = (k: number) => { const p = pos[k]; if (p !== null && p > consumedSpoken) consumedSpoken = p; };

    const fuzzy = state.interview.fuzzyMatching;
    const LOOKAHEAD = state.config.lookaheadWords;
    // The newest words matter most: anchor on the last three spoken words.
    const offset = Math.max(0, spoken.length - 3);
    const recent = spoken.slice(offset);
    const spokenIndex = (sw: ScriptWord) => {
        for (let k = recent.length - 1; k >= 0; k--) if (matchesScriptWord(sw, recent[k], fuzzy)) return offset + k;
        return -1;
    };

    let scriptPtr = state.currentIndex;
    let validWordsChecked = 0;

    while (scriptPtr < state.scriptWords.length && validWordsChecked < LOOKAHEAD) {
        const w = state.scriptWords[scriptPtr];
        if (w.skip) { scriptPtr++; continue; }

        // A common word further ahead isn't enough evidence to jump to it
        const tooCommon = fuzzy && validWordsChecked >= 2 && STOPWORDS.has(w.clean);
        const k = tooCommon ? -1 : spokenIndex(w);

        if (k >= 0) {
            if (validWordsChecked > 0 && (w.clean === lastMatchedWord || wordForms(w).some(f => lastMatchedForms.includes(f)))) {
                scriptPtr++;
                validWordsChecked++;
                continue;
            }
            moveTo(scriptPtr, w.clean);
            consume(k);
            // Several words can arrive at once: keep following the words
            // said after the matched one, word by word.
            followOn(spoken.slice(k + 1), fuzzy, i => consume(k + 1 + i));
            return;
        }
        scriptPtr++;
        validWordsChecked++;
    }

    // Recovery for skipped lines: find the last three spoken words in a row
    // further ahead (up to ~80 words) and jump there.
    if (fuzzy && recoverSkippedLine(spoken, scriptPtr)) consume(spoken.length - 1);
}

function followOn(rest: string[], fuzzy: boolean, onMatch: (i: number) => void) {
    rest.forEach((s, i) => {
        let ptr = state.currentIndex, checked = 0;
        while (ptr < state.scriptWords.length && checked < 3) {
            const w = state.scriptWords[ptr];
            if (w.skip) { ptr++; continue; }
            if (matchesScriptWord(w, s, fuzzy)) { moveTo(ptr, w.clean); onMatch(i); break; }
            ptr++; checked++;
        }
    });
}

function recoverSkippedLine(spoken: string[], fromPtr: number): boolean {
    const tail = spoken.filter(w => !STOPWORDS.has(w)).length >= 2 ? spoken.slice(-3) : null;
    if (!tail || tail.length < 3) return false;

    // Collect readable word indices ahead
    const ahead: number[] = [];
    for (let i = fromPtr; i < state.scriptWords.length && ahead.length < 80; i++) {
        if (!state.scriptWords[i].skip) ahead.push(i);
    }
    for (let k = 0; k + 2 < ahead.length; k++) {
        const ok = tail.every((s, j) => {
            const sw = state.scriptWords[ahead[k + j]];
            return matchesScriptWord(sw, s, true) || normaliseNumber(sw.clean) === normaliseNumber(s);
        });
        if (ok) {
            const last = ahead[k + 2];
            moveTo(last, state.scriptWords[last].clean);
            return true;
        }
    }
    return false;
}
