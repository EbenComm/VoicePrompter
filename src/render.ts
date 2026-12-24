import { els } from './elements';
import { state } from './state';
import { HistoryItem } from './types';
import { onPositionChanged, onScriptLoaded, applyFocusMode } from './interview';
import { scriptDisplayName } from './script-parser';
import { deleteHistoryItem, getHistory } from './storage';
import { viewWin, viewDoc, byId, later } from './view';

// Strip mode: space between the bar and the line being read
const STRIP_GAP = 5;

export function renderScript(): void {
    els.scriptContent.innerHTML = '';
    // One block per answer so "one answer at a time" can hide the others
    const blocks: HTMLElement[] = [];
    const blockFor = (si: number) => {
        if (!blocks[si]) {
            const b = document.createElement('div');
            b.className = 'section-block';
            b.dataset.section = String(si);
            els.scriptContent.appendChild(b);
            blocks[si] = b;
        }
        return blocks[si];
    };
    state.scriptWords.forEach((obj, index) => {
        const span = document.createElement('span');
        span.textContent = obj.word;
        span.id = `word-${index}`;

        // Apply Classes
        let classList = "script-word transition-opacity duration-300 ";

        if (obj.isHeading) {
            classList = (obj.headingLevel === 1 ? "section-heading " : "section-subheading ") + (obj.isLead ? "lead-heading " : "");
        } else if (obj.isStop) {
            classList += "stop-marker ";
        } else if (obj.isBreak) {
            classList += "line-break ";
            span.style.display = 'block';
            span.style.width = '100%';
        } else if (obj.skip) {
            classList += "skipped-word ";
        } else {
            classList += "text-future ";
        }
        if (obj.inCue) classList += "in-cue ";
        span.className = classList;

        // Strip mode shows a small marker where the slide changes, and the full
        // cue in the bar. No marker before the first spoken word of an answer:
        // the bar is already showing that cue.
        if (obj.cue) {
            const start = state.sections[obj.section ?? 0]?.start ?? 0;
            if (state.scriptWords.slice(start, index).some(w => !w.skip)) {
                const mark = document.createElement('span');
                mark.className = 'cue-mark';
                mark.textContent = `▶${obj.cue.match(/\d+/)?.[0] ?? ''}`;
                mark.title = obj.cue;
                blockFor(obj.section ?? 0).appendChild(mark);
            }
        }

        // TAP TO ACTIVATE Logic
        span.onclick = () => {
            if (!obj.skip) {
                state.currentIndex = index;
                updateHighlight();
                scrollToCurrent();
                onPositionChanged();
                window.dispatchEvent(new Event('vp-manual-move'));
            }
        };

        blockFor(obj.section ?? 0).appendChild(span);
        obj.element = span;
    });

    // "Next answer" prompt shown at the end of an answer in focus mode
    const endNote = document.createElement('div');
    endNote.id = 'focusEndNote';
    endNote.className = 'focus-end-note hidden';
    endNote.innerHTML = 'End of this answer. Say <b>“next question”</b>, press <b>→</b> or <button id="focusNextBtnInline" type="button">go to the next answer</button>';
    els.scriptContent.appendChild(endNote);
    endNote.querySelector('button')!.addEventListener('click', () => byId('focusNextBtn')?.click());

    // Apply current visibility setting
    if (state.config.showStopIcon) {
        els.scriptContent.classList.add('show-stops');
    } else {
        els.scriptContent.classList.remove('show-stops');
    }

    els.setupScreen.classList.add('hidden');
    els.prompterContainer.classList.remove('hidden');

    // Toggle Google Docs Sync panel
    if (state.googleDocUrl) {
        els.refreshGoogleDocContainer.classList.remove('hidden');
    } else {
        els.refreshGoogleDocContainer.classList.add('hidden');
    }

    state.currentIndex = 0;
    advancePastSkipped();
    updateHighlight();
    onScriptLoaded();
    applyFocusMode();
    
    later(() => {
        scrollToCurrent();
    }, 50);
}

