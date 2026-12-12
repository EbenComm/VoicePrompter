import { state } from './state';
import { els } from './elements';
import { updateMicUI, updateHighlight, scrollToCurrent, advancePastSkipped, restartScript, navigateParagraphs } from './render';
import { wordsMatch, STOPWORDS, normaliseNumber } from './matcher';
import { goToSection, onPositionChanged, showToast } from './interview';

// Track the last matched word to prevent matching the same word twice in a row
let lastMatchedWord = '';

let speechBlocked = false;

// Voice command arming to prevent duplicate triggers
let commandArmed = true;

// Arc / silent-fail detection
let isFirstStart = true;
let gotResultOnFirstStart = false;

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
    d.onState(({ state: s, reason }: { state: string; reason?: string }) => {
        if (s === 'listening') {
            updateMicUI(true);
        } else if (s === 'idle') {
            state.isListening = false;
            updateMicUI(false);
            const msg: Record<string, string> = {
                viewer_stopped: 'Listening stopped.',
                hidden: 'Listening paused because the page was hidden. Tap the mic to carry on.',
                time_limit: 'Listening stops after 60 minutes. Tap the mic to carry on.',
                not_granted: 'Microphone access is off for this page. You can switch it on in the page’s Permissions menu.',
                unavailable: 'Voice tracking isn’t available in this browser. Try Chrome, or use Auto-scroll in settings.',
                rate_limited: 'The microphone is busy. Try again in a moment.',
                upstream_error: 'The microphone or speech service had a problem. Try again.'
            };
            if (reason && msg[reason]) showToast(msg[reason]);
        }
    });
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
        if (isFirstStart) gotResultOnFirstStart = true;
        let transcript = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
            transcript += event.results[i][0].transcript;
        }
        processTranscript(transcript);
    };

    state.recognition.onerror = (e: any) => {
        console.log('error:', e.error, e.message);
        if (isFirstStart && !gotResultOnFirstStart) {
            isFirstStart = false;
            if (!['not-allowed', 'service-not-allowed', 'audio-capture', 'aborted'].includes(e.error)) {
                showBrowserWarning();
            } else if (e.error === 'not-allowed') {
                showToast('Microphone access was blocked. Allow the microphone for this site and try again.');
            }
            state.isListening = false;
            updateMicUI(false);
            return;
        }
        if (e.error === 'aborted') {
            speechBlocked = true;
            const isIPad = navigator.userAgent.includes('iPad') || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 2);
            const isPWA = (window.navigator as any).standalone === true || window.matchMedia('(display-mode: standalone)').matches;
            if (isIPad && isPWA) els.ipadPwaWarning.classList.remove('hidden');
            state.isListening = false;
            updateMicUI(false);
        }
    };

    state.recognition.onend = () => {
        if (isFirstStart && !gotResultOnFirstStart) {
            isFirstStart = false;
            if (!fromArtifact) showBrowserWarning();
            state.isListening = false;
            updateMicUI(false);
            return;
        }
        isFirstStart = false;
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
            const code = err?.code;
            if (code === 'not_granted') showToast('Microphone access is off for this page. You can switch it on in the page’s Permissions menu.');
            else if (code === 'unavailable') showToast('Voice tracking isn’t available here. Open the page in Chrome, or use Auto-scroll in settings.');
            else if (code === 'rate_limited') showToast('The microphone is busy. Try again in a moment.');
            else if (code !== 'stopped' && code !== 'dismissed') showToast('Couldn’t start listening. Try again.');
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
        updateMicUI(true);
    } catch (error) {
        console.error('Failed to start speech recognition:', error);
        state.isListening = false;
        updateMicUI(false);
    }
}

export function stopListening(): void {
    lastMatchedWord = '';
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
    dictationRecent = '';
    onPositionChanged();
    return true;
}

function processTranscript(transcript: string) {
    if (state.config.voiceCommandsEnabled && handleCommand(transcript)) return;
    const spokenWords = transcript.trim().toLowerCase().split(/\s+/);
    matchWords(spokenWords.slice(-6));
}

// ── Word matching ─────────────────────────────────────────────────────────
function cleanSpoken(w: string) {
    return w.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
}

function moveTo(idx: number, cleanWord: string) {
    lastMatchedWord = cleanWord;
    state.currentIndex = idx + 1;
    advancePastSkipped();
    updateHighlight();
    scrollToCurrent();
    onPositionChanged();
}

function matchWords(spokenWords: string[]) {
    if (state.currentIndex >= state.scriptWords.length) return;
    const spoken = spokenWords.map(cleanSpoken).filter(w => w.length > 0);
    if (spoken.length === 0) return;

    const fuzzy = state.interview.fuzzyMatching;
    const LOOKAHEAD = state.config.lookaheadWords;
    // The newest words matter most: anchor on the last three spoken words.
    const offset = Math.max(0, spoken.length - 3);
    const recent = spoken.slice(offset);
    const spokenIndex = (scriptClean: string) => {
        for (let k = recent.length - 1; k >= 0; k--) if (wordsMatch(scriptClean, recent[k], fuzzy)) return offset + k;
        return -1;
    };

    let scriptPtr = state.currentIndex;
    let validWordsChecked = 0;

    while (scriptPtr < state.scriptWords.length && validWordsChecked < LOOKAHEAD) {
        const w = state.scriptWords[scriptPtr];
        if (w.skip) { scriptPtr++; continue; }

        // A common word further ahead isn't enough evidence to jump to it
        const tooCommon = fuzzy && validWordsChecked >= 2 && STOPWORDS.has(w.clean);
        const k = tooCommon ? -1 : spokenIndex(w.clean);

        if (k >= 0) {
            if (w.clean === lastMatchedWord && validWordsChecked > 0) {
                scriptPtr++;
                validWordsChecked++;
                continue;
            }
            moveTo(scriptPtr, w.clean);
            // Several words can arrive at once: keep following the words
            // said after the matched one, word by word.
            followOn(spoken.slice(k + 1), fuzzy);
            return;
        }
        scriptPtr++;
        validWordsChecked++;
    }

    // Recovery for skipped lines: find the last three spoken words in a row
    // further ahead (up to ~80 words) and jump there.
    if (fuzzy) recoverSkippedLine(spoken, scriptPtr);
}

function followOn(rest: string[], fuzzy: boolean) {
    for (const s of rest) {
        let ptr = state.currentIndex, checked = 0;
        while (ptr < state.scriptWords.length && checked < 3) {
            const w = state.scriptWords[ptr];
            if (w.skip) { ptr++; continue; }
            if (wordsMatch(w.clean, s, fuzzy)) { moveTo(ptr, w.clean); break; }
            ptr++; checked++;
        }
    }
}

function recoverSkippedLine(spoken: string[], fromPtr: number) {
    const tail = spoken.filter(w => !STOPWORDS.has(w)).length >= 2 ? spoken.slice(-3) : null;
    if (!tail || tail.length < 3) return;

    // Collect readable word indices ahead
    const ahead: number[] = [];
    for (let i = fromPtr; i < state.scriptWords.length && ahead.length < 80; i++) {
        if (!state.scriptWords[i].skip) ahead.push(i);
    }
    for (let k = 0; k + 2 < ahead.length; k++) {
        const ok = tail.every((s, j) => {
            const sc = state.scriptWords[ahead[k + j]].clean;
            return wordsMatch(sc, s, true) || normaliseNumber(sc) === normaliseNumber(s);
        });
        if (ok) {
            const last = ahead[k + 2];
            moveTo(last, state.scriptWords[last].clean);
            return;
        }
    }
}
