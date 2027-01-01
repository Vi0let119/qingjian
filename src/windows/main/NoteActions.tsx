import { useLayoutEffect, useRef, useState } from "react";
import { create } from "zustand";
import { useNoteStore } from "../../stores/useNoteStore";

type Target = { notebook: string; fileName: string; title: string };
type Request = { note: Target; deleting: boolean } | { note: null; deleting: false };
const useRequest = create<{ current: Request | null }>(() => ({ current: null }));

export function manageNote(note: Target, deleting = false) {
  if (!useNoteStore.getState().changingPaths) useRequest.setState({ current: { note, deleting } });
}

export function newNotebook() {
  useRequest.setState({ current: { note: null, deleting: false } });
}

export function NoteActions() {
  const current = useRequest(s => s.current);
  return current && <ActionDialog {...current} />;
}

function ActionDialog({ note, deleting }: Request) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [remove, setRemove] = useState(deleting);
  const [value, setValue] = useState(note?.title ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const close = () => useRequest.setState({ current: null });
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    if (remove) dialog.current?.querySelector<HTMLButtonElement>(".qj-cancel")?.focus();
    else input.current?.select();
  }, [remove]);

  const submit = async () => {
    if (busy) return;
    const name = value.trim();
    if (!remove) {
      if (!name) return setError("请输入名称");
      if (/[\\/:*?"<>|]|[.]$/.test(name)) return setError("名称含有文件名不支持的字符");
      if (note && name === note.title) return close();
    }
    setBusy(true);
    const store = useNoteStore.getState();
    if (!note) await store.createNotebook(name);
    else if (remove) await store.deleteNote(note.notebook, note.fileName);
    else await store.renameNote(note.notebook, note.fileName, name);
    const failure = useNoteStore.getState().error;
    if (!failure) return close();
    useNoteStore.setState({ error: null });
    setBusy(false);
    setError(failure);
  };
  return <dialog className="qj-action-dialog" ref={dialog} aria-labelledby="qj-action-title"
    onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
    <form onSubmit={e => { e.preventDefault(); void submit(); }}>
      <h2 id="qj-action-title">{!note ? "新建笔记本" : remove ? "删除笔记？" : "重命名笔记"}</h2>
      {note && <p>{note.notebook}{remove && <> / <strong>{note.title}</strong></>}</p>}
      {remove ? <p>这篇笔记将被永久删除，无法撤销。</p> :
        <input ref={input} className="qj-input" aria-label={note ? "笔记标题" : "笔记本名称"}
          placeholder={note ? "笔记标题" : "笔记本名称"} value={value} disabled={busy}
          onChange={e => {setValue(e.target.value); setError("");}}
          onKeyDown={e => {if (e.nativeEvent.isComposing && e.key === "Enter") e.preventDefault();}} />}
      {error && <p role="alert">{error}</p>}
      <footer>
        {note && !remove && <button type="button" disabled={busy} className="qj-start-delete"
          onClick={() => {setError("");setRemove(true);}}>删除笔记</button>}
        <button type="button" className="qj-btn qj-cancel" disabled={busy} onClick={close}>取消</button>
        <button type="submit" className={remove ? "qj-btn-danger" : "qj-btn-primary"} disabled={busy}>
          {busy ? "处理中…" : remove ? "确认删除" : note ? "保存" : "新建"}
        </button>
      </footer>
    </form>
  </dialog>;
}
