const STORAGE_KEY = "color-scheme";
const MOTION_KEY = "bbw_motion_pref";
const GITHUB_ORG_REPOS_URL = "https://api.github.com/orgs/BlackbirdWorks/repos?per_page=100&type=public";
const STATS_CACHE_KEY = "bbw_repo_stats_v3";
const STATS_TTL_MS = 15 * 60 * 1000;
const VERSIONS_CACHE_KEY = "bbw_repo_versions_v1";
const VERSIONS_TTL_MS = 30 * 60 * 1000;
const README_TTL_MS = 15 * 60 * 1000;

const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

function isMotionAllowed() {
  const pref = document.documentElement.dataset.motion;
  if (pref === "paused") return false;
  if (pref === "active") return true;
  return !reducedMotionQuery.matches;
}

function getMetaScheme() {
  return document.querySelector('meta[name="color-scheme"]');
}

function getStoredValue(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function setStoredValue(key, value) {
  try {
    if (value === null) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, value);
    }
  } catch {
    // Ignore storage failures when site data is blocked.
  }
}

function getSessionJSON(key, ttlMs) {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.ts === "number" && Date.now() - parsed.ts < ttlMs) {
      return parsed.data;
    }
  } catch {
    // Ignore storage errors.
  }
  return null;
}

function setSessionJSON(key, data) {
  try {
    sessionStorage.setItem(key, JSON.stringify({ ts: Date.now(), data }));
  } catch {
    // Ignore quota or privacy errors.
  }
}

function getStoredScheme() {
  const val = getStoredValue(STORAGE_KEY);
  return val === "light" || val === "dark" ? val : null;
}

function applyScheme(value) {
  const meta = getMetaScheme();
  if (!meta) return;
  meta.content = value === "light" || value === "dark" ? value : "dark light";
}

function getResolvedTheme() {
  const meta = getMetaScheme();
  if (meta && (meta.content === "light" || meta.content === "dark")) {
    return meta.content;
  }
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

function initThemeToggle() {
  const toggleBtn = document.getElementById("theme-toggle");
  const lightQuery = window.matchMedia("(prefers-color-scheme: light)");

  let memoryOverride = getStoredScheme();
  applyScheme(memoryOverride);

  if (toggleBtn) {
    toggleBtn.addEventListener("click", () => {
      const systemScheme = lightQuery.matches ? "light" : "dark";
      const currentStored = getStoredScheme() ?? memoryOverride;
      const renderedScheme = currentStored ?? systemScheme;
      const targetScheme = renderedScheme === "dark" ? "light" : "dark";

      if (targetScheme === systemScheme) {
        memoryOverride = null;
        setStoredValue(STORAGE_KEY, null);
        applyScheme(null);
      } else {
        memoryOverride = targetScheme;
        setStoredValue(STORAGE_KEY, targetScheme);
        applyScheme(targetScheme);
      }
      window.dispatchEvent(new CustomEvent("bbw-theme-change"));
    });
  }

  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY) return;
    const next = event.newValue === "light" || event.newValue === "dark" ? event.newValue : null;
    memoryOverride = next;
    applyScheme(next);
    window.dispatchEvent(new CustomEvent("bbw-theme-change"));
  });
}

function initMotionToggle() {
  const btn = document.getElementById("motion-toggle");
  const saved = getStoredValue(MOTION_KEY);

  if (saved === "paused" || saved === "active") {
    document.documentElement.dataset.motion = saved;
  } else if (reducedMotionQuery.matches) {
    document.documentElement.dataset.motion = "paused";
  } else {
    document.documentElement.dataset.motion = "active";
  }

  function syncButton() {
    if (!btn) return;
    const active = isMotionAllowed();
    const label = active ? "Pause effects" : "Play effects";
    const pauseIcon = btn.querySelector(".motion-icon--pause");
    const playIcon = btn.querySelector(".motion-icon--play");
    if (pauseIcon) pauseIcon.toggleAttribute("hidden", !active);
    if (playIcon) playIcon.toggleAttribute("hidden", active);
    btn.setAttribute("aria-label", label);
    btn.setAttribute("title", label);
  }

  syncButton();

  if (btn) {
    btn.addEventListener("click", () => {
      const next = isMotionAllowed() ? "paused" : "active";
      document.documentElement.dataset.motion = next;
      setStoredValue(MOTION_KEY, next);
      syncButton();
      window.dispatchEvent(new CustomEvent("bbw-motion-change", { detail: { active: next === "active" } }));
    });
  }

  window.addEventListener("storage", (event) => {
    if (event.key !== MOTION_KEY) return;
    if (event.newValue === "paused" || event.newValue === "active") {
      document.documentElement.dataset.motion = event.newValue;
    } else {
      document.documentElement.dataset.motion = reducedMotionQuery.matches ? "paused" : "active";
    }
    syncButton();
    window.dispatchEvent(new CustomEvent("bbw-motion-change", { detail: { active: isMotionAllowed() } }));
  });

  reducedMotionQuery.addEventListener("change", () => {
    if (!getStoredValue(MOTION_KEY)) {
      document.documentElement.dataset.motion = reducedMotionQuery.matches ? "paused" : "active";
      syncButton();
      window.dispatchEvent(new CustomEvent("bbw-motion-change", { detail: { active: isMotionAllowed() } }));
    }
  });
}

