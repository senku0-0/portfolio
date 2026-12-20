// src/lib/fileSystem.js
const DB_NAME = "blog-editor";
const DB_VERSION = 2; 
const STORE = "handles";

const KEY_BLOGS = "blogs-file";
const KEY_IMAGES = "images-dir";
const KEY_ROOT_NAME = "root-name";

export const IMAGE_URL_PREFIX = "blog photo/";

const EXT_BY_MIME = {
  "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg",
  "image/webp": "webp", "image/gif": "gif", "image/svg+xml": "svg", "image/avif": "avif",
};

export function supportsFileSystemAccess() {
  return typeof window !== "undefined" && "showDirectoryPicker" in window;
}

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(key, value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    
    // Timeout fallback so it never hangs forever
    setTimeout(() => reject(new Error("Database save timed out.")), 2000);
  });
}

async function idbGet(key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function idbDelete(key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearSavedHandles() {
  await idbDelete(KEY_BLOGS);
  await idbDelete(KEY_IMAGES);
  await idbDelete(KEY_ROOT_NAME);
}

export async function pickBlogsFile() {
  const [handle] = await window.showOpenFilePicker({
    types: [{ description: "JSON File", accept: { "application/json": [".json"] } }],
    multiple: false,
  });
  try { await idbPut(KEY_BLOGS, handle); } catch (e) { console.warn(e); }
  return handle;
}

export async function pickImagesFolder() {
  if (!window.showDirectoryPicker) {
    throw new Error("Your browser does not support the Directory Picker API.");
  }

  try {
    // We explicitly ask for readwrite access right away
    const handle = await window.showDirectoryPicker({ mode: "readwrite" });
    try { await idbPut(KEY_IMAGES, handle); } catch (e) { console.warn(e); }
    return handle;
  } catch (err) {
    if (err.name === "SecurityError") {
      throw new Error("Security Error: Your browser or an extension (like Brave Shields) blocked the folder picker.");
    }
    throw err;
  }
}

/**
 * Pick the PROJECT ROOT once (the folder that contains `src` and `public`).
 * We then locate src/data/blogs.json and public/blog photo ourselves, so the
 * user never has to browse to the "blog photo" folder directly.
 */
export async function pickProjectRoot() {
  let root;
  try {
    root = await window.showDirectoryPicker({ mode: "readwrite", id: "portfolio-root" });
  } catch (err) {
    if (err.name === "SecurityError") {
      throw new Error("Your browser or an extension (e.g. Brave Shields) blocked the folder picker.");
    }
    throw err;
  }

  let blogsHandle;
  let publicDir;
  try {
    const src = await root.getDirectoryHandle("src");
    const data = await src.getDirectoryHandle("data");
    blogsHandle = await data.getFileHandle("blogs.json", { create: true });
    publicDir = await root.getDirectoryHandle("public");
  } catch (err) {
    if (err.name === "NotFoundError" || err.name === "TypeMismatchError") {
      throw new Error(
        `"${root.name}" doesn't look like the project root. Select the folder that contains both "src" and "public".`
      );
    }
    throw err;
  }
  // Created automatically if it doesn't exist yet.
  const imagesHandle = await publicDir.getDirectoryHandle("blog photo", { create: true });

  try {
    await idbPut(KEY_BLOGS, blogsHandle);
    await idbPut(KEY_IMAGES, imagesHandle);
    await idbPut(KEY_ROOT_NAME, root.name);
  } catch (e) { console.warn(e); }

  return { blogsHandle, imagesHandle, rootName: root.name };
}

export async function loadRootName() { return idbGet(KEY_ROOT_NAME); }
export async function loadBlogsHandle() { return idbGet(KEY_BLOGS); }
export async function loadImagesHandle() { return idbGet(KEY_IMAGES); }

export async function readBlogsFile(fileHandle) {
  try {
    const file = await fileHandle.getFile();
    const text = await file.text();
    if (!text.trim()) return [];
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) throw new Error("blogs.json must contain a JSON array.");
    return parsed;
  } catch (err) {
    if (err.name === "NotFoundError") return [];
    throw err;
  }
}

export async function writeBlogsFile(fileHandle, posts) {
  const writable = await fileHandle.createWritable();
  await writable.write(`${JSON.stringify(posts, null, 2)}\n`);
  await writable.close();
}

function slug(value, fallback = "image") {
  const base = String(value || "").toLowerCase().trim()
    .replace(/\.[a-z0-9]+$/, "").replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "").slice(0, 60);
  return base || fallback;
}

async function fileExists(dirHandle, name) {
  try {
    await dirHandle.getFileHandle(name);
    return true;
  } catch (err) {
    if (err.name === "NotFoundError") return false;
    throw err;
  }
}

/**
 * Save an image. With `folder`, it goes into its own sub-folder
 * (public/blog photo/<folder>/<name>), which is created on demand.
 */
export async function writeImageFile(dirHandle, file, folder = "") {
  const ext = EXT_BY_MIME[file.type];
  if (!ext) throw new Error(`Unsupported image type: ${file.type || "unknown"}`);

  const target = folder ? await dirHandle.getDirectoryHandle(folder, { create: true }) : dirHandle;

  const base = slug(file.name);
  let name = `${base}.${ext}`;
  let counter = 1;
  while (await fileExists(target, name)) {
    name = `${base}-${counter++}.${ext}`;
  }

  const fileHandle = await target.getFileHandle(name, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(file);
  await writable.close();

  const path = folder ? `${folder}/${name}` : name;
  return { name, folder, path, url: `${IMAGE_URL_PREFIX}${path}` };
}

/** "blog photo/my-post/a.png" -> "my-post/a.png" (null if it isn't one of our images). */
export function imagePathFromUrl(url) {
  let u = String(url || "").trim();
  try { u = decodeURIComponent(u); } catch { /* keep as is */ }
  u = u.replace(/^\.?\/+/, "");
  if (!u.startsWith(IMAGE_URL_PREFIX)) return null;
  const parts = u.slice(IMAGE_URL_PREFIX.length).split(/[?#]/)[0].split("/").filter(Boolean);
  if (!parts.length || parts.some((p) => p === ".." || p === ".")) return null;
  return parts.join("/");
}

/** Delete one image by its path inside the images folder. Missing files are ignored. */
export async function deleteImagePath(rootDir, path) {
  const parts = path.split("/");
  const file = parts.pop();
  try {
    let dir = rootDir;
    for (const part of parts) dir = await dir.getDirectoryHandle(part);
    await dir.removeEntry(file);
    return true;
  } catch (err) {
    if (err.name === "NotFoundError") return false;
    throw err;
  }
}

/** Remove a sub-folder. Non-recursive only succeeds when it's empty. */
export async function removeFolder(rootDir, folder, { recursive = false } = {}) {
  try {
    await rootDir.removeEntry(folder, { recursive });
    return true;
  } catch (err) {
    if (err.name === "NotFoundError" || err.name === "InvalidModificationError") return false;
    throw err;
  }
}