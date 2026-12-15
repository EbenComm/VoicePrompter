// Switch scripts without leaving the floating strip. In the strip, the back
// arrow opens this list instead of closing the strip for the full editor.
import { getHistory } from './storage';
import { scriptDisplayName } from './script-parser';
import { byId, viewDoc } from './view';

type Load = (text: string, googleDocUrl?: string | null) => void;
let load: Load = () => { };

export function closeScriptList(): void { byId('scriptListPanel')?.classList.add('hidden'); }

export function toggleScriptList(): void {
    const panel = byId('scriptListPanel')!;
    if (!panel.classList.contains('hidden')) { closeScriptList(); return; }
    byId('answerListPanel')?.classList.add('hidden');
    byId('settingsPanel')?.classList.add('hidden');
    render();
    panel.classList.remove('hidden');
    panel.scrollTop = 0;
    // Otherwise Space would press the arrow again instead of the mic
    (viewDoc().activeElement as HTMLElement | null)?.blur();
}

function render(): void {
    const list = byId('scriptList')!;
    list.innerHTML = '';
    // Read fresh each time, so changes saved by another window show up
    getHistory().forEach((item, i) => {
        const { name, detail } = scriptDisplayName(item.text);
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'answer-row' + (i === 0 ? ' is-current' : ''); // opening a script moves it to the top
        const title = document.createElement('span'); title.className = 'answer-name'; title.textContent = name; title.title = name;
        const info = document.createElement('span'); info.className = 'script-info'; info.textContent = i === 0 ? `Open now · ${detail}` : detail;
        row.append(title, info);
        row.onclick = () => { closeScriptList(); load(item.text, item.googleDocUrl || null); };
        list.appendChild(row);
    });
}

export function initScriptList(onLoad: Load, openEditor: () => void): void {
    load = onLoad;
    byId('scriptListClose')!.addEventListener('click', closeScriptList);
    byId('scriptListEditor')!.addEventListener('click', () => { closeScriptList(); openEditor(); });
}