// Full-page viewport-locked 48px grid-aligned square-pixel repulsion field
function initPixelField() {
  const canvas = document.getElementById("aero-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const GRID = 48;
  const FIELD_RADIUS = 180;
  const MAX_PUSH = 20;

  let width = 0;
  let height = 0;
  let dpr = 1;
  let rafId = null;

  const pointer = { x: -9999, y: -9999, vx: 0, vy: 0, active: false };
  const shockwaves = [];
  // Sparse map of rail-locked document-space nodes: "col,row" -> { axis, offset, vel, energy }
  const activeNodes = new Map();

  function readPalette() {
    const light = getResolvedTheme() === "light";
    return light
      ? {
          rest: "rgba(17, 22, 29, 0.24)",
          mid: "rgba(17, 22, 29, 0.68)",
          hot: "rgba(17, 22, 29, 0.94)",
          anchor: "rgba(180, 83, 9, 0.38)",
          wave: "rgba(17, 22, 29, 0.42)",
        }
      : {
          rest: "rgba(147, 161, 176, 0.20)",
          mid: "rgba(78, 168, 158, 0.56)",
          hot: "rgba(214, 152, 62, 0.70)",
          anchor: "rgba(147, 161, 176, 0.18)",
          wave: "rgba(214, 152, 62, 0.28)",
        };
  }

  let palette = readPalette();

  function resize() {
    width = Math.max(1, window.innerWidth);
    height = Math.max(1, window.innerHeight);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawFrame(false);
    if (pointer.active) wake();
  }

  function getOrCreateNode(key) {
    let n = activeNodes.get(key);
    if (!n) {
      n = { axis: null, offset: 0, vel: 0, energy: 0 };
      activeNodes.set(key, n);
    }
    return n;
  }

  function drawFrame(advance) {
    ctx.clearRect(0, 0, width, height);
    const scrollY = window.scrollY;
    const scrollX = window.scrollX;

    if (advance) {
      pointer.vx *= 0.84;
      pointer.vy *= 0.84;
    }

    let moving = shockwaves.length > 0;

    // Expanding shockwave rings (document space so they scroll naturally with the page)
    for (let i = shockwaves.length - 1; i >= 0; i -= 1) {
      const w = shockwaves[i];
      if (advance) {
        w.r += w.speed;
        w.alpha *= 0.96;
      }
      ctx.beginPath();
      ctx.arc(w.x - scrollX, w.y - scrollY, w.r, 0, Math.PI * 2);
      ctx.strokeStyle = palette.wave;
      ctx.globalAlpha = w.alpha;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      if (w.alpha < 0.02 || w.r > w.maxR) {
        shockwaves.splice(i, 1);
      }
    }
    ctx.globalAlpha = 1;

    const minCol = Math.floor(scrollX / GRID) - 1;
    const maxCol = Math.ceil((scrollX + width) / GRID) + 1;
    const minRow = Math.floor(scrollY / GRID) - 1;
    const maxRow = Math.ceil((scrollY + height) / GRID) + 1;

    const pointerDocX = pointer.x + scrollX;
    const pointerDocY = pointer.y + scrollY;

    // Step physics for pointer-influenced and shockwave-influenced nodes
    if (advance && isMotionAllowed()) {
      if (pointer.active) {
        const pMinC = Math.floor((pointerDocX - FIELD_RADIUS) / GRID);
        const pMaxC = Math.ceil((pointerDocX + FIELD_RADIUS) / GRID);
        const pMinR = Math.floor((pointerDocY - FIELD_RADIUS) / GRID);
        const pMaxR = Math.ceil((pointerDocY + FIELD_RADIUS) / GRID);
        for (let r = pMinR; r <= pMaxR; r += 1) {
          for (let c = pMinC; c <= pMaxC; c += 1) {
            const dx = c * GRID - pointerDocX;
            const dy = r * GRID - pointerDocY;
            const dist = Math.hypot(dx, dy);
            if (dist < FIELD_RADIUS && dist > 0.5) {
              getOrCreateNode(`${c},${r}`);
            }
          }
        }
      }

      for (const w of shockwaves) {
        const wMinC = Math.floor((w.x - w.r - 36) / GRID);
        const wMaxC = Math.ceil((w.x + w.r + 36) / GRID);
        const wMinR = Math.floor((w.y - w.r - 36) / GRID);
        const wMaxR = Math.ceil((w.y + w.r + 36) / GRID);
        for (let r = wMinR; r <= wMaxR; r += 1) {
          for (let c = wMinC; c <= wMaxC; c += 1) {
            const dist = Math.hypot(c * GRID - w.x, r * GRID - w.y);
            if (Math.abs(dist - w.r) < 34) {
              getOrCreateNode(`${c},${r}`);
            }
          }
        }
      }

      const stiffness = 0.16;
      const damping = 0.76;

      for (const [key, n] of activeNodes) {
        const [cStr, rStr] = key.split(",");
        const ox = Number(cStr) * GRID;
        const oy = Number(rStr) * GRID;
        let wantAxis = null;
        let wantOffset = 0;
        let targetEnergy = 0;

        if (pointer.active) {
          const dx = ox - pointerDocX;
          const dy = oy - pointerDocY;
          const dist = Math.hypot(dx, dy);
          if (dist < FIELD_RADIUS && dist > 0.5) {
            const t = 1 - dist / FIELD_RADIUS;
            const f = t * t;
            wantAxis = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
            const comp = wantAxis === "x" ? dx : dy;
            wantOffset = Math.sign(comp) * f * MAX_PUSH;
            targetEnergy = Math.min(1, f * 1.35);
            if (n.axis === null || n.axis === wantAxis) {
              n.vel += (wantAxis === "x" ? pointer.vx : pointer.vy) * f * 0.02;
            }
          }
        }

        for (const w of shockwaves) {
          const dx = ox - w.x;
          const dy = oy - w.y;
          const dist = Math.hypot(dx, dy);
          const delta = Math.abs(dist - w.r);
          if (delta < 34 && dist > 0.5) {
            const impulse = (1 - delta / 34) * w.alpha;
            const waveAxis = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
            if (wantAxis === null) wantAxis = waveAxis;
            if (n.axis === null) n.axis = waveAxis;
            if (n.axis === waveAxis) {
              const comp = waveAxis === "x" ? dx : dy;
              n.vel += Math.sign(comp) * impulse * 4.5;
            }
            targetEnergy = Math.max(targetEnergy, impulse);
          }
        }

        if (n.axis === null && wantAxis !== null) {
          n.axis = wantAxis;
        }

        if (wantAxis !== null && n.axis !== wantAxis) {
          // Return smoothly to intersection before switching rails
          n.vel = (n.vel + (0 - n.offset) * 0.28) * 0.72;
          n.offset += n.vel;
          if (Math.abs(n.offset) < 0.75) {
            n.offset = 0;
            n.vel = 0;
            n.axis = wantAxis;
          }
        } else {
          n.vel = (n.vel + (wantOffset - n.offset) * stiffness) * damping;
          n.offset += n.vel;
        }

        if (n.offset > MAX_PUSH) {
          n.offset = MAX_PUSH;
          n.vel *= -0.2;
        } else if (n.offset < -MAX_PUSH) {
          n.offset = -MAX_PUSH;
          n.vel *= -0.2;
        }

        n.energy += (targetEnergy - n.energy) * 0.18;

        if (
          Math.abs(n.offset) < 0.08 &&
          Math.abs(n.vel) < 0.04 &&
          n.energy < 0.02 &&
          targetEnergy === 0
        ) {
          activeNodes.delete(key);
        } else {
          moving = true;
        }
      }
    }

    // Draw all visible grid-intersection square pixels
    ctx.fillStyle = palette.rest;
    for (let r = minRow; r <= maxRow; r += 1) {
      const restY = r * GRID - scrollY + 0.5;
      for (let c = minCol; c <= maxCol; c += 1) {
        const restX = c * GRID - scrollX + 0.5;
        const n = activeNodes.get(`${c},${r}`);
        if (!n) {
          ctx.fillRect(Math.round(restX - 1.5), Math.round(restY - 1.5), 3, 3);
        }
      }
    }

    // Draw energized/rail-displaced nodes on top with anchor dots
    for (const [key, n] of activeNodes) {
      const [cStr, rStr] = key.split(",");
      const restX = Number(cStr) * GRID - scrollX + 0.5;
      const restY = Number(rStr) * GRID - scrollY + 0.5;
      if (restX < -GRID || restX > width + GRID || restY < -GRID || restY > height + GRID) continue;

      if (Math.abs(n.offset) > 2.5) {
        ctx.fillStyle = palette.anchor;
        ctx.fillRect(Math.round(restX - 1), Math.round(restY - 1), 2, 2);
      }

      const drawX = restX + (n.axis === "x" ? n.offset : 0);
      const drawY = restY + (n.axis === "y" ? n.offset : 0);
      const size = Math.round(3 + n.energy * 3);
      const half = size * 0.5;
      ctx.fillStyle = n.energy > 0.55 ? palette.hot : n.energy > 0.18 ? palette.mid : palette.rest;
      ctx.fillRect(Math.round(drawX - half), Math.round(drawY - half), size, size);
    }

    return moving;
  }

  function loop() {
    if (!isMotionAllowed() || document.hidden) {
      rafId = null;
      return;
    }
    const moving = drawFrame(true);
    if (moving) {
      rafId = window.requestAnimationFrame(loop);
    } else {
      rafId = null;
    }
  }

  function wake() {
    if (!isMotionAllowed() || document.hidden || rafId !== null) return;
    rafId = window.requestAnimationFrame(loop);
  }

  function stop() {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  window.addEventListener("pointermove", (event) => {
    pointer.vx = event.clientX - (pointer.active ? pointer.x : event.clientX);
    pointer.vy = event.clientY - (pointer.active ? pointer.y : event.clientY);
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.active = true;
    wake();
  }, { passive: true });

  document.addEventListener("pointerleave", () => {
    pointer.active = false;
    wake();
  }, { passive: true });

  window.addEventListener("pointerdown", (event) => {
    if (!isMotionAllowed()) return;
    if (event.target.closest("a, button, input, pre, code")) return;
    shockwaves.push({
      x: event.clientX + window.scrollX,
      y: event.clientY + window.scrollY,
      r: 8,
      speed: 8,
      maxR: Math.max(width, height) * 0.55,
      alpha: 0.85,
    });
    wake();
  }, { passive: true });

  window.addEventListener("scroll", () => {
    if (rafId === null) {
      drawFrame(false);
      if (pointer.active) wake();
    }
  }, { passive: true });

  window.addEventListener("resize", resize, { passive: true });
  window.addEventListener("bbw-theme-change", () => {
    palette = readPalette();
    drawFrame(false);
  });
  window.addEventListener("bbw-motion-change", () => {
    if (isMotionAllowed()) {
      wake();
    } else {
      stop();
      shockwaves.length = 0;
      activeNodes.clear();
      drawFrame(false);
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
    else wake();
  });

  resize();
}

function initCardSpotlights() {
  const targets = Array.from(document.querySelectorAll(".hero-emblem, .featured-card, .repo-card"));
  for (const el of targets) {
    el.addEventListener("pointermove", (event) => {
      const rect = el.getBoundingClientRect();
      el.style.setProperty("--mx", `${(event.clientX - rect.left).toFixed(0)}px`);
      el.style.setProperty("--my", `${(event.clientY - rect.top).toFixed(0)}px`);
    }, { passive: true });
  }
}

function initRepoFilters() {
  const filterButtons = Array.from(document.querySelectorAll(".filter-btn"));
  const searchInput = document.getElementById("repo-search");
  const cards = Array.from(document.querySelectorAll(".repo-card"));
  const statusEl = document.getElementById("repo-status");
  const emptyEl = document.getElementById("repo-empty");
  const resetBtn = document.getElementById("reset-filters");

  if (!cards.length) return;

  let activeFilter = "all";
  let searchTerm = "";

  function matchesFilter(card, filter) {
    switch (filter) {
      case "original":
        return card.dataset.origin === "original";
      case "go":
        return card.dataset.lang === "go";
      case "rust":
        return card.dataset.lang === "rust";
      case "pages":
        return card.dataset.hasPages === "true";
      case "fork":
        return card.dataset.origin === "fork";
      default:
        return true;
    }
  }

  function applyFilters() {
    const query = searchTerm.trim().toLowerCase();
    let visibleCount = 0;

    for (const card of cards) {
      const haystack = (card.dataset.search || "") + " " + (card.textContent || "").toLowerCase();
      const visible = matchesFilter(card, activeFilter) && (!query || haystack.includes(query));
      card.hidden = !visible;
      if (visible) visibleCount += 1;
    }

    if (statusEl) {
      statusEl.textContent = `Showing ${visibleCount} of ${cards.length} repositories`;
    }

    if (emptyEl) {
      emptyEl.hidden = visibleCount > 0;
    }
  }

  for (const btn of filterButtons) {
    btn.addEventListener("click", () => {
      activeFilter = btn.dataset.filter || "all";
      for (const other of filterButtons) {
        other.setAttribute("aria-pressed", String(other === btn));
      }
      applyFilters();
    });
  }

  if (searchInput) {
    searchInput.addEventListener("input", () => {
      searchTerm = searchInput.value;
      applyFilters();
    });

    window.addEventListener("keydown", (event) => {
      if (event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const tag = (document.activeElement && document.activeElement.tagName) || "";
        if (tag !== "INPUT" && tag !== "TEXTAREA") {
          event.preventDefault();
          searchInput.focus();
          searchInput.select();
        }
      } else if (event.key === "Escape" && document.activeElement === searchInput) {
        if (searchInput.value) {
          searchInput.value = "";
          searchTerm = "";
          applyFilters();
        } else {
          searchInput.blur();
        }
      }
    });
  }

  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      activeFilter = "all";
      searchTerm = "";
      if (searchInput) searchInput.value = "";
      for (const btn of filterButtons) {
        btn.setAttribute("aria-pressed", String(btn.dataset.filter === "all"));
      }
      applyFilters();
      if (searchInput) searchInput.focus();
    });
  }
}

