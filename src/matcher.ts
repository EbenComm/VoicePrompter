// Tolerant word matching for voice tracking (interview edition).
// Handles accents and recogniser slips ("optimise"/"optimize", "programme"/"program"),
// numbers said as words, and skipped lines.

const NUMBER_WORDS: Record<string, string> = {
    zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7',
    eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12', thirteen: '13', fourteen: '14',
    fifteen: '15', sixteen: '16', seventeen: '17', eighteen: '18', nineteen: '19', twenty: '20',
    thirty: '30', forty: '40', fifty: '50', sixty: '60', seventy: '70', eighty: '80', ninety: '90',
    hundred: '100', thousand: '1000', million: '1000000', first: '1st', second: '2nd', third: '3rd'
};

// Short, very common words: too ambiguous to jump ahead on by themselves.
export const STOPWORDS = new Set([
    'a', 'an', 'the', 'and', 'or', 'but', 'of', 'to', 'in', 'on', 'at', 'for', 'by', 'with', 'is', 'it',
    'i', 'we', 'my', 'our', 'was', 'be', 'as', 'that', 'this', 'so', 'he', 'she', 'they', 'you', 'me',
    'um', 'uh', 'er', 'erm', 'ah', 'its', 'are', 'had', 'have', 'from', 'which', 'then'
]);

export function normaliseNumber(w: string): string {
    return NUMBER_WORDS[w] ?? w;
}

function editDistance(a: string, b: string, max: number): number {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const cur = [i];
        let rowMin = i;
        for (let j = 1; j <= b.length; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
            if (cur[j] < rowMin) rowMin = cur[j];
        }
        if (rowMin > max) return max + 1;
        prev = cur;
    }
    return prev[b.length];
}

/** Does a spoken word count as this script word, or as one piece of a joined
 *  word like "data-protection"? Pieces that are common short words ("to" in
 *  "acceptance-to-payment") don't count on their own. */
export function matchesScriptWord(w: { clean: string; parts?: string[] }, spoken: string, fuzzy: boolean): boolean {
    if (wordsMatch(w.clean, spoken, fuzzy)) return true;
    return !!w.parts && w.parts.some(p => !STOPWORDS.has(p) && wordsMatch(p, spoken, fuzzy));
}

/** All the forms a script word can be heard as. */
export function wordForms(w: { clean: string; parts?: string[] }): string[] {
    return w.parts ? [w.clean, ...w.parts] : [w.clean];
}

/** Does a spoken word count as the script word? */
export function wordsMatch(script: string, spoken: string, fuzzy: boolean): boolean {
    if (!script || !spoken) return false;
    if (script === spoken) return true;
    if (normaliseNumber(script) === normaliseNumber(spoken)) return true;
    if (!fuzzy) return false;
    // "1st" vs "first", "%" handled above; digits with suffixes: "10%" vs "10"
    const ds = script.replace(/\D/g, ''), dp = spoken.replace(/\D/g, '');
    if (ds && ds === dp && (ds.length >= script.length - 2)) return true;
    const minLen = Math.min(script.length, spoken.length);
    if (minLen < 4) return false;
    if (script[0] !== spoken[0]) return false;
    // Plurals / tenses: "programmes" vs "programme", "managed" vs "manage"
    if (script.startsWith(spoken) || spoken.startsWith(script)) {
        if (Math.abs(script.length - spoken.length) <= 2) return true;
    }
    const allowed = minLen >= 8 ? 2 : 1;
    return editDistance(script, spoken, allowed) <= allowed;
}
