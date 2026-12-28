const STORAGE_KEY = "color-scheme";
const MOTION_KEY = "bbw_motion_pref";
const GITHUB_ORG_REPOS_URL = "https://api.github.com/orgs/BlackbirdWorks/repos?per_page=100&type=public";
const STATS_CACHE_KEY = "bbw_repo_stats_v2";
const STATS_TTL_MS = 15 * 60 * 1000;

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
    const labelEl = btn.querySelector(".motion-label");
    const active = isMotionAllowed();
    if (labelEl) {
      labelEl.textContent = active ? "Pause effects" : "Play effects";
    }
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

  reducedMotionQuery.addEventListener("change", () => {
    if (!getStoredValue(MOTION_KEY)) {
      document.documentElement.dataset.motion = reducedMotionQuery.matches ? "paused" : "active";
      syncButton();
      window.dispatchEvent(new CustomEvent("bbw-motion-change", { detail: { active: isMotionAllowed() } }));
    }
  });
}

function initPixelField() {
  const canvas = document.getElementById("aero-canvas");
  const hero = canvas ? canvas.closest(".hero") : null;
  if (!canvas || !hero) return;

  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const GRID = 48;
  const FIELD_RADIUS = 180;
  const MAX_PUSH = 28;

  let width = 0;
  let height = 0;
  let dpr = 1;
  let rafId = null;

  const pointer = { x: -9999, y: -9999, vx: 0, vy: 0, active: false };
  const shockwaves = [];
  let nodes = [];

  function readPalette() {
    const light = getResolvedTheme() === "light";
    return light
      ? {
          // Dark-ink variant on warm blueprint paper
          rest: "rgba(17, 22, 29, 0.26)",
          mid: "rgba(17, 22, 29, 0.72)",
          hot: "rgba(17, 22, 29, 0.95)",
          anchor: "rgba(180, 83, 9, 0.35)",
          wave: "rgba(17, 22, 29, 0.48)",
        }
      : {
          rest: "rgba(147, 161, 176, 0.28)",
          mid: "rgba(45, 212, 191, 0.85)",
          hot: "rgba(245, 158, 11, 0.98)",
          anchor: "rgba(147, 161, 176, 0.22)",
          wave: "rgba(245, 158, 11, 0.45)",
        };
  }

  let palette = readPalette();

  function buildField() {
    nodes = [];
    const heroRect = hero.getBoundingClientRect();
    const originX = heroRect.left + window.scrollX;
    const originY = heroRect.top + window.scrollY;
    const offsetX = (GRID - (Math.round(originX) % GRID) + GRID) % GRID;
    const offsetY = (GRID - (Math.round(originY) % GRID) + GRID) % GRID;

    const cols = Math.ceil(width / GRID) + 1;
    const rows = Math.ceil(height / GRID) + 1;

    for (let r = -1; r <= rows; r += 1) {
      for (let c = -1; c <= cols; c += 1) {
        const ox = offsetX + c * GRID + 0.5;
        const oy = offsetY + r * GRID + 0.5;
        if (ox < -GRID || ox > width + GRID || oy < -GRID || oy > height + GRID) continue;
        nodes.push({
          ox,
          oy,
          x: ox,
          y: oy,
          vx: 0,
          vy: 0,
          energy: 0,
        });
      }
    }
  }

  function resize() {
    const rect = hero.getBoundingClientRect();
    width = Math.max(1, Math.floor(rect.width));
    height = Math.max(1, Math.floor(rect.height));
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    buildField();
    drawFrame(false);
  }

  function drawFrame(advance) {
    ctx.clearRect(0, 0, width, height);

    if (advance) {
      pointer.vx *= 0.85;
      pointer.vy *= 0.85;
    }

    let moving = pointer.active || shockwaves.length > 0;

    // Expanding shockwave rings
    for (let i = shockwaves.length - 1; i >= 0; i -= 1) {
      const w = shockwaves[i];
      if (advance) {
        w.r += w.speed;
        w.alpha *= 0.962;
      }
      ctx.beginPath();
      ctx.arc(w.x, w.y, w.r, 0, Math.PI * 2);
      ctx.strokeStyle = palette.wave;
      ctx.globalAlpha = w.alpha;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      if (w.alpha < 0.02 || w.r > w.maxR) {
        shockwaves.splice(i, 1);
      }
    }
    ctx.globalAlpha = 1;

    // Grid-joint square pixels with 2D spring-damper repulsion
    const stiffness = 0.16;
    const damping = 0.76;

    for (const n of nodes) {
      let targetX = n.ox;
      let targetY = n.oy;
      let targetEnergy = 0;

      if (pointer.active && advance) {
        const dx = n.ox - pointer.x;
        const dy = n.oy - pointer.y;
        const dist = Math.hypot(dx, dy);
        if (dist < FIELD_RADIUS && dist > 0.5) {
          const t = 1 - dist / FIELD_RADIUS;
          const f = t * t;
          const push = f * MAX_PUSH;
          const nx = dx / dist;
          const ny = dy / dist;
          targetX += nx * push;
          targetY += ny * push;
          n.vx += pointer.vx * f * 0.03;
          n.vy += pointer.vy * f * 0.03;
          targetEnergy = Math.min(1, f * 1.4);
        }
      }

      if (advance) {
        for (const w of shockwaves) {
          const dx = n.ox - w.x;
          const dy = n.oy - w.y;
          const dist = Math.hypot(dx, dy);
          const delta = Math.abs(dist - w.r);
          if (delta < 34 && dist > 0.5) {
            const impulse = (1 - delta / 34) * w.alpha;
            n.vx += (dx / dist) * impulse * 5.2;
            n.vy += (dy / dist) * impulse * 5.2;
            targetEnergy = Math.max(targetEnergy, impulse);
          }
        }

        n.vx = (n.vx + (targetX - n.x) * stiffness) * damping;
        n.vy = (n.vy + (targetY - n.y) * stiffness) * damping;
        n.x += n.vx;
        n.y += n.vy;
        n.energy += (targetEnergy - n.energy) * 0.18;

        if (
          Math.abs(n.x - n.ox) > 0.08 ||
          Math.abs(n.y - n.oy) > 0.08 ||
          Math.abs(n.vx) > 0.04 ||
          Math.abs(n.vy) > 0.04 ||
          n.energy > 0.02
        ) {
          moving = true;
        } else {
          n.x = n.ox;
          n.y = n.oy;
          n.vx = 0;
          n.vy = 0;
          n.energy = 0;
        }
      }

      const disp = Math.hypot(n.x - n.ox, n.y - n.oy);
      if (disp > 2.5) {
        ctx.fillStyle = palette.anchor;
        ctx.fillRect(Math.round(n.ox - 1), Math.round(n.oy - 1), 2, 2);
      }

      const size = Math.round(3 + n.energy * 3);
      const half = size * 0.5;
      if (n.energy > 0.55) {
        ctx.fillStyle = palette.hot;
      } else if (n.energy > 0.18) {
        ctx.fillStyle = palette.mid;
      } else {
        ctx.fillStyle = palette.rest;
      }
      ctx.fillRect(Math.round(n.x - half), Math.round(n.y - half), size, size);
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

  hero.addEventListener("pointermove", (event) => {
    const rect = hero.getBoundingClientRect();
    const nx = event.clientX - rect.left;
    const ny = event.clientY - rect.top;
    pointer.vx = nx - (pointer.active ? pointer.x : nx);
    pointer.vy = ny - (pointer.active ? pointer.y : ny);
    pointer.x = nx;
    pointer.y = ny;
    pointer.active = true;

    wake();
  }, { passive: true });

  hero.addEventListener("pointerleave", () => {
    pointer.active = false;
    wake();
  }, { passive: true });

  hero.addEventListener("pointerdown", (event) => {
    if (!isMotionAllowed()) return;
    if (event.target.closest("a, button, input")) return;
    const rect = hero.getBoundingClientRect();
    shockwaves.push({
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      r: 8,
      speed: 8,
      maxR: Math.max(width, height) * 0.65,
      alpha: 0.9,
    });
    wake();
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
      for (const n of nodes) {
        n.x = n.ox;
        n.y = n.oy;
        n.vx = 0;
        n.vy = 0;
        n.energy = 0;
      }
      drawFrame(false);
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      stop();
    } else {
      wake();
    }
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

function initCopyButtons() {
  const buttons = Array.from(document.querySelectorAll(".copy-btn"));
  const announcer = document.getElementById("copy-status");

  for (const btn of buttons) {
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
  try {
    const cachedRaw = sessionStorage.getItem(STATS_CACHE_KEY);
    if (cachedRaw) {
      const cached = JSON.parse(cachedRaw);
      if (cached && typeof cached.ts === "number" && Date.now() - cached.ts < STATS_TTL_MS) {
        updateStarCounts(cached.repos);
        return;
      }
    }
  } catch {
    // Proceed without cache if sessionStorage is unavailable.
  }

  try {
    const response = await fetch(GITHUB_ORG_REPOS_URL, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!response.ok) return;
    const repos = await response.json();
    updateStarCounts(repos);

    try {
      const compact = Array.isArray(repos)
        ? repos.map((r) => ({ name: r.name, stargazers_count: r.stargazers_count }))
        : [];
      sessionStorage.setItem(STATS_CACHE_KEY, JSON.stringify({ ts: Date.now(), repos: compact }));
    } catch {
      // Ignore cache write errors.
    }
  } catch {
    // Keep pre-rendered baseline metadata if offline or rate-limited.
  }
}

initThemeToggle();
initMotionToggle();
initPixelField();
initCardSpotlights();
initRepoFilters();
initCopyButtons();
hydrateLiveRepoStats();
