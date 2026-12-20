import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "../CSS/photo-editor.css";
import { ensureProjectRoot, hasProjectRoot, forgetProjectRoot, writeProjectFile, deleteProjectFile, updateJsonFile } from "../lib/fileSystem";

const VIEW = 240;      // size of the round preview (px)
const OUT = 800;       // size of the exported photo (px)
const MAX_ZOOM = 3;
const MAX_FILE_MB = 15;
const PHOTO_DIR = ["public", "profile"];
const PROFILE_JSON = ["src", "data", "profile.json"];

function CameraIcon({ size = 28 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14.5 4h-5L8 6H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-3z" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  );
}

/**
 * Pick, reposition, replace or remove the profile photo.
 * Saves the cropped image to public/profile/ and records its path in src/data/profile.json.
 */
export default function ProfilePhotoEditor({ current, onClose, onChanged }) {
  const [src, setSrc] = useState(current || "");
  const [img, setImg] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [picked, setPicked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [firstTime, setFirstTime] = useState(false);
  const fileRef = useRef(null);
  const dragRef = useRef(null);
  const objectUrl = useRef(null);

  useEffect(() => {
    let alive = true;
    hasProjectRoot().then((has) => { if (alive) setFirstTime(!has); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!src) { setImg(null); return undefined; }
    let alive = true;
    const el = new Image();
    el.onload = () => { if (alive) { setImg(el); setZoom(1); setPos({ x: 0, y: 0 }); } };
    el.onerror = () => { if (alive) { setImg(null); setError("Couldn't load that image."); } };
    el.src = src;
    return () => { alive = false; };
  }, [src]);

  useEffect(() => () => { if (objectUrl.current) URL.revokeObjectURL(objectUrl.current); }, []);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  /* ---- geometry: the photo always covers the round frame ---- */
  const base = img ? Math.max(VIEW / img.naturalWidth, VIEW / img.naturalHeight) : 1;
  const scale = base * zoom;

  const clampPos = (p, s) => {
    if (!img) return p;
    const mx = Math.max(0, (img.naturalWidth * s - VIEW) / 2);
    const my = Math.max(0, (img.naturalHeight * s - VIEW) / 2);
    return { x: Math.min(mx, Math.max(-mx, p.x)), y: Math.min(my, Math.max(-my, p.y)) };
  };

  const applyZoom = (z) => {
    const next = Math.min(MAX_ZOOM, Math.max(1, z));
    setZoom(next);
    setPos((p) => clampPos(p, base * next));
  };

  const onPointerDown = (e) => {
    if (!img) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { sx: e.clientX, sy: e.clientY, ox: pos.x, oy: pos.y };
  };
  const onPointerMove = (e) => {
    const d = dragRef.current; if (!d) return;
    setPos(clampPos({ x: d.ox + e.clientX - d.sx, y: d.oy + e.clientY - d.sy }, scale));
  };
  const onPointerUp = () => { dragRef.current = null; };

  const onPick = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) { setError("Please choose an image file."); return; }
    if (file.size > MAX_FILE_MB * 1024 * 1024) { setError(`That file is too large (max ${MAX_FILE_MB} MB).`); return; }
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = URL.createObjectURL(file);
    setError(""); setPicked(true); setSrc(objectUrl.current);
  };

  const renderCrop = () => new Promise((resolve, reject) => {
    const canvas = document.createElement("canvas");
    canvas.width = OUT; canvas.height = OUT;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, OUT, OUT);
    const side = VIEW / scale;
    const sx = img.naturalWidth / 2 - (VIEW / 2 + pos.x) / scale;
    const sy = img.naturalHeight / 2 - (VIEW / 2 + pos.y) / scale;
    ctx.drawImage(img, sx, sy, side, side, 0, 0, OUT, OUT);
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Couldn't prepare the image."))), "image/jpeg", 0.9);
  });

  // Only photos this editor created live in public/profile/ - the original file is never deleted.
  const removeOldFile = async (root) => {
    if (!current || !current.startsWith("profile/")) return;
    try { await deleteProjectFile(root, ["public", ...current.split("/")]); } catch (err) { console.warn("Couldn't delete the old photo:", err); }
  };

  const fail = async (err) => {
    if (err?.name === "NotFoundError") {
      await forgetProjectRoot();
      setFirstTime(true);
      setError("Couldn't find your project folder (was it moved?). Click Save photo again to choose it.");
    } else if (err?.name !== "AbortError") {
      setError(err?.message || "Something went wrong.");
    }
    setBusy(false);
  };

  const save = async () => {
    if (!img || busy) return;
    setBusy(true); setError("");
    try {
      const root = await ensureProjectRoot();
      const blob = await renderCrop();
      const name = `hero-${Date.now()}.jpg`;
      await writeProjectFile(root, PHOTO_DIR, name, blob);
      const path = `profile/${name}`;
      await updateJsonFile(root, PROFILE_JSON, { heroImage: path });
      await removeOldFile(root);
      onChanged(path);
      onClose();
    } catch (err) { fail(err); }
  };

  const remove = async () => {
    if (busy || !window.confirm("Remove your profile photo?")) return;
    setBusy(true); setError("");
    try {
      const root = await ensureProjectRoot();
      await updateJsonFile(root, PROFILE_JSON, { heroImage: "" });
      await removeOldFile(root);
      onChanged("");
      onClose();
    } catch (err) { fail(err); }
  };

  const edited = picked || zoom !== 1 || pos.x !== 0 || pos.y !== 0;
  const canSave = Boolean(img) && edited;

  return createPortal(
    <div className="pe-overlay" role="dialog" aria-modal="true" aria-labelledby="pe-title" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="pe-card">
        <header className="pe-head">
          <div>
            <p className="pe-eyebrow">Edit image</p>
            <h2 id="pe-title">Profile photo</h2>
          </div>
          <button type="button" className="pe-x" aria-label="Close" onClick={onClose} disabled={busy}>×</button>
        </header>

        <div className="pe-stage">
          <div className="pe-frame-wrap">
            <div
              className={`pe-frame${img ? " has-image" : ""}`}
              style={{ width: VIEW, height: VIEW }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onWheel={(e) => img && applyZoom(zoom - e.deltaY * 0.002)}
            >
              {img ? (
                <img
                  src={img.src}
                  alt="Profile preview"
                  draggable={false}
                  style={{
                    width: img.naturalWidth * scale,
                    height: img.naturalHeight * scale,
                    transform: `translate(calc(-50% + ${pos.x}px), calc(-50% + ${pos.y}px))`,
                  }}
                />
              ) : (
                <button type="button" className="pe-empty" onClick={() => fileRef.current?.click()}>
                  <CameraIcon />
                  <span>Choose a photo</span>
                </button>
              )}
            </div>
            {img && (
              <button type="button" className="pe-camera" onClick={() => fileRef.current?.click()} disabled={busy} aria-label="Choose a different photo" title="Choose a different photo">
                <CameraIcon size={18} />
              </button>
            )}
          </div>
        </div>

        {img && <p className="pe-hint">Drag to reposition. Scroll to zoom.</p>}
        {firstTime && <p className="pe-note">First time only: after you click Save photo, choose your project folder (the one that contains <code>src</code> and <code>public</code>) so the photo can be saved there.</p>}
        {error && <p className="pe-error" role="alert">{error}</p>}

        <input ref={fileRef} type="file" accept="image/*" hidden onChange={onPick} />

        <footer className="pe-foot">
          {current ? <button type="button" className="pe-remove" onClick={remove} disabled={busy}>Remove photo</button> : <span />}
          <div className="pe-actions">
            <button type="button" className="pe-btn" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="button" className="pe-btn pe-primary" onClick={save} disabled={!canSave || busy}>{busy ? "Saving…" : "Save photo"}</button>
          </div>
        </footer>
      </div>
    </div>,
    document.body
  );
}