function bindCopyButtons(root = document) {
  const buttons = Array.from(root.querySelectorAll(".copy-btn"));
  const announcer = document.getElementById("copy-status");

  for (const btn of buttons) {
    if (btn.dataset.copyBound === "1") continue;
    btn.dataset.copyBound = "1";
    btn.addEventListener("click", async () => {
      const text = btn.dataset.copy;
      if (!text || !navigator.clipboard) return;

      const labelTextNode = btn.firstChild;
      const originalLabel = labelTextNode ? labelTextNode.textContent : "Copy ";

      try {
        await navigator.clipboard.writeText(text);
        if (labelTextNode) labelTextNode.textContent = "Copied ";
        if (announcer) announcer.textContent = "Copied command to clipboard.";
        window.setTimeout(() => {
          if (labelTextNode) labelTextNode.textContent = originalLabel;
        }, 1800);
      } catch {
        if (announcer) announcer.textContent = "Unable to copy command to clipboard.";
      }
    });
  }
}

function updateStarCounts(repos) {
  if (!Array.isArray(repos)) return;
  const starMap = new Map();
  for (const repo of repos) {
    if (repo && typeof repo.name === "string" && typeof repo.stargazers_count === "number") {
      starMap.set(repo.name, repo.stargazers_count);
    }
  }

  const targets = document.querySelectorAll("[data-repo-stars]");
  for (const el of targets) {
    const name = el.getAttribute("data-repo-stars");
    if (name && starMap.has(name)) {
      el.textContent = String(starMap.get(name));
    }
  }
}

