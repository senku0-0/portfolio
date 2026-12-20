import { useRef, useState } from "react";
import blogs from "../data/blogs.json";
import { SearchIcon } from "./Icons";
import "../CSS/blog-like.css";

const LIKES_KEY = "blog-likes";
const PAGE_KEY = "blog-page";
const PAGE_SIZE = 15; // posts per page

function loadLiked() {
  try {
    const raw = JSON.parse(localStorage.getItem(LIKES_KEY) || "[]");
    return new Set(Array.isArray(raw) ? raw : []);
  } catch {
    return new Set();
  }
}

function saveLiked(set) {
  try {
    localStorage.setItem(LIKES_KEY, JSON.stringify([...set]));
  } catch {
    /* storage unavailable (private mode etc.) - the like just won't persist */
  }
}

function loadPage() {
  try {
    const n = parseInt(sessionStorage.getItem(PAGE_KEY) || "1", 10);
    return Number.isFinite(n) && n > 0 ? n : 1;
  } catch {
    return 1;
  }
}

function savePage(n) {
  try { sessionStorage.setItem(PAGE_KEY, String(n)); } catch { /* ignore */ }
}

// e.g. 1 … 4 5 6 … 12
function getPageItems(current, total) {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  if (current <= 3) return [1, 2, 3, 4, "…", total];
  if (current >= total - 2) return [1, "…", total - 3, total - 2, total - 1, total];
  return [1, "…", current - 1, current, current + 1, "…", total];
}

function HeartIcon({ filled }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
    </svg>
  );
}

export default function BlogList() {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [liked, setLiked] = useState(loadLiked);
  const [page, setPage] = useState(loadPage);
  const topRef = useRef(null);
  const [burst, setBurst] = useState(null); // id of the post that was just liked (plays the animation once)

  function toggleLike(e, id) {
    // The card is a link - don't navigate when the heart is clicked.
    e.preventDefault();
    e.stopPropagation();
    setBurst(liked.has(id) ? null : id);
    setLiked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      saveLiked(next);
      return next;
    });
  }

  const sorted = [...blogs].sort((a, b) => new Date(b.date) - new Date(a.date));
  const filtered = sorted.filter((post) => {
    const value = query.trim().toLowerCase();
    if (!value) return true;
    return (
      post.title.toLowerCase().includes(value) ||
      post.description.toLowerCase().includes(value) ||
      post.date.toLowerCase().includes(value)
    );
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = Math.min(page, totalPages);
  const startIndex = (current - 1) * PAGE_SIZE;
  const visible = filtered.slice(startIndex, startIndex + PAGE_SIZE);

  function goTo(n) {
    const next = Math.min(Math.max(1, n), totalPages);
    setPage(next); savePage(next);
    topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <div className="blog-page" ref={topRef}>
      <div className="blog-header-row">
        <h1>Blog</h1>
        <div className="blog-search-wrap">
          {searchOpen && (
            <input
              type="text"
              className="blog-search-input"
              value={query}
              onChange={(e) => { setQuery(e.target.value); setPage(1); savePage(1); }}
              placeholder="Search posts"
              aria-label="Search blog posts"
              autoFocus
            />
          )}
          <button
            type="button"
            className="blog-search-btn"
            aria-label="Search blog posts"
            title="Search blog posts"
            onClick={() => setSearchOpen((open) => !open)}
          >
            <SearchIcon />
          </button>
        </div>
      </div>

      {filtered.length === 0 && <p>No matching posts found.</p>}

      <div className="blog-list">
        {visible.map((post) => {
          const isLiked = liked.has(post.id);
          const count = (Number(post.likes) || 0) + (isLiked ? 1 : 0);
          return (
            <a key={post.id} href={"#blog/" + post.id} className="blog-card">
              <h2>{post.title}</h2>
              <p>{post.description}</p>
              <div className="blog-card-footer">
                <span className="blog-date">{post.date}</span>
                <button
                  type="button"
                  className={`blog-like-btn${isLiked ? " is-liked" : ""}${burst === post.id ? " is-burst" : ""}`}
                  aria-pressed={isLiked}
                  aria-label={isLiked ? "Unlike this post" : "Like this post"}
                  title={isLiked ? "Unlike" : "Like"}
                  onClick={(e) => toggleLike(e, post.id)}
                >
                  <HeartIcon filled={isLiked} />
                  {count > 0 && <span className="blog-like-count">{count}</span>}
                </button>
              </div>
            </a>
          );
        })}
      </div>

      {filtered.length > 0 && (
        <div className="blog-pagination-wrap">
          {totalPages > 1 && (
            <nav className="blog-pagination" aria-label="Blog pages">
              <button type="button" className="blog-page-btn blog-page-nav" disabled={current === 1} onClick={() => goTo(current - 1)} aria-label="Previous page">
                ‹ <span>Prev</span>
              </button>
              <div className="blog-page-numbers">
                {getPageItems(current, totalPages).map((item, i) =>
                  item === "…" ? (
                    <span key={`gap-${i}`} className="blog-page-gap" aria-hidden="true">…</span>
                  ) : (
                    <button
                      key={item}
                      type="button"
                      className={`blog-page-btn${item === current ? " is-current" : ""}`}
                      aria-current={item === current ? "page" : undefined}
                      aria-label={`Page ${item}`}
                      onClick={() => goTo(item)}
                    >
                      {item}
                    </button>
                  )
                )}
              </div>
              <button type="button" className="blog-page-btn blog-page-nav" disabled={current === totalPages} onClick={() => goTo(current + 1)} aria-label="Next page">
                <span>Next</span> ›
              </button>
            </nav>
          )}
          <p className="blog-page-summary">
            Showing {startIndex + 1}–{startIndex + visible.length} of {filtered.length} {filtered.length === 1 ? "post" : "posts"}
          </p>
        </div>
      )}
    </div>
  );
}