export function updateHighlight(): void {
    state.scriptWords.forEach((obj, idx) => {
        if (obj.skip) return;

        if (idx < state.currentIndex) {
            // Past words
            if (obj.element) {
                obj.element.classList.remove('current-word', 'text-future');
                obj.element.classList.add('text-neutral-500'); // Dimmed
            }
        } else if (idx === state.currentIndex) {
            // Current word
            if (obj.element) {
                obj.element.classList.remove('text-neutral-500', 'text-future');
                obj.element.classList.add('current-word');
            }
        } else {
            // Future words
            if (obj.element) {
                obj.element.classList.remove('current-word', 'text-neutral-500');
                obj.element.classList.add('text-future');
            }
        }
    });
}

export function scrollToCurrent(): void {
    if (state.currentIndex < state.scriptWords.length) {
        const currentWordObj = state.scriptWords[state.currentIndex];
        if (currentWordObj && currentWordObj.element && currentWordObj.element.offsetParent !== null) {
            const containerHeight = els.scrollContainer.clientHeight;
            // Space above the script matches the line position, so the first
            // line starts where every other line is read (not lower down)
            els.topSpacer.style.height = `calc(${state.config.activeLinePosition}vh + 20px)`;
            // Position based on user setting (percentage from top)
            const positionRatio = state.config.activeLinePosition / 100;
            let targetPosition = currentWordObj.element.offsetTop - (containerHeight * positionRatio);
            // Full-size window, at the first word of an answer: keep the
            // answer's heading (the question) in view above it
            const isStrip = viewDoc().body.classList.contains('strip-mode');
            const block = currentWordObj.element.parentElement;
            if (!isStrip && block?.classList.contains('section-block')) {
                const si = currentWordObj.section ?? 0;
                const atStart = state.scriptWords.every((w, i) => i >= state.currentIndex || w.section !== si || w.skip);
                const first = block.firstElementChild as HTMLElement | null;
                if (atStart && first && first.classList.contains('lead-heading')) {
                    targetPosition = Math.min(targetPosition, first.offsetTop - (containerHeight * positionRatio));
                }
            }
            // Never put the current line under the answer bar or its fade
            const barEl = byId('answerBar');
            if (barEl) targetPosition = Math.min(targetPosition, currentWordObj.element.offsetTop - (barEl.offsetHeight + 26));
            // Strip mode: keep the current line right under the answer bar (nearest the webcam)
            if (viewDoc().body.classList.contains('strip-mode')) {
                const bar = byId('answerBar');
                targetPosition = currentWordObj.element.offsetTop - ((bar?.offsetHeight ?? 28) + STRIP_GAP);
            }
            coverCutLine(targetPosition);

            if (state.config.smoothAnimations) {
                smoothScrollTo(els.scrollContainer, targetPosition, 600);
            } else {
                els.scrollContainer.scrollTo({
                    top: targetPosition,
                    behavior: 'auto'
                });
            }
        }
    }
}

/** Room to leave at the bottom so the round buttons don't sit on the words (camera views that fill the window). */
function dockRoom(height: number): number {
    if (!state.isVideoMode || state.videoLayoutMode === 'split' || viewDoc().body.classList.contains('strip-mode')) return 0;
    const dock = byId('mainControlsDock');
    return dock ? Math.min(height * 0.4, dock.offsetHeight + 44) : 0;
}

/** Strip mode and camera views: hide a line that only half fits at the bottom. `top` is where the script is scrolling to. */
export function coverCutLine(top?: number): void {
    const mask = byId('lineMask');
    if (!mask) return;
    let cover = 0;
    if (top !== undefined && (viewDoc().body.classList.contains('strip-mode') || state.isVideoMode) && !state.isMirrored) {
        const height = els.scrollContainer.clientHeight;
        const reserve = dockRoom(height);
        const bottom = Math.max(0, top) + height - reserve;
        for (let i = state.currentIndex; i < state.scriptWords.length; i++) {
            const el = state.scriptWords[i].element;
            if (!el || !el.offsetHeight || state.scriptWords[i].isBreak) continue;
            if (el.offsetTop >= bottom) break;
            // Letters end a little above the bottom of their box
            if (el.offsetTop + el.offsetHeight * 0.95 > bottom) { cover = bottom - el.offsetTop; break; }
        }
        // Never cover the line being read, however short the window is
        const cur = state.scriptWords[state.currentIndex]?.element;
        if (cur && bottom - cover < cur.offsetTop + cur.offsetHeight) cover = 0;
        cover += reserve;
    }
    // Over the camera there is no solid colour to cover a line with, so the words themselves are cut
    // (and the line above the current one, which would half show under the bar)
    const gap = viewDoc().body.classList.contains('strip-mode') ? STRIP_GAP - 1 : 29;
    els.scrollContainer.style.setProperty('--cut', `${Math.ceil(cover) + 3}px`);
    els.scrollContainer.style.setProperty('--bar-h', `${(byId('answerBar')?.offsetHeight ?? 0) + gap}px`);
    mask.style.height = `${Math.ceil(cover)}px`;
}