async function hydrateLiveRepoStats() {
  if (!document.querySelector("[data-repo-stars]")) return;

  const cached = getSessionJSON(STATS_CACHE_KEY, STATS_TTL_MS);
  if (cached) {
    updateStarCounts(cached);
    return;
  }

  try {
    const response = await fetch(GITHUB_ORG_REPOS_URL, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!response.ok) return;
    const repos = await response.json();
    updateStarCounts(repos);

    const compact = Array.isArray(repos)
      ? repos.map((r) => ({ name: r.name, stargazers_count: r.stargazers_count }))
      : [];
    setSessionJSON(STATS_CACHE_KEY, compact);
  } catch {
    // Keep pre-rendered baseline stars when offline or rate-limited.
  }
}

function updateVersions(versionMap) {
  if (!versionMap || typeof versionMap !== "object") return;
  const targets = document.querySelectorAll("[data-repo-version]");
  for (const el of targets) {
    const repo = el.getAttribute("data-repo-version");
    const tag = repo ? versionMap[repo] : null;
    if (tag) el.textContent = tag;
  }
}

async function fetchLatestTag(repo) {
  const headers = { Accept: "application/vnd.github+json" };
  try {
    const res = await fetch(`https://api.github.com/repos/BlackbirdWorks/${repo}/releases/latest`, { headers });
    if (res.ok) {
      const data = await res.json();
      if (data && typeof data.tag_name === "string" && data.tag_name) return data.tag_name;
    }
    if (res.status === 404) {
      const tagRes = await fetch(`https://api.github.com/repos/BlackbirdWorks/${repo}/tags?per_page=1`, { headers });
      if (tagRes.ok) {
        const tags = await tagRes.json();
        if (Array.isArray(tags) && tags[0] && typeof tags[0].name === "string") return tags[0].name;
      }
    }
  } catch {
    // Keep baseline version.
  }
  return null;
}

