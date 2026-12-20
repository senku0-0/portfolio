import { useEffect, useMemo, useRef, useState } from "react";
import {
  supportsFileSystemAccess,
  clearSavedHandles,
  pickBlogsFile,
  pickImagesFolder,
  pickProjectRoot,
  loadRootName,
  loadBlogsHandle,
  loadImagesHandle,
  readBlogsFile,
  writeBlogsFile,
  writeImageFile,
  imagePathFromUrl,
  deleteImagePath,
  removeFolder,
} from "../lib/fileSystem";
import "../CSS/BlogEditor.css";

function slugify(value, fallback = "") {
  const base = String(value || "").toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return base || fallback;
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function emptySection(index = 0) {
  return { id: `section-${index + 1}`, title: `Section ${index + 1}`, content: "<p><br></p>" };
}

function emptyTab(index = 0) {
  return {
    id: `tab-${index + 1}`, title: `Tab ${index + 1}`, description: "",
    articleTitle: `Tab ${index + 1}`, sections: [emptySection(0)],
  };
}

function emptyPost() {
  return {
    id: "", title: "", description: "", date: todayIso(), tocEnabled: true,
    sections: [], tabs: [],
  };
}

/**
 * Older posts keep their first article in `sections`, which the published page doesn't show once a post
 * has tabs. Everything is a tab now, so move those sections into a normal, renamable tab.
 */
function migrateMainToTab(post) {
  const main = post.sections || [];
  if (!main.length) return post;
  const tabs = post.tabs || [];
  const id = uniqueId("main-article", tabs.map((t) => t.id));
  const tab = { id, title: "Main article", description: "", articleTitle: post.title || "Main article", sections: main };
  return { ...post, sections: [], tabs: [tab, ...tabs] };
}

// Every image path ("folder/file.png") referenced anywhere inside a post.
function collectImagePaths(post) {
  const paths = new Set();
  const text = JSON.stringify(post || {});
  for (const m of text.matchAll(/blog(?: |%20)photo\/[^"'\\<>\s?#)]+/gi)) {
    const p = imagePathFromUrl(m[0]);
    if (p) paths.add(p);
  }
  return paths;
}

function folderOfPost(post) {
  for (const p of collectImagePaths(post)) if (p.includes("/")) return p.split("/")[0];
  return null;
}

function clone(value) { return JSON.parse(JSON.stringify(value)); }

const ALLOWED_TAGS = new Set([
  "P", "BR", "B", "STRONG", "I", "EM", "U", "S", "STRIKE", "DEL",
  "H2", "H3", "H4", "UL", "OL", "LI", "A", "CODE", "PRE", "BLOCKQUOTE",
  "SPAN", "DIV", "IMG", "HR", "TABLE", "THEAD", "TBODY", "TR", "TH",
  "TD", "LABEL", "INPUT", "SUB", "SUP", "FIGURE", "FIGCAPTION",
]);

const ALLOWED_ATTRS = new Set([
  "href", "src", "alt", "title", "class", "colspan", "rowspan", "type", "checked", "style",
]);

function sanitizeHtml(html) {
  const doc = new DOMParser().parseFromString(String(html), "text/html");
  const walk = (node) => {
    Array.from(node.childNodes).forEach((child) => {
      if (child.nodeType === 8) { child.remove(); return; }
      if (child.nodeType !== 1) return;
      const tag = child.tagName.toUpperCase();
      if (["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "LINK", "META"].includes(tag)) { child.remove(); return; }
      if (!ALLOWED_TAGS.has(tag)) {
        const fragment = doc.createDocumentFragment();
        while (child.firstChild) fragment.appendChild(child.firstChild);
        child.replaceWith(fragment); walk(node); return;
      }
      Array.from(child.attributes).forEach((attr) => {
        const name = attr.name.toLowerCase(); const value = attr.value || "";
        const bad = name.startsWith("on") || name === "srcset" || !ALLOWED_ATTRS.has(name) || /^\s*javascript:/i.test(value);
        if (bad) child.removeAttribute(attr.name);
      });
      walk(child);
    });
  };
  walk(doc.body); return doc.body.innerHTML;
}

const BLOCK_OPTIONS = [
  { value: "p", label: "Paragraph", tag: "<p>" },
  { value: "h2", label: "Heading 2", tag: "<h2>" },
  { value: "h3", label: "Heading 3", tag: "<h3>" },
  { value: "blockquote", label: "Quote", tag: "<blockquote>" },
  { value: "pre", label: "Code block", tag: "<pre>" },
];

const ICONS = {
  bold: <><path d="M6 4h8a4 4 0 0 1 0 8H6z" /><path d="M6 12h9a4 4 0 0 1 0 8H6z" /></>,
  italic: <><line x1="19" y1="4" x2="10" y2="4" /><line x1="14" y1="20" x2="5" y2="20" /><line x1="15" y1="4" x2="9" y2="20" /></>,
  underline: <><path d="M6 4v6a6 6 0 0 0 12 0V4" /><line x1="4" y1="20" x2="20" y2="20" /></>,
  strike: <><path d="M16 4H9a3 3 0 0 0-2.83 4" /><path d="M14 12a4 4 0 0 1 0 8H6" /><line x1="4" y1="12" x2="20" y2="12" /></>,
  bullets: <><line x1="9" y1="6" x2="21" y2="6" /><line x1="9" y1="12" x2="21" y2="12" /><line x1="9" y1="18" x2="21" y2="18" /><circle cx="4.5" cy="6" r="1" /><circle cx="4.5" cy="12" r="1" /><circle cx="4.5" cy="18" r="1" /></>,
  numbers: <><line x1="10" y1="6" x2="21" y2="6" /><line x1="10" y1="12" x2="21" y2="12" /><line x1="10" y1="18" x2="21" y2="18" /><path d="M4 6h1v4" /><path d="M4 10h2" /><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1" /></>,
  checklist: <><path d="m3 17 2 2 4-4" /><path d="m3 7 2 2 4-4" /><path d="M13 6h8" /><path d="M13 12h8" /><path d="M13 18h8" /></>,
  alignLeft: <><line x1="21" y1="6" x2="3" y2="6" /><line x1="15" y1="12" x2="3" y2="12" /><line x1="17" y1="18" x2="3" y2="18" /></>,
  alignCenter: <><line x1="21" y1="6" x2="3" y2="6" /><line x1="17" y1="12" x2="7" y2="12" /><line x1="19" y1="18" x2="5" y2="18" /></>,
  alignRight: <><line x1="21" y1="6" x2="3" y2="6" /><line x1="21" y1="12" x2="9" y2="12" /><line x1="21" y1="18" x2="7" y2="18" /></>,
  textColor: <><path d="m6 16 6-12 6 12" /><path d="M8.5 11h7" /></>,
  highlight: <><path d="m9 11-6 6v3h9l3-3" /><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" /></>,
  link: <><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></>,
  image: <><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="9" cy="9" r="2" /><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21" /></>,
  globe: <><circle cx="12" cy="12" r="10" /><path d="M2 12h20" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></>,
  hr: <line x1="4" y1="12" x2="20" y2="12" />,
  eraser: <><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21" /><path d="M22 21H7" /><path d="m5 11 9 9" /></>,
  undo: <><path d="M3 7v6h6" /><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13" /></>,
  redo: <><path d="M21 7v6h-6" /><path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7" /></>,
  up: <><path d="m5 12 7-7 7 7" /><path d="M12 19V5" /></>,
  down: <><path d="M12 5v14" /><path d="m19 12-7 7-7-7" /></>,
  close: <><path d="M18 6 6 18" /><path d="m6 6 12 12" /></>,
  plus: <><path d="M12 5v14" /><path d="M5 12h14" /></>,
  chevron: <path d="m9 18 6-6-6-6" />,
  sidebar: <><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M9 3v18" /></>,
  check: <path d="M20 6 9 17l-5-5" />,
  alert: <><circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" /></>,
  folder: <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />,
  folderOpen: <path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2" />,
  file: <><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z" /><path d="M14 2v4a2 2 0 0 0 2 2h4" /></>,
  pencil: <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z" />,
  trash: <><path d="M3 6h18" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></>,
};

function Icon({ name, size = 17 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}

const CHECKLIST_HTML = '<ul class="blog-checklist"><li><label><input type="checkbox"> First item</label></li><li><label><input type="checkbox"> Second item</label></li></ul>';

function ToolButton({ icon, title, onRun, active = false, disabled = false }) {
  return (
    <button
      type="button"
      className={`be-tool${active ? " is-active" : ""}`}
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onRun}
    >
      <Icon name={icon} />
    </button>
  );
}

const SEL_MARK = ' data-be-sel="1"';
const stripMarks = (html) => html.split(SEL_MARK).join("");

// Make sure there is always a line to click into after an image / divider.
function ensureTrailingParagraph(el) {
  const last = el.lastElementChild;
  if (!last) return;
  const onlyImage = last.tagName === "P" && !last.textContent.trim() && last.querySelector("img");
  if (["IMG", "HR", "FIGURE", "TABLE"].includes(last.tagName) || onlyImage) {
    el.insertAdjacentHTML("beforeend", "<p><br></p>");
  }
}

function RichTextEditor({ value, onChange, onUploadImage, placeholder = "Write your content…" }) {
  const editorRef = useRef(null); const fileRef = useRef(null); const savedRange = useRef(null);
  const [uploading, setUploading] = useState(false); const [error, setError] = useState("");
  const [active, setActive] = useState({});
  const [block, setBlock] = useState("p");
  const [fgColor, setFgColor] = useState("#ef4444");
  const [hlColor, setHlColor] = useState("#fde68a");
  const [selImg, setSelImg] = useState(null);
  const [altText, setAltText] = useState("");
  const [, setTick] = useState(0);

  const words = useMemo(
    () => (value || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").trim().split(/\s+/).filter(Boolean).length,
    [value]
  );
  const isEmpty = words === 0 && !/<(img|hr|ul|ol|pre|table|blockquote)/i.test(value || "");

  // Highlight toolbar buttons that match the formatting at the caret.
  useEffect(() => {
    const onSelectionChange = () => {
      const el = editorRef.current; const sel = window.getSelection();
      if (!el || !sel || !sel.anchorNode || !el.contains(sel.anchorNode)) return;
      const q = (c) => { try { return document.queryCommandState(c); } catch { return false; } };
      setActive({
        bold: q("bold"), italic: q("italic"), underline: q("underline"), strike: q("strikeThrough"),
        ul: q("insertUnorderedList"), ol: q("insertOrderedList"),
        left: q("justifyLeft"), center: q("justifyCenter"), right: q("justifyRight"),
      });
      let current = "";
      try { current = document.queryCommandValue("formatBlock").toLowerCase().replace(/[<>]/g, ""); } catch { /* ignore */ }
      setBlock(BLOCK_OPTIONS.some((o) => o.value === current) ? current : "p");
    };
    document.addEventListener("selectionchange", onSelectionChange);
    return () => document.removeEventListener("selectionchange", onSelectionChange);
  }, []);

  useEffect(() => {
    const el = editorRef.current; if (!el) return;
    const next = value || ""; if (stripMarks(el.innerHTML) !== next) { el.innerHTML = next; setSelImg(null); }
  }, [value]);

  const emit = () => {
    const el = editorRef.current; if (!el) return;
    ensureTrailingParagraph(el);
    if (selImg && !el.contains(selImg)) setSelImg(null);
    onChange(stripMarks(el.innerHTML));
  };

  /* ---- image selection & controls ---- */
  const clearImageMark = () => {
    editorRef.current?.querySelectorAll("img[data-be-sel]").forEach((i) => i.removeAttribute("data-be-sel"));
  };

  const selectImage = (img) => {
    clearImageMark();
    img.setAttribute("data-be-sel", "1");
    setSelImg(img); setAltText(img.getAttribute("alt") || "");
    const range = document.createRange(); range.selectNode(img);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
  };

  const deselectImage = () => { clearImageMark(); setSelImg(null); };

  const onEditorClick = (e) => {
    if (e.target.tagName === "IMG") selectImage(e.target);
    else if (selImg) deselectImage();
  };

  const imageChanged = () => { setTick((t) => t + 1); emit(); };

  const setImgWidth = (percent) => {
    if (!selImg) return;
    selImg.style.width = `${percent}%`; selImg.style.maxWidth = "100%"; selImg.style.height = "auto";
    imageChanged();
  };

  const setImgAlign = (align) => {
    if (!selImg) return;
    selImg.style.display = "block";
    selImg.style.marginLeft = align === "left" ? "0" : "auto";
    selImg.style.marginRight = align === "right" ? "0" : "auto";
    imageChanged();
  };

  const setImgAlt = (value) => {
    setAltText(value);
    if (selImg) { selImg.setAttribute("alt", value); emit(); }
  };

  const removeImage = () => {
    if (!selImg) return;
    selImg.remove(); setSelImg(null); emit();
  };

  // Add an empty line above/below the image so text can be typed there.
  const addLineAround = (where) => {
    const el = editorRef.current; if (!el || !selImg) return;
    let block = selImg;
    while (block.parentNode && block.parentNode !== el) block = block.parentNode;
    const p = document.createElement("p"); p.innerHTML = "<br>";
    block.parentNode.insertBefore(p, where === "before" ? block : block.nextSibling);
    deselectImage();
    const range = document.createRange(); range.setStart(p, 0); range.collapse(true);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    el.focus(); emit();
  };

  const imgWidth = selImg ? parseInt(selImg.style.width, 10) || 100 : 100;
  const imgAlign = !selImg ? "left"
    : selImg.style.marginLeft === "auto" && selImg.style.marginRight === "auto" ? "center"
    : selImg.style.marginLeft === "auto" ? "right" : "left";

  const saveSelection = () => {
    const selection = window.getSelection(); const el = editorRef.current;
    if (!el || !selection || selection.rangeCount === 0) return;
    if (!el.contains(selection.anchorNode)) return;
    savedRange.current = selection.getRangeAt(0).cloneRange();
  };

  const restoreSelection = () => {
    const el = editorRef.current; if (!el) return;
    el.focus(); const range = savedRange.current; if (!range) return;
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
  };

  const exec = (command, arg = null, options = {}) => {
    const el = editorRef.current; if (!el) return;
    const { useCss = false, restore = false } = options;
    el.focus(); if (restore) restoreSelection();
    try { document.execCommand("styleWithCSS", false, useCss); document.execCommand(command, false, arg); }
    catch { setError(`Your browser blocked "${command}"`); }
    emit();
  };

  const insertHtml = (html) => exec("insertHTML", html);
  const insertImage = (url, alt = "") => { const safeAlt = String(alt).replace(/"/g, "&quot;"); insertHtml(`<img src="${url}" alt="${safeAlt}" />`); };

  const uploadFiles = async (files) => {
    const images = files.filter((file) => file.type.startsWith("image/"));
    if (!images.length) return;
    if (!onUploadImage) { setError("Image uploads are not configured."); return; }
    setError(""); setUploading(true);
    try {
      for (const file of images) {
        const { url } = await onUploadImage(file);
        restoreSelection(); insertImage(url, file.name);
      }
    } catch (err) { setError(err.message); } finally { setUploading(false); }
  };

  const onPickFile = async (e) => { const files = Array.from(e.target.files || []); e.target.value = ""; await uploadFiles(files); };

  const onPaste = (e) => {
    e.preventDefault(); const clipboard = e.clipboardData; if (!clipboard) return;
    const html = clipboard.getData("text/html"); const text = clipboard.getData("text/plain");
    const pastedFiles = Array.from(clipboard.files || []);
    if (pastedFiles.some((f) => f.type.startsWith("image/"))) { saveSelection(); uploadFiles(pastedFiles); return; }
    const clean = html ? sanitizeHtml(html) : String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>");
    document.execCommand("insertHTML", false, clean); emit();
  };

  const onDrop = async (e) => {
    const files = Array.from(e.dataTransfer?.files || []);
    if (!files.some((f) => f.type.startsWith("image/"))) return;
    e.preventDefault(); saveSelection(); await uploadFiles(files);
  };

  const addLink = () => {
    saveSelection(); const url = window.prompt("Link URL", "https://"); if (!url) return;
    if (!/^(https?:|mailto:|#|\/)/i.test(url)) { setError("Only http(s), mailto, anchors and site-relative links are allowed."); return; }
    restoreSelection();
    if (window.getSelection()?.isCollapsed) insertHtml(`<a href="${url}">${url}</a>`);
    else exec("createLink", url);
  };

  const addImageByUrl = () => {
    saveSelection(); const url = window.prompt("Image URL", "blog photo/"); if (!url) return;
    restoreSelection(); insertImage(url);
  };

  return (
    <div className="be-rte">
      <div className="be-toolbar" role="toolbar" aria-label="Formatting">
        <div className="be-tool-group">
          <select
            className="be-select"
            aria-label="Text style"
            title="Text style"
            value={block}
            onChange={(e) => { const opt = BLOCK_OPTIONS.find((o) => o.value === e.target.value); if (opt) { setBlock(opt.value); exec("formatBlock", opt.tag, { restore: true }); } }}
          >
            {BLOCK_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
        <div className="be-tool-group">
          <ToolButton icon="bold" title="Bold (Ctrl+B)" active={active.bold} onRun={() => exec("bold")} />
          <ToolButton icon="italic" title="Italic (Ctrl+I)" active={active.italic} onRun={() => exec("italic")} />
          <ToolButton icon="underline" title="Underline (Ctrl+U)" active={active.underline} onRun={() => exec("underline")} />
          <ToolButton icon="strike" title="Strikethrough" active={active.strike} onRun={() => exec("strikeThrough")} />
        </div>
        <div className="be-tool-group">
          <ToolButton icon="bullets" title="Bullet list" active={active.ul} onRun={() => exec("insertUnorderedList")} />
          <ToolButton icon="numbers" title="Numbered list" active={active.ol} onRun={() => exec("insertOrderedList")} />
          <ToolButton icon="checklist" title="Checklist" onRun={() => insertHtml(CHECKLIST_HTML)} />
        </div>
        <div className="be-tool-group">
          <ToolButton icon="alignLeft" title="Align left" active={active.left} onRun={() => exec("justifyLeft")} />
          <ToolButton icon="alignCenter" title="Align center" active={active.center} onRun={() => exec("justifyCenter")} />
          <ToolButton icon="alignRight" title="Align right" active={active.right} onRun={() => exec("justifyRight")} />
        </div>
        <div className="be-tool-group">
          <label className="be-tool be-color" title="Text colour">
            <Icon name="textColor" />
            <span className="be-colorbar" style={{ background: fgColor }} />
            <input type="color" value={fgColor} onMouseDown={saveSelection} onChange={(e) => { setFgColor(e.target.value); exec("foreColor", e.target.value, { useCss: true, restore: true }); }} />
          </label>
          <label className="be-tool be-color" title="Highlight">
            <Icon name="highlight" />
            <span className="be-colorbar" style={{ background: hlColor }} />
            <input type="color" value={hlColor} onMouseDown={saveSelection} onChange={(e) => { setHlColor(e.target.value); exec("hiliteColor", e.target.value, { useCss: true, restore: true }); }} />
          </label>
        </div>
        <div className="be-tool-group">
          <ToolButton icon="link" title="Insert link" onRun={addLink} />
          <ToolButton icon="image" title={uploading ? "Uploading…" : "Upload image"} disabled={uploading} onRun={() => { saveSelection(); fileRef.current?.click(); }} />
          <ToolButton icon="globe" title="Image from URL" onRun={addImageByUrl} />
          <ToolButton icon="hr" title="Divider" onRun={() => insertHtml("<hr>")} />
        </div>
        <div className="be-tool-group">
          <ToolButton icon="eraser" title="Clear formatting" onRun={() => exec("removeFormat")} />
          <ToolButton icon="undo" title="Undo" onRun={() => exec("undo")} />
          <ToolButton icon="redo" title="Redo" onRun={() => exec("redo")} />
        </div>
        {selImg && (
          <div className="be-imgbar" role="group" aria-label="Image settings">
            <span className="be-imgbar-title"><Icon name="image" size={15} /> Image</span>
            <div className="be-imgbar-group">
              {[25, 50, 75, 100].map((p) => (
                <button key={p} type="button" className={`be-chip${imgWidth === p ? " is-active" : ""}`} onMouseDown={(e) => e.preventDefault()} onClick={() => setImgWidth(p)}>{p}%</button>
              ))}
            </div>
            <input type="range" min="10" max="100" step="5" value={imgWidth} aria-label="Image width" onChange={(e) => setImgWidth(Number(e.target.value))} />
            <div className="be-imgbar-group">
              <ToolButton icon="alignLeft" title="Image left" active={imgAlign === "left"} onRun={() => setImgAlign("left")} />
              <ToolButton icon="alignCenter" title="Image centre" active={imgAlign === "center"} onRun={() => setImgAlign("center")} />
              <ToolButton icon="alignRight" title="Image right" active={imgAlign === "right"} onRun={() => setImgAlign("right")} />
            </div>
            <input className="be-imgbar-alt" value={altText} placeholder="Alt text (describe the image)" onChange={(e) => setImgAlt(e.target.value)} />
            <div className="be-imgbar-group">
              <button type="button" className="be-chip" onMouseDown={(e) => e.preventDefault()} onClick={() => addLineAround("before")}>+ Line above</button>
              <button type="button" className="be-chip" onMouseDown={(e) => e.preventDefault()} onClick={() => addLineAround("after")}>+ Line below</button>
              <button type="button" className="be-chip be-chip-danger" onMouseDown={(e) => e.preventDefault()} onClick={removeImage}>Delete</button>
              <button type="button" className="be-chip" onMouseDown={(e) => e.preventDefault()} onClick={deselectImage}>Done</button>
            </div>
          </div>
        )}
      </div>
      <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={onPickFile} />
      <div ref={editorRef} className={`be-editor${isEmpty ? " is-empty" : ""}`} contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" spellCheck data-placeholder={placeholder} onInput={emit} onBlur={emit} onPaste={onPaste} onDrop={onDrop} onDragOver={(e) => e.preventDefault()} onKeyUp={saveSelection} onMouseUp={saveSelection} onClick={onEditorClick} />
      {error && <p className="be-error">{error}</p>}
      <div className="be-rte-status">
        <span>{uploading ? "Uploading image…" : "Paste or drop images to upload"}</span>
        <span>{words} {words === 1 ? "word" : "words"}</span>
      </div>
    </div>
  );
}

/* ======================= Article / section tree ======================= */

const MAIN = -1; // index used for the main article (everything else is draft.tabs[i])

const AUTO_SECTION_ID = /^section-\d+$/;

function articleSections(draft, a) {
  return a === MAIN ? draft.sections : (draft.tabs[a]?.sections || []);
}

function withSections(draft, a, sections) {
  return a === MAIN
    ? { ...draft, sections }
    : { ...draft, tabs: draft.tabs.map((t, i) => (i === a ? { ...t, sections } : t)) };
}

function uniqueId(base, taken) {
  const root = base || "section";
  let id = root; let n = 2;
  while (taken.includes(id)) id = `${root}-${n++}`;
  return id;
}

function appendSection(draft, a) {
  const list = articleSections(draft, a);
  const n = list.length + 1;
  const section = { id: uniqueId(`section-${n}`, list.map((x) => x.id)), title: `Section ${n}`, content: "<p><br></p>" };
  return { draft: withSections(draft, a, [...list, section]), index: list.length };
}

// Update a section. While its id is still "automatic", keep it in sync with the title.
function patchSection(draft, a, s, patch) {
  const list = articleSections(draft, a);
  const cur = list[s]; if (!cur) return draft;
  const next = { ...cur, ...patch };
  if (patch.title !== undefined) {
    const auto = !cur.id || cur.id === slugify(cur.title) || AUTO_SECTION_ID.test(cur.id);
    if (auto) next.id = uniqueId(slugify(patch.title, cur.id || `section-${s + 1}`), list.filter((_, i) => i !== s).map((x) => x.id));
  }
  return withSections(draft, a, list.map((x, i) => (i === s ? next : x)));
}

function patchTab(draft, a, patch) {
  return {
    ...draft,
    tabs: draft.tabs.map((t, i) => {
      if (i !== a) return t;
      const next = { ...t, ...patch };
      if (patch.title !== undefined) {
        const auto = !t.id || t.id === slugify(t.title) || /^tab-\d+$/.test(t.id);
        if (auto) next.id = uniqueId(slugify(patch.title, t.id || `tab-${i + 1}`), draft.tabs.filter((_, j) => j !== i).map((x) => x.id));
        if (!t.articleTitle || t.articleTitle === t.title || /^Tab \d+$/.test(t.articleTitle)) next.articleTitle = patch.title;
      }
      return next;
    }),
  };
}

// Move a section (possibly into another article). toIndex is the insertion slot BEFORE removal.
function moveSection(draft, from, toA, toIndex) {
  const src = articleSections(draft, from.a);
  let item = src[from.s];
  const removed = withSections(draft, from.a, src.filter((_, i) => i !== from.s));
  const dest = articleSections(removed, toA);
  let idx = toIndex;
  if (toA === from.a && from.s < toIndex) idx -= 1;
  if (toA !== from.a) item = { ...item, id: uniqueId(item.id, dest.map((x) => x.id)) };
  const out = [...dest]; out.splice(idx, 0, item);
  return { draft: withSections(removed, toA, out), index: idx };
}

// After tabs are reordered/removed, re-key per-tab UI state. order[newIndex] = oldIndex.
function reorderKeys(map, order) {
  const next = map[MAIN] !== undefined ? { [MAIN]: map[MAIN] } : {};
  order.forEach((oldIdx, newIdx) => { if (map[oldIdx] !== undefined) next[newIdx] = map[oldIdx]; });
  return next;
}

function InlineName({ value, onCommit, onCancel }) {
  const [text, setText] = useState(value);
  const ref = useRef(null); const done = useRef(false);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const finish = (commit) => { if (done.current) return; done.current = true; commit ? onCommit(text) : onCancel(); };
  return (
    <input
      ref={ref}
      className="be-tree-input"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => finish(true)}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Enter") { e.preventDefault(); finish(true); }
        else if (e.key === "Escape") { e.preventDefault(); finish(false); }
      }}
    />
  );
}

function ExplorerTree({ draft, setDraft, target, setTarget }) {
  const [collapsed, setCollapsed] = useState({});
  const [renaming, setRenaming] = useState(null); // { a } or { a, s }
  const dragRef = useRef(null);
  const [dragging, setDragging] = useState(null);
  const [drop, setDrop] = useState(null);

  const isOpen = (a) => !collapsed[a];
  const toggle = (a) => setCollapsed((c) => ({ ...c, [a]: !c[a] }));
  const expand = (a) => setCollapsed((c) => (c[a] ? { ...c, [a]: false } : c));

  /* ---- add / rename / delete ---- */
  const addTab = () => {
    const index = draft.tabs.length;
    setDraft({ ...draft, tabs: [...draft.tabs, emptyTab(index)] });
    setTarget({ type: "folder", a: index });
    setRenaming({ a: index });
  };

  const addSection = (a) => {
    const res = appendSection(draft, a);
    setDraft(res.draft); expand(a);
    setTarget({ type: "section", a, s: res.index });
    setRenaming({ a, s: res.index });
  };

  const commitFolderName = (a, value) => {
    setRenaming(null);
    const title = value.trim(); if (!title) return;
    setDraft((d) => patchTab(d, a, { title }));
  };

  const commitSectionName = (a, s, value) => {
    setRenaming(null);
    const title = value.trim(); if (!title) return;
    setDraft((d) => patchSection(d, a, s, { title }));
  };

  const removeTab = (a) => {
    const tab = draft.tabs[a];
    if (!window.confirm(`Delete the tab "${tab.title}" and its ${tab.sections.length} section(s)?`)) return;
    const order = draft.tabs.map((_, i) => i).filter((i) => i !== a);
    setDraft({ ...draft, tabs: draft.tabs.filter((_, i) => i !== a) });
    setCollapsed((c) => reorderKeys(c, order));
    setTarget({ type: "meta" });
  };

  const removeSection = (a, s) => {
    const list = articleSections(draft, a);
    const hasText = (list[s]?.content || "").replace(/<[^>]*>/g, "").trim().length > 0;
    if (hasText && !window.confirm(`Delete section "${list[s].title}"?`)) return;
    setDraft(withSections(draft, a, list.filter((_, i) => i !== s)));
    if (target.type === "section" && target.a === a) {
      if (target.s === s) setTarget({ type: "folder", a });
      else if (target.s > s) setTarget({ ...target, s: target.s - 1 });
    }
  };

  /* ---- drag & drop ---- */
  const startDrag = (e, payload) => {
    dragRef.current = payload; setDragging(payload);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", payload.kind);
  };
  const endDrag = () => { dragRef.current = null; setDragging(null); setDrop(null); };
  const half = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    return e.clientY < r.top + r.height / 2 ? "before" : "after";
  };
  const hint = (next) => setDrop((p) => (p && p.kind === next.kind && p.a === next.a && p.s === next.s && p.pos === next.pos ? p : next));

  const doMoveSection = (from, toA, toIndex) => {
    const res = moveSection(draft, from, toA, toIndex);
    setDraft(res.draft); expand(toA);
    setTarget({ type: "section", a: toA, s: res.index });
  };

  const doMoveFolder = (from, toIndex) => {
    const tabs = [...draft.tabs];
    const order = tabs.map((_, i) => i);
    const [item] = tabs.splice(from, 1);
    const [orig] = order.splice(from, 1);
    const idx = from < toIndex ? toIndex - 1 : toIndex;
    tabs.splice(idx, 0, item); order.splice(idx, 0, orig);
    setDraft({ ...draft, tabs });
    setCollapsed((c) => reorderKeys(c, order));
    if (target.type !== "meta" && target.a !== MAIN) setTarget({ ...target, a: order.indexOf(target.a) });
  };

  const overSection = (e, a, s) => {
    const d = dragRef.current; if (!d || d.kind !== "section") return;
    e.preventDefault(); e.dataTransfer.dropEffect = "move";
    hint({ kind: "section", a, s, pos: half(e) });
  };
  const dropOnSection = (e, a, s) => {
    const d = dragRef.current; if (!d || d.kind !== "section") return;
    e.preventDefault();
    doMoveSection(d, a, half(e) === "before" ? s : s + 1);
    endDrag();
  };
  const overFolder = (e, a) => {
    const d = dragRef.current; if (!d) return;
    if (d.kind === "section") { e.preventDefault(); e.dataTransfer.dropEffect = "move"; hint({ kind: "folder-into", a }); }
    else if (d.kind === "folder" && d.a !== a) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; hint({ kind: "folder-order", a, pos: a === MAIN ? "after" : half(e) }); }
  };
  const dropOnFolder = (e, a) => {
    const d = dragRef.current; if (!d) return;
    e.preventDefault();
    if (d.kind === "section") doMoveSection(d, a, articleSections(draft, a).length);
    else if (d.kind === "folder" && d.a !== a) doMoveFolder(d.a, a === MAIN ? 0 : (half(e) === "before" ? a : a + 1));
    endDrag();
  };

  const folders = [
    ...draft.tabs.map((t, i) => ({ a: i, title: t.title || `Tab ${i + 1}`, sections: t.sections })),
  ];

  return (
    <>
      <div className="be-tree-head">
        <p className="be-sidebar-label">Tabs</p>
        <button type="button" className="be-icon-box" title="Add tab" aria-label="Add tab" onClick={addTab}><Icon name="plus" size={15} /></button>
      </div>

      {draft.tabs.length === 0 && <p className="be-tree-empty">No tabs yet. Click <strong>+</strong> to add your first one.</p>}

      <div className="be-tree" role="tree" onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDrop(null); }}>
        {folders.map(({ a, title, sections }) => {
          const open = isOpen(a);
          const folderSel = target.type === "folder" && target.a === a;
          const renamingFolder = renaming && renaming.a === a && renaming.s === undefined;
          const folderDrop =
            drop?.kind === "folder-into" && drop.a === a ? " drop-into"
            : drop?.kind === "folder-order" && drop.a === a ? ` drop-${drop.pos}` : "";
          return (
            <div className="be-tree-group" key={a}>
              <div
                role="treeitem"
                aria-expanded={open}
                className={`be-tree-row be-tree-folder${folderSel ? " is-active" : ""}${folderDrop}${dragging?.kind === "folder" && dragging.a === a ? " is-dragging" : ""}`}
                draggable={a !== MAIN && !renamingFolder}
                onDragStart={(e) => a !== MAIN && startDrag(e, { kind: "folder", a })}
                onDragEnd={endDrag}
                onDragOver={(e) => overFolder(e, a)}
                onDrop={(e) => dropOnFolder(e, a)}
                onClick={() => { setTarget({ type: "folder", a }); toggle(a); }}
                onDoubleClick={() => a !== MAIN && setRenaming({ a })}
              >
                <span className={`be-chev${open ? " is-open" : ""}`} onClick={(e) => { e.stopPropagation(); toggle(a); }}><Icon name="chevron" size={14} /></span>
                <Icon name={open ? "folderOpen" : "folder"} size={15} />
                {renamingFolder
                  ? <InlineName value={title} onCommit={(v) => commitFolderName(a, v)} onCancel={() => setRenaming(null)} />
                  : <span className="be-tree-label">{title}</span>}
                {!renamingFolder && <span className="be-badge">{sections.length}</span>}
                {!renamingFolder && (
                  <span className="be-tree-actions">
                    <button type="button" title="Add section" onClick={(e) => { e.stopPropagation(); addSection(a); }}><Icon name="plus" size={14} /></button>
                    {a !== MAIN && <button type="button" title="Rename (double-click)" onClick={(e) => { e.stopPropagation(); setRenaming({ a }); }}><Icon name="pencil" size={13} /></button>}
                    {a !== MAIN && <button type="button" title="Delete tab" onClick={(e) => { e.stopPropagation(); removeTab(a); }}><Icon name="trash" size={13} /></button>}
                  </span>
                )}
              </div>

              {open && (
                <div className="be-tree-children" role="group">
                  {sections.length === 0 && <p className="be-tree-empty">No sections yet — use + to add one.</p>}
                  {sections.map((sec, s) => {
                    const sel = target.type === "section" && target.a === a && target.s === s;
                    const renamingSec = renaming && renaming.a === a && renaming.s === s;
                    const secDrop = drop?.kind === "section" && drop.a === a && drop.s === s ? ` drop-${drop.pos}` : "";
                    return (
                      <div
                        key={s}
                        role="treeitem"
                        className={`be-tree-row be-tree-file${sel ? " is-active" : ""}${secDrop}${dragging?.kind === "section" && dragging.a === a && dragging.s === s ? " is-dragging" : ""}`}
                        draggable={!renamingSec}
                        onDragStart={(e) => startDrag(e, { kind: "section", a, s })}
                        onDragEnd={endDrag}
                        onDragOver={(e) => overSection(e, a, s)}
                        onDrop={(e) => dropOnSection(e, a, s)}
                        onClick={() => setTarget({ type: "section", a, s })}
                        onDoubleClick={() => setRenaming({ a, s })}
                      >
                        <Icon name="file" size={14} />
                        {renamingSec
                          ? <InlineName value={sec.title} onCommit={(v) => commitSectionName(a, s, v)} onCancel={() => setRenaming(null)} />
                          : <span className="be-tree-label">{sec.title || "Untitled section"}</span>}
                        {!renamingSec && (
                          <span className="be-tree-actions">
                            <button type="button" title="Rename (double-click)" onClick={(e) => { e.stopPropagation(); setRenaming({ a, s }); }}><Icon name="pencil" size={13} /></button>
                            <button type="button" title="Delete section" onClick={(e) => { e.stopPropagation(); removeSection(a, s); }}><Icon name="trash" size={13} /></button>
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

    </>
  );
}

function SectionPane({ crumb, section, index, count, onChange, onMove, onRemove, onUploadImage }) {
  return (
    <div className="be-section">
      <p className="be-crumb">{crumb[0]} <span>›</span> <strong>{section.title || "Untitled section"}</strong></p>
      <div className="be-section-head">
        <span className="be-section-num">{index + 1}</span>
        <input className="be-input be-section-title" value={section.title} placeholder="Section title" onChange={(e) => onChange({ title: e.target.value })} />
        <label className="be-id-wrap" title="Anchor id used by the table of contents">
          <span>#</span>
          <input className="be-id-input" value={section.id} placeholder="anchor-id" onChange={(e) => onChange({ id: e.target.value })} />
        </label>
        <div className="be-section-tools">
          <button type="button" onClick={() => onMove(-1)} disabled={index === 0} title="Move up"><Icon name="up" size={15} /></button>
          <button type="button" onClick={() => onMove(1)} disabled={index === count - 1} title="Move down"><Icon name="down" size={15} /></button>
          <button type="button" className="be-danger" onClick={onRemove} title="Delete section"><Icon name="trash" size={15} /></button>
        </div>
      </div>
      <RichTextEditor value={section.content} onChange={(content) => onChange({ content })} onUploadImage={onUploadImage} />
    </div>
  );
}

function UnsupportedScreen({ onClose }) {
  return (
    <div className="be-overlay" role="dialog" aria-modal="true">
      <div className="be-panel be-panel-connect">
        <header className="be-header">
          <div><h2>Browser not supported</h2><p className="be-subtle">The editor needs the File System Access API.</p></div>
          <button type="button" className="be-close" onClick={onClose} title="Close">✕</button>
        </header>
        <div className="be-connect-body">
          <p>This editor writes directly to <code>src/data/blogs.json</code> and <code>public/blog photo/</code>, which requires <strong>Google Chrome, Microsoft Edge, or Brave</strong>.</p>
          <p className="be-hint">Firefox and Safari are not supported by this API.</p>
          <button type="button" className="be-primary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

function ConnectScreen({ state, blogsHandle, imagesHandle, rootName, onPickRoot, onPickBlogs, onPickImages, onConnect, onChangeFolder, onClose, errorMsg }) {
  return (
    <div className="be-overlay" role="dialog" aria-modal="true">
      <div className="be-panel be-panel-connect">
        <header className="be-header">
          <div><h2>Connect to your project</h2><p className="be-subtle">Writes directly to disk — commit with Git as usual.</p></div>
          <button type="button" className="be-close" onClick={onClose} title="Close">✕</button>
        </header>

        <div className="be-connect-body">
          {state === "needs-permission" ? (
            <>
              <p>Your browser needs permission to read and write to the previously selected files.</p>
              <div className="be-connect-actions">
                <button type="button" className="be-primary" onClick={onConnect}>Reconnect</button>
                <button type="button" className="be-secondary" onClick={onChangeFolder}>Pick different files</button>
              </div>
            </>
          ) : (
            <>
              {errorMsg && (
                <div style={{ padding: "1rem", background: "rgba(229, 72, 77, 0.1)", borderRadius: "8px", border: "1px solid rgba(229, 72, 77, 0.3)" }}>
                  <p className="be-error" style={{ margin: 0 }}>{errorMsg}</p>
                </div>
              )}

              <div className="be-stack" style={{ gap: "1.25rem" }}>
                <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                  <label style={{ fontSize: "0.85rem", fontWeight: 600 }}>Project folder (contains <code>src</code> and <code>public</code>)</label>
                  <div style={{ display: "flex", gap: "0.5rem" }}>
                    <input
                      className="be-input"
                      readOnly
                      title={rootName || ""}
                      value={rootName || ""}
                      placeholder="No folder selected..."
                      style={{ color: rootName ? "var(--accent)" : "var(--text-muted)", textOverflow: "ellipsis" }}
                    />
                    <button type="button" className="be-secondary" onClick={onPickRoot} style={{ whiteSpace: "nowrap" }}>
                      {rootName ? "Change" : "Browse..."}
                    </button>
                  </div>
                  <p className="be-hint" style={{ margin: 0 }}>
                    Browsers don't reveal full disk paths (like C:\Users\...) for security, so only the folder name is shown.
                  </p>
                </div>

                {blogsHandle && imagesHandle && (
                  <div className="be-toc-preview" style={{ fontSize: "0.85rem", lineHeight: 1.7 }}>
                    <div>✓ <code>{rootName ? `${rootName}\\src\\data\\${blogsHandle.name}` : blogsHandle.name}</code></div>
                    <div>✓ <code>{rootName ? `${rootName}\\public\\${imagesHandle.name}` : imagesHandle.name}</code></div>
                  </div>
                )}

                <details style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}>
                  <summary style={{ cursor: "pointer" }}>Advanced: pick the file and folder separately</summary>
                  <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.75rem" }}>
                    <button type="button" className="be-secondary" onClick={onPickBlogs}>blogs.json…</button>
                    <button type="button" className="be-secondary" onClick={onPickImages}>"blog photo" folder…</button>
                  </div>
                </details>
              </div>

              <hr style={{ border: "none", borderTop: "1px solid var(--border)", margin: "1rem 0" }} />

              <button type="button" className="be-primary" onClick={onConnect} disabled={!blogsHandle || !imagesHandle}>
                Next
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function EditorOverlay({ postId = null, onClose, onSaved }) {
  const [connectState, setConnectState] = useState("init"); 
  const [blogsHandle, setBlogsHandle] = useState(null);
  const [imagesHandle, setImagesHandle] = useState(null);
  const [rootName, setRootName] = useState("");
  const [draft, setDraft] = useState(null);
  const [target, setTarget] = useState({ type: "meta" });
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState(null);
  const [notice, setNotice] = useState(null); // top-right popup, auto-hides after 5s
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try { const saved = localStorage.getItem("be-sidebar-open"); if (saved !== null) return saved === "1"; } catch { /* ignore */ }
    return typeof window === "undefined" || window.innerWidth > 860;
  });
  const toggleSidebar = () => setSidebarOpen((open) => {
    const next = !open;
    try { localStorage.setItem("be-sidebar-open", next ? "1" : "0"); } catch { /* ignore */ }
    return next;
  });
  const folderRef = useRef(null);       // this post's photo folder (public/blog photo/<folder>)
  const sessionUploads = useRef([]);    // images uploaded during this editing session
  const closingRef = useRef(false);

  useEffect(() => {
    if (!supportsFileSystemAccess()) { setConnectState("unsupported"); return; }

    let cancelled = false;
    (async () => {
      try {
        const savedBlogs = await loadBlogsHandle();
        const savedImages = await loadImagesHandle();

        if (!savedBlogs || !savedImages) { setConnectState("unset"); return; }

        setRootName((await loadRootName()) || "");
        setBlogsHandle(savedBlogs);
        setImagesHandle(savedImages);

        const permBlogs = await savedBlogs.queryPermission({ mode: "readwrite" });
        const permImages = await savedImages.queryPermission({ mode: "readwrite" });

        if (permBlogs === "granted" && permImages === "granted") {
          await loadEditor(savedBlogs, savedImages);
        } else {
          setConnectState("needs-permission");
        }
      } catch (err) {
        if (cancelled) return;
        setToast({ type: "error", text: err.message });
        setConnectState("error");
      }
    })();

    return () => { cancelled = true; };
  }, []);

  async function loadEditor(bFile, iDir) {
    setConnectState("connecting");
    try {
      const posts = await readBlogsFile(bFile);
      const found = postId ? posts.find((post) => post.id === postId) : null;
      setDraft(found ? migrateMainToTab(clone(found)) : emptyPost());
      folderRef.current = found ? (folderOfPost(found) || slugify(found.id)) : null;
      sessionUploads.current = [];
      setTarget({ type: "meta" });
      setConnectState("ready");
    } catch (err) {
      setToast({ type: "error", text: err.message });
      setConnectState("error");
    }
  }

  async function handlePickRoot() {
    try {
      setToast(null);
      const { blogsHandle: bh, imagesHandle: ih, rootName: rn } = await pickProjectRoot();
      setBlogsHandle(bh); setImagesHandle(ih); setRootName(rn);
    } catch (err) {
      if (err.name === "AbortError") {
        setToast({ type: "error", text: "Folder selection was cancelled or blocked by the browser. If you chose a system folder (Desktop, Documents…), pick your project folder instead." });
      } else {
        setToast({ type: "error", text: err.message });
      }
    }
  }

  async function handlePickBlogs() {
    try { 
      const handle = await pickBlogsFile();
      setBlogsHandle(handle); 
    } 
    catch (err) { 
      if (err.name !== "AbortError") {
        alert(`File Picker Error: ${err.message}`);
        setToast({ type: "error", text: err.message }); 
      }
    }
  }

  async function handlePickImages() {
    try { 
      const handle = await pickImagesFolder();
      setImagesHandle(handle); 
    } 
    catch (err) { 
      if (err.name !== "AbortError") {
        alert(`Folder Picker Error: ${err.message}`);
        setToast({ type: "error", text: err.message }); 
      }
    }
  }

  async function handleConnect() {
    if (!blogsHandle || !imagesHandle) return;
    try {
      const p1 = await blogsHandle.requestPermission({ mode: "readwrite" });
      const p2 = await imagesHandle.requestPermission({ mode: "readwrite" });
      if (p1 !== "granted" || p2 !== "granted") {
        setToast({ type: "error", text: "Permission was not granted." });
        return;
      }
      await loadEditor(blogsHandle, imagesHandle);
    } catch (err) {
      setToast({ type: "error", text: err.message });
    }
  }

  async function onChangeFolder() {
    await clearSavedHandles();
    setBlogsHandle(null); setImagesHandle(null); setRootName(""); setConnectState("unset");
  }

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !e.target?.classList?.contains("be-tree-input")) requestClose();
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); save(); }
      if ((e.metaKey || e.ctrlKey) && e.key === "\\") { e.preventDefault(); toggleSidebar(); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const suggestedId = useMemo(() => slugify(draft?.title || "", ""), [draft?.title]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  async function uploadImage(file) {
    if (!imagesHandle) throw new Error("Not connected to photo folder.");
    if (!folderRef.current) {
      const base = slugify(draft?.id || draft?.title, "");
      if (!base) throw new Error("Add a post title first - photos are stored in a folder named after the post.");
      folderRef.current = base;
    }
    const res = await writeImageFile(imagesHandle, file, folderRef.current);
    sessionUploads.current.push(res.path);
    return res;
  }

  /**
   * Delete image files (paths inside the photo folder) unless another saved post still uses them,
   * then remove their folders once nothing references them. `wipeFolders` are removed even if
   * they still contain stray files (only used for a post's own folder when the post is deleted).
   */
  async function removeImages(paths, savedPosts, wipeFolders = []) {
    if (!imagesHandle) return;
    const inUse = new Set();
    savedPosts.forEach((p) => collectImagePaths(p).forEach((x) => inUse.add(x)));

    const folders = new Set(wipeFolders);
    for (const path of paths) {
      if (path.includes("/")) folders.add(path.split("/")[0]);
      if (!inUse.has(path)) await deleteImagePath(imagesHandle, path);
    }
    for (const folder of folders) {
      if ([...inUse].some((x) => x.startsWith(`${folder}/`))) continue;
      await removeFolder(imagesHandle, folder, { recursive: wipeFolders.includes(folder) });
    }
  }

  // Closing without saving: throw away photos that were uploaded but never made it into a saved post.
  async function requestClose() {
    if (closingRef.current) return;
    closingRef.current = true;
    try {
      if (sessionUploads.current.length && blogsHandle && imagesHandle) {
        const posts = await readBlogsFile(blogsHandle);
        await removeImages(sessionUploads.current, posts);
      }
    } catch (err) {
      console.warn("Could not clean up unsaved photos:", err);
    }
    sessionUploads.current = [];
    closingRef.current = false;
    onClose?.();
  }

  async function save() {
    if (!draft || !blogsHandle) return;
    if (!draft.title.trim()) { setNotice({ id: Date.now(), type: "error", title: "Can't save yet", text: "Add a title first." }); return; }
    if (!draft.tabs.length && !draft.sections.length) {
      setNotice({ id: Date.now(), type: "error", title: "Can't save yet", text: "Add at least one tab with a section (use the + in the sidebar)." });
      return;
    }
    setSaving(true); setToast(null);
    try {
      const posts = await readBlogsFile(blogsHandle);
      const id = draft.id || suggestedId || "untitled";
      const normalized = { ...draft, id, date: draft.date || todayIso(), tocEnabled: draft.tocEnabled !== false };
      
      const index = posts.findIndex((post) => post.id === id);
      const previous = index >= 0 ? posts[index] : null;
      if (index >= 0) posts[index] = normalized; else posts.push(normalized);

      await writeBlogsFile(blogsHandle, posts);

      // Photos that were in the previous version, or uploaded this session, but are no longer in the post.
      try {
        const stale = new Set([...(previous ? collectImagePaths(previous) : []), ...sessionUploads.current]);
        collectImagePaths(normalized).forEach((x) => stale.delete(x));
        await removeImages([...stale], posts);
        sessionUploads.current = [];
      } catch (err) { console.warn("Photo cleanup failed:", err); }

      setDraft(normalized);
      setNotice({ id: Date.now(), type: "ok", title: index >= 0 ? "Post updated" : "Post saved", text: normalized.title });
      onSaved?.(normalized);
    } catch (err) {
      setNotice({ id: Date.now(), type: "error", title: "Couldn't save", text: err.message });
    } finally { setSaving(false); }
  }

  async function deletePost() {
    if (!draft || !blogsHandle || !draft.id) return;
    if (!window.confirm(`Delete "${draft.title}" and all of its photos?`)) return;
    try {
      const posts = await readBlogsFile(blogsHandle);
      const saved = posts.find((post) => post.id === draft.id);
      const next = posts.filter((post) => post.id !== draft.id);
      await writeBlogsFile(blogsHandle, next);

      try {
        const paths = new Set([...(saved ? collectImagePaths(saved) : []), ...collectImagePaths(draft), ...sessionUploads.current]);
        const own = [slugify(draft.id), folderRef.current].filter(Boolean);
        await removeImages([...paths], next, own);
      } catch (err) { console.warn("Photo cleanup failed:", err); }

      sessionUploads.current = [];
      onSaved?.(null); onClose?.();
    } catch (err) { setToast({ type: "error", text: err.message }); }
  }

  if (connectState === "unsupported") return <UnsupportedScreen onClose={onClose} />;

  if (connectState !== "ready" || !draft) {
    return (
      <ConnectScreen
        state={connectState}
        blogsHandle={blogsHandle}
        imagesHandle={imagesHandle}
        rootName={rootName}
        onPickRoot={handlePickRoot}
        onPickBlogs={handlePickBlogs}
        onPickImages={handlePickImages}
        onConnect={handleConnect}
        onChangeFolder={onChangeFolder}
        onClose={onClose}
        errorMsg={toast?.text}
      />
    );
  }

  const articleName = (a) => draft.tabs[a]?.title || `Tab ${a + 1}`;
  const activeSection = target.type === "section" ? articleSections(draft, target.a)[target.s] : null;
  const selTab = target.type === "folder" ? draft.tabs[target.a] : null;

  const addSectionTo = (a) => {
    const res = appendSection(draft, a);
    setDraft(res.draft);
    setTarget({ type: "section", a, s: res.index });
  };

  const moveActive = (dir) => {
    const res = moveSection(draft, { a: target.a, s: target.s }, target.a, dir < 0 ? target.s - 1 : target.s + 2);
    setDraft(res.draft); setTarget({ type: "section", a: target.a, s: res.index });
  };

  const removeActive = () => {
    const list = articleSections(draft, target.a);
    const hasText = (activeSection?.content || "").replace(/<[^>]*>/g, "").trim().length > 0;
    if (hasText && !window.confirm(`Delete section "${activeSection.title}"?`)) return;
    setDraft(withSections(draft, target.a, list.filter((_, i) => i !== target.s)));
    setTarget({ type: "folder", a: target.a });
  };

  const tocGroups = draft.tabs.map((t) => ({ name: t.title, sections: t.sections })).filter((g) => g.sections.length > 0);

  return (
    <div className="be-overlay" role="dialog" aria-modal="true" aria-label="Blog editor">
      <div className="be-panel">
        <header className="be-header">
          <div className="be-header-left">
            <button
              type="button"
              className={`be-icon-btn${sidebarOpen ? " is-on" : ""}`}
              onClick={toggleSidebar}
              aria-expanded={sidebarOpen}
              aria-controls="be-sidebar"
              aria-label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
              title={`${sidebarOpen ? "Hide" : "Show"} sidebar (Ctrl+\\)`}
            >
              <Icon name="sidebar" size={18} />
            </button>
            <div>
              <h2>{postId ? "Edit post" : "New post"}</h2>
              <p className="be-subtle">Writing to <code>blogs.json</code> · images to <code>blog photo/{folderRef.current || "<post>"}/</code></p>
            </div>
          </div>
          <div className="be-header-actions">
            <button type="button" className="be-link" onClick={onChangeFolder}>Change folder</button>
            <button type="button" className="be-close" onClick={requestClose} title="Close (Esc)">✕</button>
          </div>
        </header>

        <div className={`be-body${sidebarOpen ? "" : " is-collapsed"}`}>
          <aside className="be-sidebar" id="be-sidebar" aria-hidden={!sidebarOpen}>
            <button type="button" className={`be-nav${target.type === "meta" ? " is-active" : ""}`} onClick={() => setTarget({ type: "meta" })}>
              <span className="be-nav-label"><Icon name="file" size={15} /> Post details</span>
            </button>
            <ExplorerTree draft={draft} setDraft={setDraft} target={target} setTarget={setTarget} />
          </aside>

          <div className="be-main">
            {target.type === "meta" && (
              <div className="be-stack">
                <label className="be-field">
                  <span>Title</span>
                  <input className="be-input" value={draft.title} placeholder="How WebSockets Work" onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
                </label>
                <label className="be-field">
                  <span>Description</span>
                  <textarea className="be-input" rows={3} value={draft.description} placeholder="One or two sentences shown in the blog list." onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
                </label>
                <div className="be-row">
                  <label className="be-field"><span>Date</span><input className="be-input" type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} /></label>
                  <label className="be-field">
                    <span>Post id</span>
                    <div className="be-input-row">
                      <input className="be-input" value={draft.id} placeholder={suggestedId || "auto-from-title"} onChange={(e) => setDraft({ ...draft, id: e.target.value })} />
                      <button type="button" className="be-secondary" onClick={() => setDraft({ ...draft, id: suggestedId })}>Auto</button>
                    </div>
                  </label>
                </div>
                <label className="be-check">
                  <input type="checkbox" checked={draft.tocEnabled !== false} onChange={(e) => setDraft({ ...draft, tocEnabled: e.target.checked })} />
                  <span>Show a table of contents on the published page</span>
                </label>
                <div className="be-toc-preview">
                  <p className="be-sidebar-label" style={{ marginTop: 0 }}>Table of contents preview</p>
                  {tocGroups.length === 0 ? <p className="be-hint">Add sections to build the TOC.</p> : tocGroups.map((g, gi) => (
                    <div key={gi}>
                      <p className="be-toc-group">{g.name}</p>
                      <ol>{g.sections.map((sec, si) => <li key={si}><a href={`#${sec.id}`}>{sec.title}</a></li>)}</ol>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {target.type === "folder" && (
              <div className="be-stack">
                {selTab ? (
                  <>
                    <div className="be-row">
                      <label className="be-field"><span>Tab title</span><input className="be-input" value={selTab.title} onChange={(e) => setDraft((d) => patchTab(d, target.a, { title: e.target.value }))} /></label>
                      <label className="be-field"><span>Tab id</span><input className="be-input" value={selTab.id} onChange={(e) => setDraft((d) => patchTab(d, target.a, { id: e.target.value }))} /></label>
                    </div>
                    <label className="be-field"><span>Tab description</span><input className="be-input" value={selTab.description} onChange={(e) => setDraft((d) => patchTab(d, target.a, { description: e.target.value }))} /></label>
                    <label className="be-field"><span>Article heading</span><input className="be-input" value={selTab.articleTitle} onChange={(e) => setDraft((d) => patchTab(d, target.a, { articleTitle: e.target.value }))} /></label>
                  </>
                ) : null}
                <div className="be-empty">
                  <p>{articleSections(draft, target.a).length === 0 ? "No sections yet." : `${articleSections(draft, target.a).length} section(s) — pick one in the sidebar to write it.`}</p>
                  <p className="be-hint" style={{ margin: 0 }}>Drag sections in the sidebar to reorder them, or onto another tab to move them.</p>
                  <button type="button" className="be-secondary" onClick={() => addSectionTo(target.a)}>+ Add section</button>
                </div>
              </div>
            )}

            {target.type === "section" && activeSection && (
              <SectionPane
                key={`${target.a}:${target.s}`}
                crumb={[articleName(target.a)]}
                section={activeSection}
                index={target.s}
                count={articleSections(draft, target.a).length}
                onChange={(patch) => setDraft((d) => patchSection(d, target.a, target.s, patch))}
                onMove={moveActive}
                onRemove={removeActive}
                onUploadImage={uploadImage}
              />
            )}
          </div>
        </div>

        <footer className="be-footer">
          <div className="be-status">
            {toast && <span className={toast.type === "error" ? "be-error" : "be-ok"}>{toast.text}</span>}
          </div>
          <div className="be-actions">
            {postId && <button type="button" className="be-secondary be-danger-text" onClick={deletePost}>Delete</button>}
            <button type="button" className="be-secondary" onClick={requestClose}>Cancel</button>
            <button type="button" className="be-primary" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save post"}</button>
          </div>
        </footer>
      </div>

      {notice && (
        <div key={notice.id} className={`be-toast is-${notice.type}`} role="status" aria-live="polite">
          <span className="be-toast-icon"><Icon name={notice.type === "ok" ? "check" : "alert"} size={16} /></span>
          <div className="be-toast-text">
            <strong>{notice.title}</strong>
            <span>{notice.text}</span>
          </div>
          <button type="button" className="be-toast-close" aria-label="Dismiss" onClick={() => setNotice(null)}><Icon name="close" size={14} /></button>
          <span className="be-toast-bar" />
        </div>
      )}
    </div>
  );
}

export default function BlogEditor({ postId = null }) {
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);

  useEffect(() => {
    const onOpenEditor = (event) => {
      setEditingId(event.detail?.postId ?? null);
      setOpen(true);
    };
    window.addEventListener("open-blog-editor", onOpenEditor);
    return () => window.removeEventListener("open-blog-editor", onOpenEditor);
  }, []);

  return (
    <>
      <div className="be-fab-group">
        {postId && (
          <button type="button" className="be-fab be-fab-edit" title="Edit this post" onClick={() => { setEditingId(postId); setOpen(true); }}>✎</button>
        )}
        <button type="button" className="be-fab" title="New blog post" onClick={() => { setEditingId(null); setOpen(true); }}>+</button>
      </div>
      {open && (
        <EditorOverlay postId={editingId} onClose={() => setOpen(false)} onSaved={() => {}} />
      )}
    </>
  );
}