// Zero-dependency, XSS-safe GFM Markdown renderer using pure DOM construction.

const SAFE_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

function slugify(text, seen) {
  const base = text
    .toLowerCase()
    .replace(/[`*_~()[\]{}'":;,.!?/\\]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-") || "section";

  let slug = base;
  let n = 2;
  while (seen.has(slug)) {
    slug = `${base}-${n}`;
    n += 1;
  }
  seen.add(slug);
  return slug;
}

function resolveUrl(raw, repo, defaultBranch, isImage) {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("#")) return trimmed;

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      return SAFE_PROTOCOLS.has(u.protocol) ? u.href : null;
    } catch {
      return null;
    }
  }

  const clean = trimmed.replace(/^\.\//, "");
  if (isImage) {
    return `https://raw.githubusercontent.com/BlackbirdWorks/${repo}/${defaultBranch}/${clean}`;
  }
  return `https://github.com/BlackbirdWorks/${repo}/blob/${defaultBranch}/${clean}`;
}

function stripHtmlComments(md) {
  return md.replace(/<!--[\s\S]*?-->/g, "");
}

function isBadgeOnlyLine(line) {
  const t = line.trim();
  if (!t) return true;
  if (/^<p\b[^>]*>[\s\S]*<\/p>$/i.test(t) && /<img\b/i.test(t)) return true;
  const withoutBadges = t
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .trim();
  return withoutBadges === "";
}

function splitTableRow(line) {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);

  const cells = [];
  let current = "";
  let inCode = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === "\\" && i + 1 < s.length && s[i + 1] === "|") {
      current += "|";
      i += 1;
      continue;
    }
    if (ch === "`") {
      inCode = !inCode;
      current += ch;
      continue;
    }
    if (ch === "|" && !inCode) {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function isTableSeparator(line) {
  const t = line.trim();
  if (!t.includes("-")) return false;
  const cells = splitTableRow(t);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function parseInline(text, ctx) {
  const frag = document.createDocumentFragment();
  let i = 0;
  let buf = "";

  function flushBuf() {
    if (buf) {
      frag.appendChild(document.createTextNode(buf));
      buf = "";
    }
  }

  while (i < text.length) {
    const ch = text[i];

    // Escaped punctuation
    if (ch === "\\" && i + 1 < text.length && /[\\`*_{}[\]()#+\-.!|~>]/.test(text[i + 1])) {
      buf += text[i + 1];
      i += 2;
      continue;
    }

    // Inline code span
    if (ch === "`") {
      let ticks = 1;
      while (text[i + ticks] === "`") ticks += 1;
      const fence = "`".repeat(ticks);
      const end = text.indexOf(fence, i + ticks);
      if (end !== -1) {
        flushBuf();
        const code = document.createElement("code");
        code.textContent = text.slice(i + ticks, end).trim();
        frag.appendChild(code);
        i = end + ticks;
        continue;
      }
    }

    // Image ![alt](url)
    if (ch === "!" && text[i + 1] === "[") {
      const closeBracket = text.indexOf("]", i + 2);
      if (closeBracket !== -1 && text[closeBracket + 1] === "(") {
        const closeParen = findClosingParen(text, closeBracket + 1);
        if (closeParen !== -1) {
          flushBuf();
          const alt = text.slice(i + 2, closeBracket);
          const rawUrl = text.slice(closeBracket + 2, closeParen).split(/\s+/)[0];
          const url = resolveUrl(rawUrl, ctx.repo, ctx.defaultBranch, true);
          if (url) {
            const img = document.createElement("img");
            img.src = url;
            img.alt = alt;
            img.loading = "lazy";
            frag.appendChild(img);
          } else if (alt) {
            frag.appendChild(document.createTextNode(alt));
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Link [label](url)
    if (ch === "[") {
      const closeBracket = findMatchingBracket(text, i);
      if (closeBracket !== -1 && text[closeBracket + 1] === "(") {
        const closeParen = findClosingParen(text, closeBracket + 1);
        if (closeParen !== -1) {
          flushBuf();
          const label = text.slice(i + 1, closeBracket);
          const rawUrl = text.slice(closeBracket + 2, closeParen).split(/\s+/)[0];
          const url = resolveUrl(rawUrl, ctx.repo, ctx.defaultBranch, false);
          if (url) {
            const a = document.createElement("a");
            a.href = url;
            if (!url.startsWith("#")) {
              a.target = "_blank";
              a.rel = "noopener noreferrer";
            }
            a.appendChild(parseInline(label, ctx));
            frag.appendChild(a);
          } else {
            frag.appendChild(parseInline(label, ctx));
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Autolink <https://...>
    if (ch === "<") {
      const end = text.indexOf(">", i + 1);
      if (end !== -1) {
        const inside = text.slice(i + 1, end);
        if (/^https?:\/\/\S+$/.test(inside)) {
          flushBuf();
          const a = document.createElement("a");
          a.href = inside;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          a.textContent = inside;
          frag.appendChild(a);
          i = end + 1;
          continue;
        }
      }
    }

    // Bold **...** or __...__
    if ((ch === "*" && text[i + 1] === "*") || (ch === "_" && text[i + 1] === "_")) {
      const marker = ch + ch;
      const end = text.indexOf(marker, i + 2);
      if (end > i + 2) {
        flushBuf();
        const strong = document.createElement("strong");
        strong.appendChild(parseInline(text.slice(i + 2, end), ctx));
        frag.appendChild(strong);
        i = end + 2;
        continue;
      }
    }

    // Strikethrough ~~...~~
    if (ch === "~" && text[i + 1] === "~") {
      const end = text.indexOf("~~", i + 2);
      if (end > i + 2) {
        flushBuf();
        const del = document.createElement("del");
        del.appendChild(parseInline(text.slice(i + 2, end), ctx));
        frag.appendChild(del);
        i = end + 2;
        continue;
      }
    }

    // Italic *...* or _..._ (avoid matching snake_case identifiers)
    if (ch === "*" || (ch === "_" && (i === 0 || /\s|\(|\[/.test(text[i - 1])))) {
      const end = text.indexOf(ch, i + 1);
      if (end > i + 1 && (ch === "*" || end + 1 >= text.length || /[\s.,;:!?)\]]/.test(text[end + 1]))) {
        const inner = text.slice(i + 1, end);
        if (!inner.startsWith(" ") && !inner.endsWith(" ")) {
          flushBuf();
          const em = document.createElement("em");
          em.appendChild(parseInline(inner, ctx));
          frag.appendChild(em);
          i = end + 1;
          continue;
        }
      }
    }

    buf += ch;
    i += 1;
  }

  flushBuf();
  return frag;
}

function findMatchingBracket(text, start) {
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    if (text[i] === "\\") {
      i += 1;
      continue;
    }
    if (text[i] === "[") depth += 1;
    else if (text[i] === "]") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findClosingParen(text, start) {
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    if (text[i] === "\\") {
      i += 1;
      continue;
    }
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function makeCodeBlock(lang, codeText, idx) {
  const wrap = document.createElement("div");
  wrap.className = "snippet-box";

  const header = document.createElement("div");
  header.className = "snippet-header";

  const label = document.createElement("span");
  const labelId = `readme-code-${idx}`;
  label.id = labelId;
  label.className = "snippet-label";
  label.textContent = lang || "Text";

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "copy-btn";
  copyBtn.dataset.copy = codeText;
  copyBtn.appendChild(document.createTextNode("Copy "));
  const sr = document.createElement("span");
  sr.className = "visually-hidden";
  sr.textContent = `${lang || "code"} snippet`;
  copyBtn.appendChild(sr);

  header.append(label, copyBtn);

  const pre = document.createElement("pre");
  pre.setAttribute("role", "region");
  pre.setAttribute("aria-labelledby", labelId);
  pre.tabIndex = 0;

  const code = document.createElement("code");
  code.textContent = codeText;
  pre.appendChild(code);

  wrap.append(header, pre);
  return wrap;
}

function parseList(lines, startIdx, ctx) {
  const firstMatch = lines[startIdx].match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
  const baseIndent = firstMatch[1].length;
  const ordered = /\d+\./.test(firstMatch[2]);
  const listEl = document.createElement(ordered ? "ol" : "ul");
  if (!ordered) listEl.setAttribute("role", "list");

  let i = startIdx;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      const nextLine = lines[i + 1];
      if (nextLine && /^(\s*)([-*+]|\d+\.)\s+/.test(nextLine)) {
        const nextIndent = nextLine.match(/^(\s*)/)[1].length;
        if (nextIndent === baseIndent) {
          i += 1;
          continue;
        }
      }
      break;
    }

    const m = line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
    if (!m) break;
    const indent = m[1].length;
    if (indent < baseIndent) break;
    if (indent > baseIndent) {
      if (listEl.lastElementChild) {
        const nested = parseList(lines, i, ctx);
        listEl.lastElementChild.appendChild(nested.element);
        i = nested.nextIndex;
        continue;
      }
      break;
    }

    const itemIsOrdered = /\d+\./.test(m[2]);
    if (itemIsOrdered !== ordered) break;

    const li = document.createElement("li");
    const itemLines = [m[3]];
    i += 1;

    while (i < lines.length) {
      const cont = lines[i];
      if (!cont.trim()) break;
      const contMatch = cont.match(/^(\s*)([-*+]|\d+\.)\s+/);
      if (contMatch) {
        if (contMatch[1].length > baseIndent) {
          li.appendChild(parseInline(itemLines.join(" "), ctx));
          itemLines.length = 0;
          const nested = parseList(lines, i, ctx);
          li.appendChild(nested.element);
          i = nested.nextIndex;
          continue;
        }
        break;
      }
      if (/^#{1,6}\s+|^```|^>\s?|^---+\s*$/.test(cont)) break;
      itemLines.push(cont.trim());
      i += 1;
    }

    if (itemLines.length > 0) {
      li.insertBefore(parseInline(itemLines.join(" "), ctx), li.firstChild);
    }
    listEl.appendChild(li);
  }

  return { element: listEl, nextIndex: i };
}

export function renderMarkdown(markdown, { repo, defaultBranch = "HEAD" } = {}) {
  const cleaned = stripHtmlComments(markdown).replace(/\r\n/g, "\n");
  const lines = cleaned.split("\n");
  const seenSlugs = new Set();
  const headings = [];
  const ctx = { repo: repo || "", defaultBranch };
  const fragment = document.createDocumentFragment();

  let i = 0;
  let codeIdx = 0;

  // Skip leading blank lines, top # H1 (already shown in .doc-hero), and badge rows
  while (i < lines.length && !lines[i].trim()) i += 1;
  if (i < lines.length && /^#\s+/.test(lines[i])) {
    i += 1;
    while (i < lines.length && isBadgeOnlyLine(lines[i])) i += 1;
  }

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = line.match(/^(`{3,}|~{3,})([a-zA-Z0-9_+-]*)/);
    if (fenceMatch) {
      const fence = fenceMatch[1];
      const lang = fenceMatch[2] || "";
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].startsWith(fence)) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      codeIdx += 1;
      fragment.appendChild(makeCodeBlock(lang, codeLines.join("\n"), codeIdx));
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(trimmed)) {
      fragment.appendChild(document.createElement("hr"));
      i += 1;
      continue;
    }

    // Headings
    const hMatch = line.match(/^(#{1,6})\s+(.*)$/);
    if (hMatch) {
      const level = Math.min(4, Math.max(2, hMatch[1].length));
      const rawText = hMatch[2].replace(/\s+#+\s*$/, "").trim();
      const plainText = rawText.replace(/[`*_~]/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
      const id = slugify(plainText, seenSlugs);
      const h = document.createElement(`h${level}`);
      h.id = id;
      h.appendChild(parseInline(rawText, ctx));
      fragment.appendChild(h);
      if (level === 2) {
        headings.push({ id, text: plainText });
      }
      i += 1;
      continue;
    }

    // Blockquote / GitHub Callout
    if (/^>\s?/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^>\s?/, ""));
        i += 1;
      }
      const alertMatch = quoteLines[0].match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i);
      if (alertMatch) {
        const kind = alertMatch[1].toLowerCase();
        const box = document.createElement("aside");
        box.className = `doc-callout doc-callout--${kind}`;
        const title = document.createElement("p");
        title.className = "doc-callout-title";
        title.textContent = kind.charAt(0).toUpperCase() + kind.slice(1);
        box.appendChild(title);
        const bodyText = quoteLines.slice(1).join(" ").trim();
        if (bodyText) {
          const p = document.createElement("p");
          p.appendChild(parseInline(bodyText, ctx));
          box.appendChild(p);
        }
        fragment.appendChild(box);
      } else {
        const bq = document.createElement("blockquote");
        const p = document.createElement("p");
        p.appendChild(parseInline(quoteLines.join(" ").trim(), ctx));
        bq.appendChild(p);
        fragment.appendChild(bq);
      }
      continue;
    }

    // GFM Table
    if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      const wrap = document.createElement("div");
      wrap.className = "doc-table-wrap";
      const table = document.createElement("table");
      table.className = "doc-table";
      const thead = document.createElement("thead");
      const htr = document.createElement("tr");
      for (const hCell of headers) {
        const th = document.createElement("th");
        th.scope = "col";
        th.appendChild(parseInline(hCell, ctx));
        htr.appendChild(th);
      }
      thead.appendChild(htr);
      const tbody = document.createElement("tbody");
      for (const rCells of rows) {
        const tr = document.createElement("tr");
        for (let c = 0; c < headers.length; c += 1) {
          const td = document.createElement("td");
          td.appendChild(parseInline(rCells[c] || "", ctx));
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
      table.append(thead, tbody);
      wrap.appendChild(table);
      fragment.appendChild(wrap);
      continue;
    }

    // Lists
    if (/^(\s*)([-*+]|\d+\.)\s+/.test(line)) {
      const parsed = parseList(lines, i, ctx);
      fragment.appendChild(parsed.element);
      i = parsed.nextIndex;
      continue;
    }

    // Paragraph (join contiguous non-block lines)
    const paraLines = [trimmed];
    i += 1;
    while (i < lines.length) {
      const next = lines[i];
      const nt = next.trim();
      if (
        !nt ||
        /^#{1,6}\s+/.test(next) ||
        /^(`{3,}|~{3,})/.test(next) ||
        /^>\s?/.test(next) ||
        /^(-{3,}|\*{3,}|_{3,})\s*$/.test(nt) ||
        /^(\s*)([-*+]|\d+\.)\s+/.test(next) ||
        (next.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(nt);
      i += 1;
    }
    const p = document.createElement("p");
    p.appendChild(parseInline(paraLines.join(" "), ctx));
    fragment.appendChild(p);
  }

  return { fragment, headings };
}
