// Quick open (Ctrl+P) for the Code Editor: type part of a file name, arrows to choose, Enter to open.  Like VS Code,
// "name:42" opens at line 42.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../../components/icons';
import { useModalKeyboard } from '../../components/Modal';
import { StopButton, stopBehind } from '../../robot/StopButton';
import { openFile } from './editorStore';
import { listProjectFiles } from './projectFiles';
import { fuzzyScore, relPath } from './editorLogic';
import { fileIcon } from './FileTree';

export function QuickOpen({ root, onClose }: { root: string; onClose(): void }) {
  const [files, setFiles] = useState<string[] | null>(null);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const dialog = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const onKeyDown = useModalKeyboard(dialog, onClose);

  useEffect(() => {
    listProjectFiles(root).then(setFiles, () => setFiles([]));
    input.current?.focus();
  }, [root]);

  const [query, lineText] = q.split(':');
  const line = Number(lineText) || undefined;
  const results = useMemo(() => {
    if (!files) return [];
    const scored: { path: string; rel: string; score: number }[] = [];
    for (const p of files) {
      const rel = relPath(root, p);
      const score = fuzzyScore(query ?? '', rel);
      if (score != null) scored.push({ path: p, rel, score });
    }
    return scored.sort((a, b) => b.score - a.score || a.rel.length - b.rel.length).slice(0, 60);
  }, [files, query, root]);

  useEffect(() => setSel(0), [query]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${sel}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const choose = (i: number) => {
    const r = results[i];
    if (!r) return;
    onClose();
    void openFile(r.path, line ? { line } : undefined);
  };

  return (
    <div className="ed-quick-backdrop" onMouseDown={(e) => !stopBehind(e) && onClose()}>
      <div
        ref={dialog}
        className="ed-quick"
        role="dialog"
        aria-modal="true"
        aria-label="Go to file"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <StopButton className="modal-stop ed-quick-stop" />
        <input
          ref={input}
          className="input ed-quick-input"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Type a file name (add :line to jump to a line)"
          aria-label="File name"
          role="combobox"
          aria-expanded
          aria-controls="ed-quick-list"
          aria-activedescendant={results[sel] ? `ed-quick-${sel}` : undefined}
          spellCheck={false}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') setSel((s) => Math.min(s + 1, results.length - 1));
            else if (e.key === 'ArrowUp') setSel((s) => Math.max(s - 1, 0));
            else if (e.key === 'Enter') choose(sel);
            else return;
            e.preventDefault();
          }}
        />
        <ul className="ed-quick-list" id="ed-quick-list" role="listbox" ref={list} aria-label="Files">
          {files == null ? (
            <li className="hint ed-side-note">Listing files…</li>
          ) : results.length === 0 ? (
            <li className="hint ed-side-note">No file matches.</li>
          ) : (
            results.map((r, i) => {
              const name = r.rel.split(/[\\/]/).pop() ?? r.rel;
              return (
                <li
                  key={r.path}
                  id={`ed-quick-${i}`}
                  data-i={i}
                  role="option"
                  aria-selected={i === sel}
                  className={`ed-quick-item ${i === sel ? 'sel' : ''}`}
                  onMouseMove={() => setSel(i)}
                  onClick={() => choose(i)}
                >
                  <Icon name={fileIcon(name)} size={14} />
                  <span className="ed-quick-name">{name}</span>
                  <span className="ed-quick-dir">{r.rel.slice(0, -name.length).replace(/[\\/]$/, '')}</span>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </div>
  );
}
