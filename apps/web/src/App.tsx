import MarkdownIt from "markdown-it";
import React, { useEffect, useMemo, useState } from "react";
import type { ChatMsg, SearchHit } from "./api";
import * as api from "./api";

const md = new MarkdownIt({ html: false, linkify: true, typographer: true });

type DirEntry = { kind: "dir"; name: string };
type FileEntry = { kind: "file"; name: string; path: string };
type Entry = DirEntry | FileEntry;

function normalizePath(p: string) {
  return p.replaceAll("\\", "/").replaceAll(/\/+/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
}

function dirOf(p: string) {
  const n = normalizePath(p);
  const idx = n.lastIndexOf("/");
  return idx >= 0 ? n.slice(0, idx) : "";
}

function baseName(p: string) {
  const n = normalizePath(p);
  const idx = n.lastIndexOf("/");
  return idx >= 0 ? n.slice(idx + 1) : n;
}

function joinPath(a: string, b: string) {
  const left = normalizePath(a);
  const right = normalizePath(b);
  if (!left) return right;
  if (!right) return left;
  return `${left}/${right}`;
}

function parentDir(d: string) {
  return dirOf(d);
}

function entriesForDir(allFiles: string[], currentDir: string): Entry[] {
  const dir = normalizePath(currentDir);
  const prefix = dir ? dir + "/" : "";
  const dirs = new Set<string>();
  const files: FileEntry[] = [];

  for (const raw of allFiles) {
    const p = normalizePath(raw);
    if (prefix && !p.startsWith(prefix)) continue;
    const rest = prefix ? p.slice(prefix.length) : p;
    if (!rest) continue;
    const slash = rest.indexOf("/");
    if (slash >= 0) dirs.add(rest.slice(0, slash));
    else files.push({ kind: "file", name: rest, path: p });
  }

  const dirEntries: DirEntry[] = Array.from(dirs)
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ kind: "dir", name }));

  files.sort((a, b) => a.name.localeCompare(b.name));
  return [...dirEntries, ...files];
}

