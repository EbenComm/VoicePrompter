// Turns pasted text or a Markdown notes file into prompter words, split into
// answers ("sections") at headings. Added for the interview edition.
import { ScriptWord, ScriptSection } from './types';

const HEADING_RE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE_RE = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/;

/** Strip Markdown syntax that should not appear on the prompter, keeping
 *  heading markers so answers can still be split. */
export function cleanMarkdown(text: string): string {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    const out: string[] = [];
    let inFence = false;
    let inFrontMatter = false;
    lines.forEach((raw, i) => {
        let line = raw;
        // YAML front matter at the top of a notes file
        if (i === 0 && /^---\s*$/.test(line)) { inFrontMatter = true; return; }
        if (inFrontMatter) { if (/^---\s*$/.test(line)) inFrontMatter = false; return; }
        // Code fences: keep the text, drop the fence lines
        if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; return; }
        if (inFence) { out.push(line); return; }
        // Table separator rows | --- | --- |
        if (/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line)) return;
        // Table rows -> cells joined with a dash
        if (/^\s*\|.*\|\s*$/.test(line)) {
            line = line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim()).filter(Boolean).join(' - ');
        }
        // HTML comments and tags
        line = line.replace(/<!--.*?-->/g, '').replace(/<\/?[a-z][^>]*>/gi, '');
        // Images ![alt](src) -> nothing; links [text](url) -> text
        line = line.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
        line = line.replace(/\[([^\]]+)\]\((?:[^)]+)\)/g, '$1');
        // Wiki links [[name]] -> name
        line = line.replace(/\[\[([^\]]+)\]\]/g, '$1');
        // Task boxes, bullets, numbered lists, block quotes
        line = line.replace(/^(\s*)>\s?/, '$1');
        line = line.replace(/^(\s*)[-*+]\s+\[[ xX]\]\s+/, '$1');
        line = line.replace(/^(\s*)[-*+•]\s+/, '$1');
        line = line.replace(/^(\s*)\d+[.)]\s+/, '$1');
        // Emphasis and inline code
        line = line.replace(/(\*\*|__)(.+?)\1/g, '$2');
        line = line.replace(/(^|[^\w*])\*(?!\s)(.+?)\*(?!\w)/g, '$1$2');
        line = line.replace(/(^|\W)_(?!\s)(.+?)_(?!\w)/g, '$1$2');
        line = line.replace(/~~(.+?)~~/g, '$1');
        line = line.replace(/`([^`]+)`/g, '$1');
        out.push(line.replace(/\s+$/, ''));
    });
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Target time written in a heading, e.g. "Q1 (2 min)", "[2:30]", "(90s)". */
export function parseTargetFromTitle(title: string): number | null {
    let m = title.match(/(\d+):(\d{2})/);
    if (m) return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
    m = title.match(/(\d+(?:\.\d+)?)\s*(?:min|mins|minutes|m)\b/i);
    if (m) return Math.round(parseFloat(m[1]) * 60);
    m = title.match(/(\d+)\s*(?:s|sec|secs|seconds)\b/i);
    if (m) return parseInt(m[1], 10);
    return null;
}

/** Which heading level starts a new answer. "auto" picks the shallowest level
 *  used two or more times (so a single "# Title" stays a title). */
export function pickSplitLevel(text: string, setting: string): number {
    const counts: Record<number, number> = {};
    text.split('\n').forEach(l => {
        const m = l.match(HEADING_RE);
        if (m) counts[m[1].length] = (counts[m[1].length] || 0) + 1;
    });
    if (setting !== 'auto') return parseInt(setting, 10);
    const levels = Object.keys(counts).map(Number).sort((a, b) => a - b);
    const repeated = levels.find(l => counts[l] >= 2);
    return repeated ?? levels[0] ?? 0;
}

export function cleanWordForMatch(word: string): string {
    return word.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
}

/** Pieces of a joined word such as "data-protection", "go/no-go" or "2018–19",
 *  so each piece can be matched when it is spoken as a separate word. */
export function wordParts(word: string): string[] | undefined {
    const parts = word.split(/[-‐‑–—\/]+/).map(cleanWordForMatch).filter(Boolean);
    return parts.length > 1 ? parts : undefined;
}

/** Mark slide cues such as "[Slide 2 – Risks]" or "[Next slide]", so the strip can
 *  show them in the bar. Other notes in brackets, like "[Pause]", are left alone. */
function markSlideCues(words: ScriptWord[]): void {
    for (let i = 0; i < words.length; i++) {
        if (words[i].isHeading || !words[i].word.startsWith('[')) continue;
        let end = i;
        while (end < words.length && !words[end].isBreak && !words[end].isStop && !words[end].word.includes(']')) end++;
        const text = words.slice(i, end + 1).map(w => w.word).join(' ');
        const m = text.match(/^\[\s*((?:next\s+)?slides?\b[^\]]*?)\s*\][.,:;]?$/i);
        if (!m) continue;
        words[i].cue = m[1];
        for (let j = i; j <= end; j++) words[j].inCue = true;
        // A cue on its own line: hide the line break after it along with the cue
        if (words[end + 1]?.isBreak) words[end + 1].inCue = true;
        i = end;
    }
}

interface BuildResult { words: ScriptWord[]; sections: ScriptSection[] }

/** Build prompter words and answer sections from cleaned text. */
export function buildScript(text: string, opts: { preserveFormatting: boolean; splitSetting: string; defaultTargetSec: number }): BuildResult {
    const cleaned = cleanMarkdown(text);
    const splitLevel = pickSplitLevel(cleaned, opts.splitSetting);
    const lines = cleaned.split('\n');
    const words: ScriptWord[] = [];
    const sections: ScriptSection[] = [];
    let inBracket = false;

    const startSection = (title: string) => {
        sections.push({ title, start: words.length, end: words.length, targetSec: parseTargetFromTitle(title) ?? opts.defaultTargetSec, speakable: 0 });
    };
    const pushBreak = () => {
        const last = words[words.length - 1];
        if (!last || last.isBreak || last.isHeading) return;
        if (opts.preserveFormatting) {
            words.push({ word: '', clean: '', element: null, skip: true, isBreak: true, isStop: false, section: sections.length - 1 });
        } else {
            words.push({ word: '🛑', clean: '', element: null, skip: true, isStop: true, section: sections.length - 1 });
        }
    };

    lines.forEach(line => {
        const h = line.match(HEADING_RE);
        if (h || (RULE_RE.test(line) && splitLevel === 0)) {
            const level = h ? h[1].length : splitLevel;
            const title = h ? h[2].trim() : '';
            const isSplit = splitLevel > 0 ? level <= splitLevel : true;
            if (isSplit) {
                // Merge an empty leading section (e.g. a document title with no body)
                // A heading with nothing read under it yet (e.g. the document title)
                // is folded into the next answer instead of becoming its own.
                const prev = sections[sections.length - 1];
                const prevHasSpeech = prev && words.slice(prev.start).some(w => !w.skip);
                if (!prev || prevHasSpeech) {
                    startSection(title || `Part ${sections.length + 1}`);
                } else if (title) {
                    prev.title = title;
                    prev.targetSec = parseTargetFromTitle(title) ?? opts.defaultTargetSec;
                    words.forEach(w => { if (w.section === sections.length - 1 && w.isHeading) w.headingLevel = 2; });
                }
            }
            if (!sections.length) startSection(title);
            if (title) {
                const cur = sections[sections.length - 1];
                const isLead = !words.slice(cur.start).some(w => !w.skip);
                words.push({ word: title, clean: '', element: null, skip: true, isStop: false, isHeading: true, headingLevel: isSplit ? 1 : 2, isLead, section: sections.length - 1 });
            }
            return;
        }
        if (!sections.length) startSection('');
        if (!line.trim()) { pushBreak(); return; }
        line.trim().split(/\s+/).forEach(word => {
            if (word.includes('[')) inBracket = true;
            const shouldSkip = inBracket || /[\u{1F300}-\u{1F9FF}]/u.test(word);
            if (word.includes(']')) inBracket = false;
            const clean = cleanWordForMatch(word);
            words.push({ word, clean, parts: wordParts(word), element: null, skip: shouldSkip || !clean, isStop: false, section: sections.length - 1 });
        });
        pushBreak();
    });

    markSlideCues(words);

    // Close sections, count readable words, drop empty untitled ones
    sections.forEach((s, i) => {
        s.end = (i + 1 < sections.length ? sections[i + 1].start : words.length) - 1;
        s.speakable = words.slice(s.start, s.end + 1).filter(w => !w.skip).length;
    });
    return { words, sections };
}

/** Quick summary for the setup screen. */
export function describeScript(text: string, splitSetting: string, defaultTargetSec: number): string {
    if (!text.trim()) return '';
    const { sections } = buildScript(text, { preserveFormatting: true, splitSetting, defaultTargetSec });
    const real = sections.filter(s => s.speakable > 0);
    const wordsTotal = real.reduce((a, s) => a + s.speakable, 0);
    const mins = wordsTotal / 140; // typical speaking pace
    const fmt = (m: number) => { const s = Math.round(m * 60); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
    if (real.length <= 1) return `${wordsTotal} words · about ${fmt(mins)} at a steady pace`;
    return `${real.length} answers · ${wordsTotal} words · about ${fmt(mins)} read at a steady pace`;
}

/** Readable name for the Recent scripts list: first heading or line, plus answer count. */
export function scriptDisplayName(text: string): { name: string; detail: string } {
    const first = cleanMarkdown(text).split('\n').map(l => l.replace(/^#+\s*/, '').trim()).find(l => l) || 'Untitled script';
    const name = first.length > 60 ? first.slice(0, 57) + '…' : first;
    const { sections } = buildScript(text, { preserveFormatting: true, splitSetting: 'auto', defaultTargetSec: 180 });
    const real = sections.filter(s => s.speakable > 0);
    const words = real.reduce((a, s) => a + s.speakable, 0);
    const detail = real.length > 1 ? `${real.length} answers · ${words} words` : `${words} words`;
    return { name, detail };
}