function smoothScrollTo(element: HTMLElement, target: number, duration: number): void {
    const start = element.scrollTop;
    const change = target - start;
    // Each window has its own clock and its own animation frames
    const win = viewWin();
    const startTime = win.performance.now();

    function animateScroll(currentTime: number) {
        const timeElapsed = currentTime - startTime;
        const progress = Math.min(timeElapsed / duration, 1);

        // EaseInOutQuad
        const ease = progress < 0.5
            ? 2 * progress * progress
            : 1 - Math.pow(-2 * progress + 2, 2) / 2;

        element.scrollTop = start + change * ease;

        if (timeElapsed < duration) {
            win.requestAnimationFrame(animateScroll);
        }
    }

    win.requestAnimationFrame(animateScroll);
}

/** ↑ / ↓: move the highlight to the start of the previous or next line on screen. */
export function moveLine(dir: -1 | 1): void {
    const words = state.scriptWords;
    if (!words.length) return;
    // Only words that are readable and shown (focus mode hides other answers)
    const top = (i: number): number | null => {
        const w = words[i];
        if (!w || w.skip || !w.element || !w.element.getClientRects().length) return null;
        return w.element.getBoundingClientRect().top;
    };
    let cur = Math.min(state.currentIndex, words.length - 1);
    while (cur > 0 && top(cur) === null) cur--;
    const here = top(cur);
    if (here === null) return;
    const sameLine = (t: number, line: number) => Math.abs(t - line) < 4;
    let target = -1;
    if (dir < 0) {
        // Back past the current line, then on to the start of the line before it
        let i = cur - 1, line: number | null = null;
        for (; i >= 0; i--) {
            const t = top(i);
            if (t === null) continue;
            if (line === null) { if (!sameLine(t, here)) { line = t; target = i; } }
            else if (sameLine(t, line)) target = i;
            else break;
        }
        if (target < 0) for (let j = 0; j <= cur; j++) if (top(j) !== null) { target = j; break; } // already on the first line
    } else {
        for (let i = cur + 1; i < words.length; i++) {
            const t = top(i);
            if (t !== null && !sameLine(t, here)) { target = i; break; }
        }
        if (target < 0) return; // already on the last line
    }
    state.currentIndex = target;
    updateHighlight();
    scrollToCurrent();
    onPositionChanged();
    window.dispatchEvent(new Event('vp-manual-move'));
}

export function advancePastSkipped(): void {
    while (state.currentIndex < state.scriptWords.length && state.scriptWords[state.currentIndex].skip) {
        state.currentIndex++;
    }
}

export function restartScript(): void {
    state.currentIndex = 0;
    advancePastSkipped();
    updateHighlight();
    scrollToCurrent();
    onPositionChanged();
}