export function App() {
  const [files, setFiles] = useState<string[]>([]);
  const [selectedPath, setSelectedPath] = useState<string>("");
  const [content, setContent] = useState<string>("");
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState<string>("");
  const [currentDir, setCurrentDir] = useState<string>("");

  const [searchQuery, setSearchQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);

  const [chatMessages, setChatMessages] = useState<ChatMsg[]>([
    { role: "assistant", content: "Hi. Ask me to search/read notes, or create/update notes (enable writes first)." },
  ]);
  const [chatInput, setChatInput] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [allowWrites, setAllowWrites] = useState(false);
  const [llmModels, setLlmModels] = useState<string[]>([]);
  const [llmModel, setLlmModel] = useState<string>("");

  const previewHtml = useMemo(() => md.render(content), [content]);
  const entries = useMemo(() => entriesForDir(files, currentDir), [files, currentDir]);
  const breadcrumbs = useMemo(() => {
    const dir = normalizePath(currentDir);
    if (!dir) return [] as Array<{ name: string; path: string }>;
    const parts = dir.split("/");
    const crumbs: Array<{ name: string; path: string }> = [];
    for (let i = 0; i < parts.length; i++) {
      const p = parts.slice(0, i + 1).join("/");
      crumbs.push({ name: parts[i] ?? "", path: p });
    }
    return crumbs;
  }, [currentDir]);

  async function refreshFiles() {
    const r = await api.listFiles();
    setFiles(r.files);
    if (selectedPath && !r.files.includes(selectedPath)) {
      setSelectedPath("");
      setContent("");
      setDirty(false);
    }
  }

  async function openFile(path: string) {
    if (dirty) {
      const ok = window.confirm("You have unsaved changes. Discard them?");
      if (!ok) return;
    }
    setCurrentDir(dirOf(path));
    const r = await api.readFile(path);
    setSelectedPath(r.path);
    setContent(r.content);
    setDirty(false);
  }

  useEffect(() => {
    (async () => {
      const r = await api.listFiles();
      setFiles(r.files);
      if (r.files[0]) await openFile(r.files[0]);
    })().catch((e) => setStatus(String(e?.message || e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    (async () => {
      const info = await api.llmInfo();
      setLlmModels(info.models || []);
      const saved = window.localStorage.getItem("mdsw_model") || "";
      const initial = saved && (info.models || []).includes(saved) ? saved : info.defaultModel;
      setLlmModel(initial);
    })().catch(() => {
      // non-fatal
    });
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void save();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPath, content, dirty]);

  async function save() {
    if (!selectedPath) return;
    setStatus("Saving...");
    await api.writeFile(selectedPath, content);
    setDirty(false);
    setStatus("Saved");
    setTimeout(() => setStatus(""), 800);
  }

  async function onCreate() {
    const defaultPath = currentDir ? joinPath(currentDir, "NewNote.md") : "NewNote.md";
    const name = window.prompt("New note path (must end with .md)", defaultPath);
    if (!name) return;
    await api.createFile(name, `# ${baseName(name).replace(/\\.md$/, "")}\n\n`);
    await refreshFiles();
    await openFile(name);
  }

  async function onRename(from: string) {
    const to = window.prompt("Rename to (must end with .md)", from);
    if (!to || to === from) return;
    await api.renameFile(from, to);
    await refreshFiles();
    if (selectedPath === from) await openFile(to);
  }

  async function onDelete(p: string) {
    const ok = window.confirm(`Delete ${p}?`);
    if (!ok) return;
    await api.deleteFile(p);
    await refreshFiles();
    if (selectedPath === p) {
      const list = (await api.listFiles()).files;
      setFiles(list);
      const sameDir = dirOf(p);
      const nextInDir = list.find((f) => dirOf(f) === sameDir) || list[0] || "";
      if (nextInDir) await openFile(nextInDir);
      else {
        setSelectedPath("");
        setContent("");
        setDirty(false);
      }
    }
  }

  async function onSearch() {
    if (!searchQuery.trim()) return setHits([]);
    const r = await api.search(searchQuery.trim());
    setHits(r.hits);
  }

  async function sendChat() {
    const text = chatInput.trim();
    if (!text || chatBusy) return;
    setChatInput("");
    const next: ChatMsg[] = [...chatMessages, { role: "user", content: text }];
    setChatMessages(next);
    setChatBusy(true);
    try {
      const r = await api.chat(next.filter((m) => m.role !== "assistant" || m.content !== ""), allowWrites, llmModel);
      setChatMessages([...next, { role: "assistant", content: r.message || "(no content)" }]);
      await refreshFiles();
    } catch (e: any) {
      setChatMessages([...next, { role: "assistant", content: `Error: ${String(e?.message || e)}` }]);
    } finally {
      setChatBusy(false);
    }
  }

  return (
    <div className="layout">
      <aside className="panel left">
        <div className="panelHeader">
          <div className="title">Files</div>
          <button onClick={() => void onCreate()}>New</button>
        </div>
        <div className="searchBox">
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search…"
            onKeyDown={(e) => {
              if (e.key === "Enter") void onSearch();
            }}
          />
          <button onClick={() => void onSearch()}>Go</button>
        </div>
        {hits.length > 0 && (
          <div className="hits">
            {hits.slice(0, 50).map((h, idx) => (
              <button
                key={`${h.path}:${h.line}:${idx}`}
                className="hit"
                onClick={() => {
                  setHits([]);
                  setSearchQuery("");
                  setCurrentDir(dirOf(h.path));
                  void openFile(h.path);
                }}
              >
                <div className="hitPath">
                  {h.path}:{h.line}
                </div>
                <div className="hitText">{h.text}</div>
              </button>
            ))}
          </div>
        )}
        <div className="fileList">
          <div className="navHeader">
            <div className="navPath">
              <button className="crumb" onClick={() => setCurrentDir("")}>
                notes
              </button>
              {breadcrumbs.map((c) => (
                <React.Fragment key={c.path}>
                  <span className="sep">/</span>
                  <button className="crumb" onClick={() => setCurrentDir(c.path)}>
                    {c.name}
                  </button>
                </React.Fragment>
              ))}
            </div>
            {currentDir && (
              <button className="upBtn" onClick={() => setCurrentDir(parentDir(currentDir))} title="Up">
                Up
              </button>
            )}
          </div>
          {entries.length === 0 && <div className="empty">No notes in this folder</div>}
          {entries.map((e) => {
            if (e.kind === "dir") {
              const nextDir = joinPath(currentDir, e.name);
              return (
                <div key={`dir:${nextDir}`} className="fileRow dirRow">
                  <button className="fileBtn dirBtn" onClick={() => setCurrentDir(nextDir)}>
                    {e.name}/
                  </button>
                </div>
              );
            }
            const full = e.path;
            return (
              <div key={full} className={`fileRow ${full === selectedPath ? "active" : ""}`}>
                <button className="fileBtn" onClick={() => void openFile(full)}>
                  {e.name}
                </button>
                <button className="miniBtn" title="Rename" onClick={() => void onRename(full)}>
                  R
                </button>
                <button className="miniBtn" title="Delete" onClick={() => void onDelete(full)}>
                  D
                </button>
              </div>
            );
          })}
        </div>
      </aside>

      <main className="panel center">
        <div className="panelHeader">
          <div className="title">{selectedPath || "No file selected"}</div>
          <div className="row">
            {dirty && <span className="badge">unsaved</span>}
            <button disabled={!selectedPath} onClick={() => void save()}>
              Save
            </button>
          </div>
        </div>
        <div className="editorWrap">
          <textarea
            className="editor"
            value={content}
            onChange={(e) => {
              setContent(e.target.value);
              setDirty(true);
            }}
            spellCheck={false}
          />
          <div className="preview" dangerouslySetInnerHTML={{ __html: previewHtml }} />
        </div>
        <div className="status">{status}</div>
      </main>

      <aside className="panel right">
        <div className="panelHeader">
          <div className="title">Chat</div>
          <div className="chatHeaderRight">
            {llmModels.length > 0 && (
              <select
                className="modelSelect"
                value={llmModel}
                onChange={(e) => {
                  const v = e.target.value;
                  setLlmModel(v);
                  window.localStorage.setItem("mdsw_model", v);
                }}
                title="Model"
              >
                {llmModels.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            )}
            {llmModels.length === 0 && <span className="modelLabel">gemini</span>}
          </div>
          <label className="toggle">
            <input checked={allowWrites} type="checkbox" onChange={(e) => setAllowWrites(e.target.checked)} />
            Allow AI writes
          </label>
        </div>
        <div className="chat">
          {chatMessages.map((m, idx) => (
            <div key={idx} className={`msg ${m.role}`}>
              <div className="role">{m.role}</div>
              <div className="bubble">{m.content}</div>
            </div>
          ))}
        </div>
        <div className="chatInput">
          <input
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            placeholder={chatBusy ? "Thinking…" : "Ask…"}
            disabled={chatBusy}
            onKeyDown={(e) => {
              if (e.key === "Enter") void sendChat();
            }}
          />
          <button disabled={chatBusy} onClick={() => void sendChat()}>
            Send
          </button>
        </div>
      </aside>
    </div>
  );
}
