import { HistoryItem } from './types';

const HISTORY_KEY = 'teleprompter_history';

export function getHistory(): HistoryItem[] {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
}

const MAX_HISTORY = 20;

export function saveToHistory(text: string, googleDocUrl?: string | null, sourceName?: string | null): void {
    let history = getHistory();
    if (history.length > 0 && history[0].text === text) return;

    // Reopening a script moves it to the top instead of adding a duplicate
    const existing = history.find(h => h.text === text);
    history = history.filter(h => h.text !== text);

    const item: HistoryItem = {
        id: Date.now(),
        text: text,
        preview: text.substring(0, 40) + (text.length > 40 ? '...' : ''),
        date: new Date().toLocaleDateString(),
        ...(existing?.tag ? { tag: existing.tag } : {}),
        ...(sourceName || existing?.sourceName ? { sourceName: sourceName || existing?.sourceName } : {}),
        ...(googleDocUrl || existing?.googleDocUrl ? { googleDocUrl: googleDocUrl || existing?.googleDocUrl } : {})
    };

    history.unshift(item);
    history = history.slice(0, MAX_HISTORY);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
}

export function deleteHistoryItem(id: number): void {
    const history = getHistory().filter(h => h.id !== id);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
}

export function clearAllHistory(): void {
    localStorage.removeItem(HISTORY_KEY);
}