export function navigateParagraphs(direction: 'back' | 'forward', paragraphCount: number): void {
    if (state.scriptWords.length === 0) return;

    // Find all paragraph boundary indices (words representing line breaks/stops)
    // Merge consecutive breaks into a single boundary
    const paragraphEnds: number[] = [];
    let lastWasBreak = false;
    state.scriptWords.forEach((w, i) => {
        if (w.isStop || w.isBreak) {
            if (!lastWasBreak) {
                paragraphEnds.push(i);
                lastWasBreak = true;
            } else {
                // Update to the last break in the sequence
                paragraphEnds[paragraphEnds.length - 1] = i;
            }
        } else if (!w.skip) {
            lastWasBreak = false;
        }
    });

    // If there are no explicit paragraph breaks, fallback to sentence boundaries
    if (paragraphEnds.length === 0) {
        state.scriptWords.forEach((w, i) => {
            if (!w.skip && /[.!?]$/.test(w.word)) {
                paragraphEnds.push(i);
            }
        });
    }

    if (direction === 'back') {
        // Find how many paragraph boundaries are before currentIndex
        let target = 0;
        let boundariesBefore = 0;
        for (let i = paragraphEnds.length - 1; i >= 0; i--) {
            if (paragraphEnds[i] < state.currentIndex) {
                boundariesBefore++;
                if (boundariesBefore >= paragraphCount) {
                    // Go to the word AFTER the previous paragraph end (start of that paragraph)
                    target = i > 0 ? paragraphEnds[i - 1] + 1 : 0;
                    break;
                }
            }
        }
        if (boundariesBefore < paragraphCount) {
            target = 0; // Go to the very beginning
        }
        state.currentIndex = target;
    } else {
        // Forward: skip ahead by paragraphCount paragraph endings
        let boundariesAfter = 0;
        let target = state.scriptWords.length - 1;
        for (let i = 0; i < paragraphEnds.length; i++) {
            if (paragraphEnds[i] >= state.currentIndex) {
                boundariesAfter++;
                if (boundariesAfter >= paragraphCount) {
                    target = paragraphEnds[i] + 1;
                    break;
                }
            }
        }
        state.currentIndex = Math.min(target, state.scriptWords.length - 1);
    }

    advancePastSkipped();
    updateHighlight();
    scrollToCurrent();
    onPositionChanged();
}

export function applySettings(): void {
    for (const body of new Set([els.appBody, viewDoc().body])) {
        body.style.backgroundColor = state.config.bgColor;
        body.style.color = state.config.textColor;
        body.style.setProperty('--base-color', state.config.textColor);
    }

    // Apply background to prompter container for theme support
    els.prompterContainer.style.backgroundColor = state.config.bgColor;
    els.prompterContainer.style.setProperty('--strip-bg', state.config.bgColor);
    els.prompterContainer.style.setProperty('--video-tint', `${state.interview.videoTint}%`);
    // Over the camera, the words sit on the picture instead of a solid colour
    els.scrollContainer.style.backgroundColor = state.isVideoMode && state.videoLayoutMode === 'overlay' ? '' : state.config.bgColor;

    els.scriptContent.style.setProperty('--paragraph-spacing', `${state.config.paragraphSpacing}em`);
    els.scriptContent.style.lineHeight = `${state.config.lineHeight}`;
    els.scriptContent.style.textAlign = state.config.textAlign;
    els.scriptContent.style.direction = state.config.textDirection;

    if (state.config.smoothAnimations) {
        els.scriptContent.classList.add('smooth-animations');
    } else {
        els.scriptContent.classList.remove('smooth-animations');
    }

    if (state.config.highlightActiveWord) {
        els.scriptContent.classList.add('highlight-active-word');
    } else {
        els.scriptContent.classList.remove('highlight-active-word');
    }

    // Apply font family to script content
    const fontMap: Record<string, string> = {
        mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
        sans: 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, Arial, sans-serif',
        serif: 'ui-serif, Georgia, Cambria, "Times New Roman", Times, serif',
        comicSans: '"Comic Sans MS", "Chalkboard SE", "Trebuchet MS", cursive',
        openDyslexic: '"OpenDyslexic", cursive'
    };
    const fontStack = fontMap[state.config.fontFamily] ?? fontMap['mono'];
    els.scriptContent.style.fontFamily = fontStack;
}