async function hydrateLiveVersions() {
  const els = Array.from(document.querySelectorAll("[data-repo-version]"));
  if (!els.length) return;

  const needed = Array.from(new Set(els.map((el) => el.getAttribute("data-repo-version")).filter(Boolean)));
  const cached = getSessionJSON(VERSIONS_CACHE_KEY, VERSIONS_TTL_MS) || {};
  updateVersions(cached);

  const missing = needed.filter((repo) => !cached[repo]);
  if (!missing.length) return;

  const results = await Promise.all(
    missing.map(async (repo) => [repo, await fetchLatestTag(repo)])
  );

  const next = { ...cached };
  let changed = false;
  for (const [repo, tag] of results) {
    if (tag) {
      next[repo] = tag;
      changed = true;
    }
  }

  if (changed) {
    updateVersions(next);
    setSessionJSON(VERSIONS_CACHE_KEY, next);
  }
}

async function hydrateLiveReadme() {
  const container = document.getElementById("readme-content");
  if (!container) return;
  const repo = container.getAttribute("data-readme-repo");
  if (!repo) return;

  const statusEl = document.getElementById("doc-source-status");
  const cacheKey = `bbw_readme_v1_${repo}`;
  let markdown = getSessionJSON(cacheKey, README_TTL_MS);

  if (!markdown) {
    try {
      const res = await fetch(`https://raw.githubusercontent.com/BlackbirdWorks/${repo}/HEAD/README.md`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      markdown = await res.text();
      setSessionJSON(cacheKey, markdown);
    } catch {
      if (statusEl) statusEl.textContent = "Showing offline summary";
      return;
    }
  }

  try {
    const { renderMarkdown } = await import("./markdown.js?v=11");
    const { fragment, headings } = renderMarkdown(markdown, { repo, defaultBranch: "HEAD" });

    const tocWrap = document.getElementById("doc-toc");
    if (tocWrap) {
      if (headings.length >= 2) {
        const nav = document.createElement("nav");
        nav.className = "doc-toc-nav";
        nav.setAttribute("aria-label", "On this page");
        const title = document.createElement("span");
        title.className = "doc-toc-title";
        title.textContent = "On this page";
        const ul = document.createElement("ul");
        ul.setAttribute("role", "list");
        for (const h of headings) {
          const li = document.createElement("li");
          const a = document.createElement("a");
          a.href = `#${h.id}`;
          a.textContent = h.text;
          li.appendChild(a);
          ul.appendChild(li);
        }
        nav.append(title, ul);
        tocWrap.replaceChildren(nav);
        tocWrap.hidden = false;
      } else {
        tocWrap.hidden = true;
      }
    }

    container.replaceChildren(fragment);
    bindCopyButtons(container);
    if (statusEl) statusEl.textContent = "Synced live from README.md";
  } catch {
    if (statusEl) statusEl.textContent = "Showing offline summary";
  }
}

initThemeToggle();
initMotionToggle();
initPixelField();
initCardSpotlights();
initRepoFilters();
bindCopyButtons();
hydrateLiveRepoStats();
hydrateLiveVersions();
hydrateLiveReadme();