export function updateMicUI(isListening: boolean): void {
    const isVoice = state.config.scrollingMode === 'voice';
    const pathEl = els.micButton.querySelector('path');
    
    if (isListening) {
        els.micButton.classList.remove('bg-neutral-800', 'hover:bg-neutral-700');
        els.micButton.classList.add('bg-red-600', 'hover:bg-red-700', 'animate-pulse');
        els.micIcon.classList.add('text-white');
        
        els.statusIndicator.textContent = isVoice ? "Listening..." : "Scrolling...";
        els.statusIndicator.classList.remove('text-neutral-500');
        els.statusIndicator.classList.add('text-red-500');
        
        if (pathEl) {
            if (isVoice) {
                pathEl.setAttribute('d', 'M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z');
            } else {
                // Pause icon
                pathEl.setAttribute('d', 'M6 19h4V5H6v14zm8-14v14h4V5h-4z');
            }
        }
    } else {
        els.micButton.classList.add('bg-neutral-800', 'hover:bg-neutral-700');
        els.micButton.classList.remove('bg-red-600', 'hover:bg-red-700', 'animate-pulse');
        els.micIcon.classList.remove('text-white');
        
        els.statusIndicator.textContent = isVoice ? "Tap mic to start" : "Tap play to start";
        els.statusIndicator.classList.add('text-neutral-500');
        els.statusIndicator.classList.remove('text-red-500');
        
        if (pathEl) {
            if (isVoice) {
                pathEl.setAttribute('d', 'M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z');
            } else {
                // Play icon
                pathEl.setAttribute('d', 'M8 5v14l11-7z');
            }
        }
    }
}

export function renderHistoryList(history: HistoryItem[], onLoad: (text: string, googleDocUrl?: string | null) => void): void {
    els.historyList.innerHTML = '';

    if (history.length === 0) {
        els.historyList.innerHTML = `
            <div class="text-center py-8 border border-dashed border-neutral-800 rounded-lg text-neutral-600 text-sm">
                No previous scripts found
            </div>
        `;
        els.clearHistoryBtn.classList.add('hidden');
        return;
    }

    els.clearHistoryBtn.classList.remove('hidden');

    history.forEach(item => {
        const div = document.createElement('div');
        div.className = "bg-neutral-800 p-3 rounded border border-neutral-700 hover:border-blue-500 cursor-pointer transition group flex justify-between items-center shadow-sm min-w-[85%] md:min-w-0 snap-center";
        div.onclick = () => {
            els.inputScript.value = item.text;
            onLoad(item.text, item.googleDocUrl || null);
        };
        const { name, detail } = scriptDisplayName(item.text);
        const left = document.createElement('div');
        left.className = 'flex flex-col text-left overflow-hidden mr-2 min-w-0';
        const title = document.createElement('span');
        title.className = 'text-gray-200 text-sm font-medium truncate';
        title.textContent = name;
        const meta = document.createElement('div');
        meta.className = 'flex items-center flex-wrap gap-x-2 gap-y-1 min-w-0';
        const info = document.createElement('span');
        info.className = 'text-gray-500 text-xs break-words min-w-0';
        const saved = new Date(item.id);
        const time = isNaN(saved.getTime()) ? '' : ` · ${saved.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
        const source = item.sourceName ? `${item.sourceName} · ` : '';
        info.textContent = `${source}${detail} · ${item.date}${time}`;
        info.title = info.textContent;
        meta.appendChild(info);
        const addTag = (label: string, cls: string) => {
            const t = document.createElement('span');
            t.className = `text-[9px] font-bold px-1.5 py-0.5 rounded-full uppercase tracking-wider flex-shrink-0 ${cls}`;
            t.textContent = label;
            meta.appendChild(t);
        };
        if (history.indexOf(item) === 0 && history.length > 1) addTag('Latest', 'bg-green-500/10 text-green-400');
        if (item.tag === 'demo') addTag('Example', 'bg-[#FFBB00]/10 text-[#FFBB00]');
        if (item.googleDocUrl) addTag('Google Doc', 'bg-blue-500/10 text-blue-400');
        left.append(title, meta);

        // Remove just this one (two clicks, like Clear History)
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'history-delete flex-shrink-0';
        del.title = 'Remove from Recent scripts';
        del.setAttribute('aria-label', `Remove ${name} from Recent scripts`);
        del.textContent = '✕';
        let armed = false;
        del.onclick = (e) => {
            e.stopPropagation();
            if (!armed) {
                armed = true;
                del.textContent = 'Remove?';
                del.classList.add('is-armed');
                setTimeout(() => { armed = false; del.textContent = '✕'; del.classList.remove('is-armed'); }, 3000);
                return;
            }
            deleteHistoryItem(item.id);
            renderHistoryList(getHistory(), onLoad);
        };
        div.append(left, del);
        els.historyList.appendChild(div);
    });
}
