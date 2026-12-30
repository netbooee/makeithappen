/**
 * "Export v2.0" — a from-scratch recreation of the "Modernist" design system's Project Dashboard
 * handoff, as a second, independent, self-contained HTML export. Deliberately does NOT import
 * from exportHtml.ts (the v1 export) — the two files are meant to be maintained independently,
 * so small helpers (esc, budget/date parsing, RAG styling, isSubtaskComplete) are duplicated here.
 * Those pure helpers and the design tokens are exported for exportAdvancedStatusHtml.ts, which
 * shares this design system; changing one changes both reports.
 */
import type { Contact, DecisionStatus, Milestone, Project, Subtask, SubtaskStatus } from "./types";
import { safeHref } from "./safeUrl";
import { PROJECT_TYPE_LABEL, TASK_STATUS_LABEL, parseTimestamp } from "../components/ui";
import { nextActionSubtasks } from "../pages/projects/NextActionsSection";
import { assigneeAvatar, findProjectContact, projectContactPool } from "./projectContacts";
import { applyManualOrder } from "./manualOrder";
import { linkifyHtml, linksAsPlainText } from "./linkify";

/* ── Design tokens (Modernist, from the handoff's styles.css + README RAG additions) ───────── */
export const C = {
  bg: "#f3f2f2",
  text: "#201e1d",
  accent: "#ec3013",
  accent600: "#dd2b0f",
  accent700: "#ae1800",
  divider: "rgba(32,30,29,0.4)",
  n100: "#f8f4f4",
  n200: "#eae7e7",
  n300: "#d7d3d3",
  n400: "#bab6b6",
  n500: "#9b9797",
  n600: "#7d7979",
  n700: "#605d5d",
  n800: "#444141",
  n900: "#2d2b2b",
};

export const RAG: Record<"green" | "amber" | "red", { swatch: string; text: string; label: string; caption: string }> = {
  green: { swatch: "#157f4a", text: "#106039", label: "Green", caption: "On track" },
  amber: { swatch: "#e0900a", text: "#8a5200", label: "Amber", caption: "At risk" },
  red:   { swatch: C.accent,  text: C.accent700, label: "Red",   caption: "Off track" },
};

const FONT = "'Archivo', system-ui, sans-serif";

/* ── Duplicated small helpers (self-contained on purpose — see file header) ────────────────── */
export function esc(s: string | undefined | null): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function initialsOf(name: string): string {
  return name.trim().split(/\s+/).map((w) => w[0] ?? "").join("").slice(0, 2).toUpperCase();
}

/** Renders free-text notes fields (bold/italic, links, lists, tables, headings) as their
 *  final displayed HTML rather than showing the raw Markdown source — same feature set as
 *  v1's mdNotes, duplicated here per the file header's self-contained convention. */
export function mdText(s: string): string {
  const inline = (t: string) =>
    esc(t)
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label, url) =>
        `<a href="${url}" target="_blank" style="color:${C.accent700}">${label}</a>`)
      .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (_m, a, b) => `<strong>${a ?? b}</strong>`)
      .replace(/\*([^*]+)\*|_([^_]+)_/g, (_m, a, b) => `<em>${a ?? b}</em>`);

  type ListItem = { html: string; children: ListNode[] };
  type ListNode = { tag: "ul" | "ol"; items: ListItem[] };
  const renderList = (node: ListNode): string =>
    `<${node.tag} style="margin:4px 0;padding-left:18px">${node.items
      .map((it) => `<li>${it.html}${it.children.map(renderList).join("")}</li>`)
      .join("")}</${node.tag}>`;

  const lines = s.split("\n");
  const blocks: string[] = [];
  let stack: { indent: number; node: ListNode }[] = [];
  // Track top-level list nodes so we can splice their rendered HTML into `blocks` once complete.
  const topListMarkers = new Map<ListNode, number>();

  // Table support: buffer consecutive pipe rows; on flush, render a <table> only if
  // row 2 is a valid |---| separator — otherwise the rows fall back to plain text.
  const tableBuf: string[] = [];
  const isTableRow = (l: string) => /^\|.*\|$/.test(l.trim());
  const splitRow = (l: string) =>
    l.trim().replace(/\\\|/g, "\u0001").replace(/^\|/, "").replace(/\|$/, "")
      .split("|").map((c) => c.replace(/\u0001/g, "|").trim());
  const flushTable = () => {
    if (!tableBuf.length) return;
    const rows = tableBuf.splice(0);
    const sep = rows.length >= 2 ? splitRow(rows[1]) : null;
    if (sep && sep.every((c) => /^:?-{3,}:?$/.test(c))) {
      const aligns = sep.map((c) =>
        c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : "left");
      const tr = (cells: string[], th: boolean) =>
        `<tr>${cells.map((c, i) => {
          const style = `padding:4px 10px;border:1px solid ${C.divider};text-align:${aligns[i] ?? "left"}`
            + (th ? `;font-weight:800;color:${C.n700};background:${C.n200}` : "");
          return `<${th ? "th" : "td"} style="${style}">${inline(c)}</${th ? "th" : "td"}>`;
        }).join("")}</tr>`;
      blocks.push(`<table style="border-collapse:collapse;margin:6px 0;font-size:13px;line-height:1.5">`
        + `<thead>${tr(splitRow(rows[0]), true)}</thead>`
        + `<tbody>${rows.slice(2).map((r) => tr(splitRow(r), false)).join("")}</tbody></table>`);
    } else {
      for (const r of rows) blocks.push(inline(r));
    }
  };

  for (const line of lines) {
    if (isTableRow(line)) {
      stack = [];
      tableBuf.push(line);
      continue;
    }
    flushTable();
    const h = line.match(/^\s*(#{1,6})\s+(.*)$/);
    const o = line.match(/^\s*(\s*)\d+[.)]\s+(.*)$/);
    const m = line.match(/^(\s*)[-*]\s+(.*)$/);
    const listMatch = o ? { indent: (line.match(/^(\s*)/)?.[1] ?? "").length, tag: "ol" as const, text: o[2] }
      : m ? { indent: m[1].length, tag: "ul" as const, text: m[2] }
      : null;

    if (h) {
      stack = [];
      const level = h[1].length;
      const size = level === 1 ? 16 : level === 2 ? 14.5 : 13;
      // Trailing marker lets the join scrub the <br/> after this block heading (it already breaks the line itself).
      blocks.push(`<strong style="display:block;font-size:${size}px;margin:${blocks.length ? 8 : 0}px 0 2px">${inline(h[2])}</strong><!--/h-->`);
    } else if (listMatch) {
      while (stack.length && listMatch.indent < stack[stack.length - 1].indent) stack.pop();
      const top = stack[stack.length - 1];
      let node: ListNode;
      if (!top || listMatch.indent > top.indent) {
        node = { tag: listMatch.tag, items: [] };
        if (!top) {
          blocks.push("");
          topListMarkers.set(node, blocks.length - 1);
        } else {
          top.node.items[top.node.items.length - 1].children.push(node);
        }
        stack.push({ indent: listMatch.indent, node });
      } else if (top.node.tag !== listMatch.tag) {
        stack.pop();
        node = { tag: listMatch.tag, items: [] };
        const parent = stack[stack.length - 1];
        if (!parent) {
          blocks.push("");
          topListMarkers.set(node, blocks.length - 1);
        } else {
          parent.node.items[parent.node.items.length - 1].children.push(node);
        }
        stack.push({ indent: listMatch.indent, node });
      } else {
        node = top.node;
      }
      node.items.push({ html: inline(listMatch.text), children: [] });
    } else {
      stack = [];
      if (line.trim()) blocks.push(inline(line));
    }
  }
  flushTable();
  for (const [node, idx] of topListMarkers) blocks[idx] = renderList(node);
  return blocks.join("<br/>").replace(/<!--\/h--><br\/>/g, "").replace(/<!--\/h-->/g, "")
    .replace(/<\/ul><br\/>/g, "</ul>").replace(/<br\/><ul/g, "<ul")
    .replace(/<\/ol><br\/>/g, "</ol>").replace(/<br\/><ol/g, "<ol")
    .replace(/<\/table><br\/>/g, "</table>").replace(/<br\/><table/g, "<table");
}

function parseBudgetNum(val: string | undefined): number | null {
  if (!val) return null;
  const c = val.replace(/[$,\s]/g, "");
  const k = c.match(/^([\d.]+)[kK]$/), m = c.match(/^([\d.]+)[mM]$/);
  if (k) return parseFloat(k[1]) * 1_000;
  if (m) return parseFloat(m[1]) * 1_000_000;
  const n = parseFloat(c); return isNaN(n) ? null : n;
}
export function formatBudget(val: string | undefined): string {
  const n = parseBudgetNum(val);
  if (n === null) return val ? esc(val) : "—";
  if (n >= 1_000_000) return `$${+(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${+(n / 1_000).toFixed(1)}K`;
  return `$${Math.round(n)}`;
}
export function remainingBudget(total: string | undefined, spent: string | undefined): { fmt: string; negative: boolean } {
  const t = parseBudgetNum(total), s = parseBudgetNum(spent);
  if (t === null || s === null) return { fmt: "—", negative: false };
  const r = t - s, abs = Math.abs(r);
  const fmt = abs >= 1_000_000 ? `$${+(abs / 1_000_000).toFixed(1)}M` : abs >= 1_000 ? `$${+(abs / 1_000).toFixed(1)}K` : `$${Math.round(abs)}`;
  return { fmt: r < 0 ? `-${fmt}` : fmt, negative: r < 0 };
}

const _MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function parseExportDate(str: string | undefined): Date | null {
  if (!str || str === "No date" || str === "Not set") return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const [y, mo, d] = str.split("-").map(Number);
    return new Date(y, mo - 1, d);
  }
  const m = str.match(/^(\w{3})\s+(\d{1,2})(?:[,\s]+(\d{4}))?$/);
  if (m) {
    const mo = _MONTHS.findIndex((x) => x === m[1]);
    if (mo >= 0) return new Date(m[3] ? +m[3] : new Date().getFullYear(), mo, +m[2]);
  }
  return null;
}
export function daysRemaining(due: string | undefined): string {
  if (!due || due === "No date") return "";
  const d = parseExportDate(due);
  if (!d) return "";
  const diff = Math.ceil((d.getTime() - Date.now()) / 86400000);
  if (diff < 0) return `${Math.abs(diff)} days overdue`;
  if (diff === 0) return "Due today";
  return `${diff} days remaining`;
}

export function isSubtaskComplete(s: { done: boolean; taskStatus?: SubtaskStatus }): boolean {
  return s.done || s.taskStatus === "completed";
}

export function isExportOverdue(due: string): boolean {
  const d = parseExportDate(due);
  if (!d) return false;
  const now = new Date();
  return d < new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/** "MMM DD" — used for task-row due dates. Falls back to the raw string if unparseable. */
export function fmtDateShort(str: string | undefined): string {
  const d = parseExportDate(str);
  if (d) return `${_MONTHS[d.getMonth()]} ${d.getDate()}`;
  return str && str !== "No date" && str !== "Not set" ? esc(str) : "";
}
/** "MMM DD, YYYY" — used for the Owner/Status/Start/Due meta row. Falls back to the raw string if unparseable. */
export function fmtDateLong(str: string | undefined): string {
  const d = parseExportDate(str);
  if (d) return `${_MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
  return str && str !== "No date" && str !== "Not set" ? esc(str) : "";
}

export const SEV_MATRIX: Record<string, Record<string, string>> = {
  low:    { low: "low",    medium: "low",    high: "medium"   },
  medium: { low: "low",    medium: "medium", high: "high"     },
  high:   { low: "medium", medium: "high",   high: "critical" },
};

export const STATUS_LABEL: Record<string, string> = { active: "Active", waiting: "Waiting", hold: "On Hold", complete: "Complete" };

export const MILESTONE_STATUS_META: Record<string, { label: string; accent: boolean }> = {
  active:   { label: "In progress", accent: true },
  complete: { label: "Complete", accent: false },
  hold:     { label: "On hold", accent: false },
  waiting:  { label: "Waiting", accent: false },
};

/** Same sort as ProjectDetail.tsx's milestone list & v1's export: soonest-due first, undated last. */
export function toDateInputValue(str: string | undefined): string {
  if (!str || str === "No date" || str === "Not set") return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const m = str.match(/^(\w{3})\s+(\d{1,2})(?:[,\s]+(\d{4}))?$/);
  if (m) {
    const mo = _MONTHS.findIndex((x) => x === m[1]) + 1;
    if (mo > 0) {
      const yr = m[3] ? +m[3] : new Date().getFullYear();
      return `${yr}-${String(mo).padStart(2, "0")}-${String(+m[2]).padStart(2, "0")}`;
    }
  }
  return "";
}
/** Manual `milestone.subtaskOrder` on top, falling back to the same default ordering as
 *  exportHtml.ts (v1): not-done before done, then soonest-due-first within each group, undated
 *  last. Uses raw `.done` (not isSubtaskComplete) to match v1 exactly. */
export function sortSubtasksLikeV1(subtasks: Subtask[], order: string[] | undefined): Subtask[] {
  return applyManualOrder(subtasks, order, (a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    const da = parseExportDate(a.due), db = parseExportDate(b.due);
    if (!da && !db) return 0;
    if (!da) return 1;
    if (!db) return -1;
    return da.getTime() - db.getTime();
  });
}
export function sortMilestones(milestones: Milestone[], order: string[] | undefined): Milestone[] {
  return applyManualOrder(milestones, order, (a, b) => {
    const da = toDateInputValue(a.due), db = toDateInputValue(b.due);
    if (!da && !db) return 0;
    if (!da) return 1;
    if (!db) return -1;
    return da.localeCompare(db);
  });
}

/* ── Small markup helpers ────────────────────────────────────────────────────────────────────── */
function chipFilled(label: string): string {
  return `<span style="display:inline-block;font-size:10px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;padding:2px 6px;background:${C.accent};color:${C.bg}">${esc(label)}</span>`;
}
function chipOutline(label: string, color?: string): string {
  return `<span style="display:inline-block;font-size:10px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;padding:2px 6px;border:1px solid ${C.divider}${color ? `;color:${color}` : ""}">${esc(label)}</span>`;
}

export function dateRangeCopy(m: Milestone): string {
  if (!m.due || m.due === "No date") return "Dates to be set";
  return m.start ? `${esc(m.start)} – ${esc(m.due)}` : esc(m.due);
}

/* ══════════════════════════════════════════════════════════════════════════════════════════════
   Main export
   ══════════════════════════════════════════════════════════════════════════════════════════════ */
export function exportProjectHtmlV2(project: Project, contacts: Contact[], feedbackEmail = "", workspaceLabel = ""): void {
  const exportDate = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  const totalSubs = project.milestones.reduce((a, m) => a + m.subtasks.length, 0);
  const doneSubs = project.milestones.reduce((a, m) => a + m.subtasks.filter((s) => isSubtaskComplete(s)).length, 0);
  const pct = totalSubs > 0 ? Math.round((doneSubs / totalSubs) * 100) : 0;
  const phasesTotal = project.milestones.length;
  const phasesOpen = project.milestones.filter((m) => m.status !== "complete").length;
  const sortedMilestones = sortMilestones(project.milestones, project.milestoneOrder);

  // Computed up front (rather than alongside the Business case band itself, further down) so
  // Band B's jump link can know whether there's a Business case band to jump to.
  const businessCaseFields: [string, string | undefined][] = [
    ["Problem or opportunity", project.problemOpportunity],
    ["Business justification", project.businessJustification],
    ["Project objectives", project.projectObjectives],
    ["Key deliverables", project.keyDeliverables],
    ["Expected ROI", project.expectedRoi],
  ];
  const businessCaseFilled = businessCaseFields.filter(([, v]) => v?.trim());

  // Project manager (tagged on the Internal team) — the recipient for the small per-section
  // "email this to the PM" pencil links below. No PM tagged → the pencils render disabled.
  const pmContact = project.projectManagerContactId
    ? contacts.find((c) => c.id === project.projectManagerContactId)
    : undefined;
  const pmEmail = pmContact?.email ?? "";
  const PENCIL_SVG = `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" style="display:block"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>`;
  const CHECK_SVG = `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" style="display:block"><path d="M20 6 9 17l-5-5"/></svg>`;
  /** Small pencil next to a section header — emails that section's content to the project
   *  manager to edit and send back. Disabled (grey, no link) with no PM tagged. A bare
   *  mailto: link does nothing visible when the browser has no mail client registered, so the
   *  click also copies the body to the clipboard and flashes a checkmark — a visible result
   *  either way, and a fallback the recipient can paste in by hand if mail never opens. */
  const sectionMailLink = (sectionLabel: string, bodyText: string, idSuffix: string, linkText?: string): string => {
    // linkText renders a labelled link (used inside the collapsible rail sections, where a bare
    // icon in the <summary> would have its click swallowed by the expand/collapse toggle).
    const textStyle = "gap:5px;margin-left:0;font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase";
    if (!pmEmail) {
      return `<span title="Tag a project manager on the Internal team to enable this" style="display:inline-flex;align-items:center;margin-left:6px;opacity:.35;vertical-align:middle;color:inherit${linkText ? `;${textStyle}` : ""}"><span>${PENCIL_SVG}</span>${linkText ? `<span>${esc(linkText)} — tag a PM first</span>` : ""}</span>`;
    }
    const subject = `${project.title} — ${sectionLabel}`;
    const intro = "Edit the section below to provide an update to the project manager.\n\n---\n\n";
    const body = `${intro}${bodyText}`;
    const mailtoFor = (text: string) =>
      `mailto:${pmEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
    // Windows (and so Outlook Classic) silently drops mailto: URLs past ~2,000 characters, so a
    // long section is trimmed in the email body; the clipboard copy below always gets it all.
    const MAX_MAILTO = 1900;
    let mailto = mailtoFor(body);
    if (mailto.length > MAX_MAILTO) {
      const note = "\n\n…(trimmed — the full section was copied to your clipboard; paste it here)";
      let keep = bodyText.length;
      while (keep > 0 && mailto.length > MAX_MAILTO) {
        keep = Math.floor(keep * 0.85);
        mailto = mailtoFor(`${intro}${bodyText.slice(0, keep)}${note}`);
      }
    }
    const href = safeHref(mailto);
    const onclick = `try{navigator.clipboard.writeText(${JSON.stringify(body)})}catch(e){}var i=this.firstChild;i.innerHTML=${JSON.stringify(CHECK_SVG)};setTimeout(function(){i.innerHTML=${JSON.stringify(PENCIL_SVG)}},1500)`;
    return `<a id="v2-pencil-${idSuffix}" href="${href}" onclick="${esc(onclick)}" title="Email this section to ${esc(pmContact?.name ?? "the project manager")} (also copies the text)" style="display:inline-flex;align-items:center;margin-left:6px;vertical-align:middle;color:inherit;text-decoration:none${linkText ? `;${textStyle};color:${C.accent700}` : ""}"><span>${PENCIL_SVG}</span>${linkText ? `<span>${esc(linkText)}</span>` : ""}</a>`;
  };

  /* ── Band A — Header bar ──────────────────────────────────────────────────────────────────── */
  const wsBadge = workspaceLabel ? `${esc(workspaceLabel)} · Project Report` : "Project Report";
  const bandA = `
  <div style="display:flex;align-items:center;justify-content:space-between;gap:24px;padding:14px 32px;border-bottom:2px solid ${C.divider}">
    <div style="display:flex;align-items:baseline;gap:12px">
      <span style="font-family:${FONT};font-weight:800;font-size:14px;letter-spacing:.12em;text-transform:uppercase">MakeItHappen</span>
      <span style="font-size:11px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:${C.n600}">${wsBadge}</span>
    </div>
    <div style="display:flex;align-items:center;gap:16px">
      <span style="font-size:11px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600}">Exported ${esc(exportDate)}</span>
      <div style="display:flex;gap:0;border:1px solid ${C.divider}">
        <button type="button" id="v2-btn-exec" class="v2-toggle-btn" onclick="location.hash='executive'"
        style="font-family:${FONT};font-weight:800;font-size:11px;letter-spacing:.1em;text-transform:uppercase;padding:7px 12px;border:0;cursor:pointer">Executive</button>
        <button type="button" id="v2-btn-full" class="v2-toggle-btn v2-selected" onclick="location.hash='full-detail'"
        style="font-family:${FONT};font-weight:800;font-size:11px;letter-spacing:.1em;text-transform:uppercase;padding:7px 12px;border:0;border-left:1px solid ${C.divider};cursor:pointer">Full detail</button>
      </div>
    </div>
  </div>`;

  /* ── Band B — Title block ─────────────────────────────────────────────────────────────────── */
  const statusLabel = STATUS_LABEL[project.status] ?? project.status;
  const startVal = project.start ? fmtDateLong(project.start) : "—";
  const dueVal = project.due && project.due !== "No date" ? fmtDateLong(project.due) : "—";
  const targetVal = project.due && project.due !== "No date" ? esc(project.due) : "Not set";
  const daysRemain = daysRemaining(project.due);

  const descHtml = project.desc
    ? `<p style="font-size:21px;line-height:1.45;max-width:56ch;margin:0">${esc(project.desc)}${sectionMailLink("Project description", project.desc, "desc")}</p>`
    : "";
  const businessCaseLinkHtml = businessCaseFilled.length === 0
    ? ""
    : `<a href="#v2-band-businesscase" onclick="var d=document.getElementById('v2-band-businesscase');if(d)d.open=true" style="display:inline-block;margin-top:${project.desc ? "12px" : "0"};font-family:${FONT};font-weight:800;font-size:11px;letter-spacing:.1em;text-transform:uppercase;text-decoration:none;color:${C.accent}">Jump to business case ↓</a>`;

  // Project type and tier as subtext under the title, e.g. "Strategic project · Tier 1". Omitted when neither is set.
  const typeTierText = [
    project.projectType ? PROJECT_TYPE_LABEL[project.projectType] : "",
    project.tier ? `Tier ${project.tier}` : "",
  ].filter(Boolean).join(" · ");

  const bandB = `
  <div class="v2-2col v2-band-b" style="border-bottom:2px solid ${C.divider}">
    <div style="padding:40px 32px 32px">
      <h1 class="v2-h1" style="font-size:64px;line-height:1;letter-spacing:-0.03em;margin:0 0 ${typeTierText ? "10px" : "16px"}">${esc(project.title)}</h1>
      ${typeTierText ? `<div style="font-size:15px;font-weight:600;color:${C.n700};margin:0 0 16px">${esc(typeTierText)}</div>` : ""}
      ${descHtml}
      ${businessCaseLinkHtml}
    </div>
    <div class="v2-right" style="padding:40px 32px 32px;display:flex;flex-direction:column;justify-content:space-between;gap:24px">
      <div>
        <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600};margin-bottom:10px">Completion</div>
        <div style="display:flex;align-items:baseline;gap:10px">
          <span style="font-family:${FONT};font-weight:800;font-size:88px;line-height:.85;letter-spacing:-0.04em">${pct}</span>
          <span style="font-family:${FONT};font-weight:800;font-size:28px;line-height:1">%</span>
        </div>
        <div style="height:10px;background:${C.n300};margin-top:18px;display:flex">
          <div style="width:${pct}%;background:${C.accent}"></div>
        </div>
        <div style="display:flex;justify-content:space-between;margin-top:8px;font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${C.n700}">
          <span>${doneSubs} of ${totalSubs} tasks complete</span>
          <span>${phasesOpen} of ${phasesTotal} phases open</span>
        </div>
      </div>
      <div style="border-top:1px solid ${C.divider};padding-top:16px;display:flex;align-items:flex-end;justify-content:space-between;gap:16px">
        <div>
          <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600};margin-bottom:6px">Target completion</div>
          <div style="font-family:${FONT};font-weight:800;font-size:26px;letter-spacing:-0.01em">${targetVal}</div>
          ${daysRemain ? `<div style="font-size:13px;color:${C.n700};margin-top:2px">${esc(daysRemain)}</div>` : ""}
        </div>
        ${project.clientLogo ? `<img src="${esc(project.clientLogo)}" alt="" style="max-width:120px;max-height:48px;object-fit:contain;filter:grayscale(1);flex-shrink:0">` : ""}
      </div>
    </div>
  </div>`;

  /* ── Band C — Executive metrics ───────────────────────────────────────────────────────────── */
  const showBudget = !!project.budget;
  const rag = project.risk ? RAG[project.risk] : null;
  const ragScale = (["green", "amber", "red"] as const)
    .map((k) => `<span style="flex:1;height:8px;background:${project.risk === k ? RAG[k].swatch : C.n300};display:block"></span>`)
    .join("");

  const riskRows = ([
    ["Timeline", project.timelineRisk],
    ["Budget", project.budgetRisk],
    ["Resourcing", project.resourceRisk],
  ] as [string, "green" | "amber" | "red" | undefined][]).filter(([, v]) => !!v);

  const healthCell = `
    <div style="padding:20px 32px 22px">
      <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600};margin-bottom:8px">Overall health</div>
      <div style="display:flex;align-items:center;gap:9px">
        <span style="width:14px;height:14px;background:${rag ? rag.swatch : C.n300};display:block"></span>
        <span style="font-family:${FONT};font-weight:800;font-size:22px;letter-spacing:-0.01em">${rag ? rag.label : "Not set"}</span>
        ${rag ? `<span style="font-size:13px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${C.n700}">${rag.caption}</span>` : ""}
      </div>
      <div style="display:flex;gap:2px;margin-top:12px">${ragScale}</div>
      <div style="display:flex;gap:2px;margin-top:5px;font-size:10px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${C.n600}">
        <span style="flex:1">Green</span><span style="flex:1">Amber</span><span style="flex:1">Red</span>
      </div>
    </div>`;

  const riskCell = `
    <div style="padding:20px 24px 22px;border-left:1px solid ${C.divider}">
      <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600};margin-bottom:8px">Risk breakdown</div>
      ${riskRows.length === 0
        ? `<div style="font-size:13px;color:${C.n700}">Not tracked.</div>`
        : `<div style="display:flex;flex-direction:column;gap:7px">
        ${riskRows.map(([label, v]) => `
        <div style="display:flex;align-items:center;gap:9px">
          <span style="width:11px;height:11px;background:${RAG[v!].swatch};display:block;flex-shrink:0"></span>
          <span style="font-size:13px;flex:1">${esc(label)}</span>
          <span style="font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${RAG[v!].text}">${RAG[v!].label}</span>
        </div>`).join("")}
      </div>`}
      ${project.riskNote ? `<p style="font-size:13px;line-height:1.45;color:${C.n800};margin:10px 0 0">${esc(project.riskNote)}</p>` : ""}
    </div>`;

  const activeMilestoneIdx = sortedMilestones.findIndex((m) => m.status !== "complete");
  const scheduleCell = (() => {
    if (phasesTotal === 0) {
      return `
    <div style="padding:20px 24px 22px;border-left:1px solid ${C.divider}">
      <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600};margin-bottom:8px">Schedule</div>
      <div style="font-family:${FONT};font-weight:800;font-size:22px;letter-spacing:-0.01em">No phases yet</div>
    </div>`;
    }
    const headline = activeMilestoneIdx >= 0 ? `Phase ${activeMilestoneIdx + 1} of ${phasesTotal}` : "All phases complete";
    const m = activeMilestoneIdx >= 0 ? sortedMilestones[activeMilestoneIdx] : sortedMilestones[phasesTotal - 1];
    const sub = m.due && m.due !== "No date" ? `${esc(m.title)} closes ${esc(m.due)}` : `${esc(m.title)} — Dates to be set`;
    return `
    <div style="padding:20px 24px 22px;border-left:1px solid ${C.divider}">
      <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600};margin-bottom:8px">Schedule</div>
      <div style="font-family:${FONT};font-weight:800;font-size:22px;letter-spacing:-0.01em">${esc(headline)}</div>
      <div style="font-size:13px;color:${C.n700};margin-top:2px">${sub}</div>
      ${project.timelineNote ? `<p style="font-size:13px;line-height:1.45;color:${C.n800};margin:10px 0 0">${esc(project.timelineNote)}</p>` : ""}
    </div>`;
  })();

  const budgetCell = showBudget ? (() => {
    const remaining = remainingBudget(project.budget, project.budgetSpent);
    return `
    <div style="padding:20px 32px 22px;border-left:1px solid ${C.divider}">
      <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600};margin-bottom:8px">Budget</div>
      <div style="font-family:${FONT};font-weight:800;font-size:22px;letter-spacing:-0.01em">${formatBudget(project.budget)} allocated</div>
      <div style="display:flex;gap:20px;margin-top:10px">
        <div>
          <div style="font-size:10px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${C.n600}">Approved</div>
          <div style="font-family:${FONT};font-weight:800;font-size:15px">${formatBudget(project.budget)}</div>
        </div>
        <div>
          <div style="font-size:10px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${C.n600}">Spent</div>
          <div style="font-family:${FONT};font-weight:800;font-size:15px">${formatBudget(project.budgetSpent)}</div>
        </div>
        <div>
          <div style="font-size:10px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${C.n600}">Remaining</div>
          <div style="font-family:${FONT};font-weight:800;font-size:15px${remaining.negative ? `;color:${C.accent700}` : ""}">${remaining.fmt}</div>
        </div>
      </div>
    </div>`;
  })() : "";

  const metaRow = `
  <div style="padding:18px 32px 16px;border-bottom:1px solid ${C.divider}">
    <div class="v2-meta-row" style="display:grid;grid-template-columns:repeat(4,1fr);gap:20px">
      <div>
        <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600};margin-bottom:4px">Owner</div>
        <div style="font-family:${FONT};font-weight:800;font-size:15px">${esc(project.owner)}</div>
      </div>
      <div>
        <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600};margin-bottom:4px">Status</div>
        <div style="font-family:${FONT};font-weight:800;font-size:15px;color:${C.accent700}">${esc(statusLabel)}</div>
      </div>
      <div>
        <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600};margin-bottom:4px">Start</div>
        <div style="font-family:${FONT};font-weight:800;font-size:15px">${startVal}</div>
      </div>
      <div>
        <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600};margin-bottom:4px">Due</div>
        <div style="font-family:${FONT};font-weight:800;font-size:15px">${dueVal}</div>
      </div>
    </div>
  </div>`;

  const bandC = `
  <div style="border-bottom:2px solid ${C.divider}">
    ${metaRow}
    <div class="v2-metrics" style="--cols:${showBudget ? 4 : 3}">
      ${healthCell}${riskCell}${scheduleCell}${budgetCell}
    </div>
  </div>`;

  /* ── Band D — Executive poster ────────────────────────────────────────────────────────────── */
  const execUpdates = project.updates.filter((u) => u.type === "executive");
  const execUpdate = execUpdates.length > 0
    ? execUpdates.reduce((a, b) => (parseTimestamp(b.when) > parseTimestamp(a.when) ? b : a))
    : undefined;
  // "What's new and exciting" — status updates tagged What's new, newest first, beside the poster.
  const WHATS_NEW_IN_POSTER = 3;
  const whatsNewAll = project.updates
    .filter((u) => u.type === "whats-new")
    .sort((a, b) => parseTimestamp(b.when) - parseTimestamp(a.when));
  const whatsNewShown = whatsNewAll.slice(0, WHATS_NEW_IN_POSTER);
  const whatsNewMore = whatsNewAll.length - whatsNewShown.length;
  const posterLink = "color:inherit;text-decoration:underline;text-underline-offset:2px";

  const whatsNewHtml = whatsNewShown.length === 0 ? "" : `
        <div style="font-size:11px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;opacity:.85;margin-bottom:12px">What's new and exciting</div>
        ${whatsNewShown.map((u, i) => `
        <div style="${i < whatsNewShown.length - 1 ? "padding-bottom:12px;margin-bottom:12px;border-bottom:1px solid rgba(243,242,242,.35)" : ""}">
          <div style="font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;opacity:.8;margin-bottom:4px">${esc(u.when)}</div>
          <div style="font-family:${FONT};font-weight:700;font-size:15px;line-height:1.35">${linkifyHtml(u.text, esc, posterLink)}</div>
        </div>`).join("")}
        ${whatsNewMore > 0 ? `<a href="#v2-status-log" onclick="var d=document.getElementById('v2-status-log');if(d)d.open=true" style="display:inline-block;margin-top:10px;font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;text-decoration:none;color:inherit;opacity:.85">+${whatsNewMore} more in the status log ↓</a>` : ""}`;

  const bandD = !execUpdate && !whatsNewHtml ? "" : `
  <div style="background:${C.accent600};color:${C.bg};padding:44px 32px 40px;border-bottom:2px solid ${C.divider}">
    <div class="v2-2col v2-band-d" style="grid-template-columns:${execUpdate && whatsNewHtml ? "1.85fr 1fr" : "1fr"};gap:40px;align-items:start">
      ${execUpdate ? `
      <div>
        <div style="font-size:11px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;opacity:.85;margin-bottom:18px">Executive update · ${esc(execUpdate.when)}${sectionMailLink("Executive update", linksAsPlainText(execUpdate.text), "exec")}</div>
        <p class="v2-poster-stmt" style="font-family:${FONT};font-weight:800;font-size:34px;line-height:1.18;letter-spacing:-0.02em;margin:0;max-width:${whatsNewHtml ? "46ch" : "none"}">${linkifyHtml(execUpdate.text, esc, posterLink)}</p>
      </div>` : ""}
      ${whatsNewHtml ? `
      <div class="v2-band-d-right" style="${execUpdate ? "border-left:2px solid rgba(243,242,242,.45);padding-left:24px" : ""}">${whatsNewHtml}
      </div>` : ""}
    </div>
  </div>`;

  /* ── Band E — Coming up next / Next action ────────────────────────────────────────────────── */
  const nextRows = nextActionSubtasks(project);
  const NEXT_ACTIONS_SHOWN = 3;
  const nextRowsShown = nextRows.slice(0, NEXT_ACTIONS_SHOWN);
  const contactPool = projectContactPool(project, contacts);
  const leftText = project.nextActionsAiSummary ?? "";

  // Shared "Scheduled · Owner JR · May 1" status line — same format on the band's preview
  // rows and every row inside the "See more" pop-up.
  const nextActionMeta = (subtask: Subtask) => {
    const av = assigneeAvatar(contactPool, subtask.assignee, subtask.who);
    const ownerLabel = av.ini || subtask.who || "";
    const statusText = subtask.taskStatus ? TASK_STATUS_LABEL[subtask.taskStatus] : "Scheduled";
    const dueText = fmtDateShort(subtask.due);
    const parts = [statusText];
    if (ownerLabel) parts.push(`Owner ${esc(ownerLabel)}`);
    if (dueText) parts.push(dueText);
    return parts.join(" · ");
  };

  let rightHtml = "";
  if (nextRowsShown.length > 0) {
    const rowsHtml = nextRowsShown.map(({ subtask }) => {
      const metaText = nextActionMeta(subtask);
      return `
      <div style="display:flex;align-items:flex-start;gap:10px">
        ${chipFilled("Next")}
        <div>
          <div style="font-family:${FONT};font-weight:800;font-size:15px;line-height:1.3">${esc(subtask.t)}</div>
          <div style="font-size:12px;color:${C.n700};margin-top:3px">${metaText}</div>
        </div>
      </div>`;
    }).join("");
    const seeMoreBtn = nextRows.length > NEXT_ACTIONS_SHOWN ? `
      <button type="button" onclick="document.getElementById('v2-next-actions-dialog').showModal()" class="v2-toggle-btn" style="font-family:${FONT};font-weight:800;font-size:11px;letter-spacing:.1em;text-transform:uppercase;padding:6px 10px;border:1px solid ${C.divider};cursor:pointer;margin-top:16px">See more next actions</button>` : "";
    rightHtml = `
      <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600};margin-bottom:12px">Next action${nextRowsShown.length > 1 ? "s" : ""}</div>
      <div style="display:flex;flex-direction:column;gap:14px">${rowsHtml}</div>
      ${seeMoreBtn}`;
  }
  const leftHtml = leftText
    ? `<div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600};margin-bottom:12px">Coming up next${sectionMailLink("Coming up next", leftText, "next")}</div>
       <p style="font-size:17px;line-height:1.5;margin:0;max-width:62ch">${esc(leftText)}</p>`
    : "";

  // Pop-up listing every next action (not just the NEXT_ACTIONS_SHOWN preview above).
  const renderNextActionDialogRow = ({ subtask }: (typeof nextRows)[number]) => {
    const metaText = nextActionMeta(subtask);
    return `
      <div style="padding:10px 0;border-top:1px solid ${C.divider}">
        <div style="display:flex;align-items:flex-start;gap:10px">
          ${chipFilled("Next")}
          <div>
            <div style="font-family:${FONT};font-weight:800;font-size:15px;line-height:1.3">${esc(subtask.t)}</div>
            <div style="font-size:12px;color:${C.n700};margin-top:3px">${metaText}</div>
          </div>
        </div>
      </div>`;
  };
  const nextActionsDialogHtml = nextRows.length === 0 ? "" : `
    <dialog id="v2-next-actions-dialog" class="v2-dialog">
      <div style="padding:24px">
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:16px">
          <h3 style="font-size:20px;letter-spacing:-0.01em;margin:0;line-height:1.3">Next actions</h3>
          <button type="button" onclick="this.closest('dialog').close()" class="v2-toggle-btn" style="font-family:${FONT};font-weight:800;font-size:11px;letter-spacing:.1em;text-transform:uppercase;padding:6px 10px;border:1px solid ${C.divider};cursor:pointer;flex-shrink:0">Close</button>
        </div>
        <div style="margin-top:12px">${nextRows.map(renderNextActionDialogRow).join("")}</div>
      </div>
    </dialog>`;

  const bandE = (!leftHtml && !rightHtml) ? "" : `
  <div class="v2-2col" style="grid-template-columns:${leftHtml && rightHtml ? "1.85fr 1fr" : "1fr"};border-bottom:2px solid ${C.divider}">
    ${leftHtml ? `<div style="padding:28px 32px">${leftHtml}</div>` : ""}
    ${rightHtml ? `<div class="${leftHtml ? "v2-right" : ""}" style="padding:28px 32px">${rightHtml}</div>` : ""}
  </div>
  ${nextActionsDialogHtml}`;

  /* ── Band F — Delivery phases ─────────────────────────────────────────────────────────────── */
  const phaseCells = sortedMilestones.map((m, i) => {
    const meta = MILESTONE_STATUS_META[m.status] ?? { label: m.status, accent: false };
    const color = meta.accent ? C.accent700 : C.n600;
    const total = m.subtasks.length;
    const done = m.subtasks.filter((s) => isSubtaskComplete(s)).length;
    const countText = total > 0 ? `${done} / ${total} tasks` : "No tasks";
    // One chiclet per task, all the same width regardless of count — filled green from the
    // left by completed-task count (not tied to which specific task is done), or entirely
    // green when the whole phase is marked complete.
    const phaseComplete = m.status === "complete";
    const chiclets = total > 0
      ? Array.from({ length: total }, (_, idx) => `<span style="flex:1;height:6px;background:${phaseComplete || idx < done ? RAG.green.swatch : C.n300}"></span>`).join("")
      : `<span style="flex:1;height:6px;background:${C.n300}"></span>`;
    return `
    <div style="background:${C.bg};padding:16px 18px">
      <div style="display:flex;align-items:baseline;justify-content:space-between;gap:8px">
        <span style="font-family:${FONT};font-weight:800;font-size:12px;letter-spacing:.08em;color:${color}">${String(i + 1).padStart(2, "0")}</span>
        <span style="font-size:10px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${color}">${esc(meta.label)}</span>
      </div>
      <div style="font-family:${FONT};font-weight:800;font-size:16px;line-height:1.2;margin-top:8px">${esc(m.title)}</div>
      <div style="font-size:12px;color:${C.n700};margin-top:4px">${dateRangeCopy(m)}</div>
      <div style="display:flex;gap:2px;margin-top:12px">${chiclets}</div>
      <div style="font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${C.n700};margin-top:6px">${countText}</div>
    </div>`;
  }).join("");

  const bandF = `
  <div style="padding:28px 32px 0">
    <div style="display:flex;align-items:baseline;justify-content:space-between;gap:20px;margin-bottom:16px">
      <h2 style="font-size:26px;letter-spacing:-0.02em;margin:0">Delivery phases</h2>
      <span style="font-size:11px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600}">${phasesTotal} phase${phasesTotal === 1 ? "" : "s"} · ${totalSubs} task${totalSubs === 1 ? "" : "s"}</span>
    </div>
  </div>
  ${phasesTotal === 0
    ? `<div style="margin:0 32px 32px;padding:16px 0;border-top:2px solid ${C.divider};border-bottom:2px solid ${C.divider};font-size:13px;color:${C.n700}">No milestones yet.</div>`
    : `<div class="v2-phase-grid" style="gap:2px;background:${C.divider};margin:0 32px 32px;border-top:2px solid ${C.divider};border-bottom:2px solid ${C.divider}">${phaseCells}</div>`}`;

  /* ── Band G — Detail layer (Full detail view only) ────────────────────────────────────────── */
  const TASK_STATUS_COLOR: Record<string, string | undefined> = {
    "not-started": undefined,
    "scheduled": RAG.amber.text,
    "in-progress": C.accent700,
    "ongoing": C.accent700,
    "blocked": RAG.red.text,
    "canceled": C.n600,
  };
  const taskRow = (s: Subtask): string => {
    const complete = isSubtaskComplete(s);
    const nextTag = (s.next && !s.done) ? chipFilled("Next") : "";
    const rightTags: string[] = [];
    if (complete) rightTags.push(chipOutline("Complete", RAG.green.text));
    else if (s.taskStatus) rightTags.push(chipOutline(TASK_STATUS_LABEL[s.taskStatus], TASK_STATUS_COLOR[s.taskStatus]));
    const dueHtml = s.due
      ? `<span style="font-size:11px;font-weight:600;color:${!complete && isExportOverdue(s.due) ? C.accent700 : C.n700};white-space:nowrap">${fmtDateShort(s.due)}</span>`
      : "";
    const showNotes = !!s.notes && !complete;
    const hasExtras = !!nextTag || rightTags.length > 0 || !!dueHtml || showNotes;
    const av = assigneeAvatar(contactPool, s.assignee, s.who);
    const ownerLabel = av.ini || s.who || "";
    const checkbox = complete
      ? `<span style="width:14px;height:14px;background:${C.text};display:flex;align-items:center;justify-content:center;margin-top:3px;color:${C.bg};font-size:9px;font-weight:800">&#10003;</span>`
      : `<span style="width:14px;height:14px;border:2px solid ${C.n500};display:block;margin-top:3px"></span>`;
    return `
        <div style="display:grid;grid-template-columns:16px 1fr auto;gap:12px;align-items:start;padding:10px 0;border-top:1px solid ${C.divider}">
          ${checkbox}
          <div>
            <div style="display:flex;align-items:center;flex-wrap:wrap;gap:8px">
              <span style="font-size:15px;font-weight:${hasExtras ? 600 : 400};line-height:1.35${complete ? `;color:${C.n500}` : ""}">${esc(s.t)}</span>
              ${nextTag}
            </div>
            ${showNotes ? `<div style="font-size:13px;color:${C.n700};line-height:1.45;margin-top:5px">${esc(s.notes)}</div>` : ""}
          </div>
          <div style="display:flex;align-items:center;gap:10px;margin-top:2px">
            ${rightTags.join("")}
            ${dueHtml}
            ${ownerLabel ? `<span style="font-size:11px;font-weight:800;letter-spacing:.08em;color:${C.n700}">${esc(ownerLabel)}</span>` : ""}
          </div>
        </div>`;
  };

  const phaseBlocks = sortedMilestones.map((m, i) => {
    const total = m.subtasks.length, done = m.subtasks.filter((s) => isSubtaskComplete(s)).length;
    const meta = MILESTONE_STATUS_META[m.status] ?? { label: m.status, accent: false };
    const color = meta.accent ? C.accent700 : C.n600;
    const phaseComplete = m.status === "complete";
    return `
      <details data-v2-phase style="border-top:2px solid ${C.divider};margin-bottom:26px">
        <summary class="v2-phase-summary" style="display:flex;align-items:baseline;gap:12px;background:${C.n200};padding:12px 14px">
          <span style="font-family:${FONT};font-weight:800;font-size:12px;color:${color}">${String(i + 1).padStart(2, "0")}</span>
          <h3 style="font-size:19px;letter-spacing:-0.01em;margin:0;flex:1;color:${phaseComplete ? C.n600 : C.text}">${esc(m.title)}</h3>
          <span style="font-size:12px;color:${C.n700};white-space:nowrap">${dateRangeCopy(m)}</span>
          <span style="font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${C.n700}">${total > 0 ? `${done} / ${total}` : "No tasks"}</span>
          ${phaseComplete ? chipOutline("Completed", RAG.green.text) : ""}
        </summary>
        <div style="padding:0 14px">
          ${m.subtasks.length === 0 ? `<div style="font-size:13px;color:${C.n700};padding:10px 0;border-top:1px solid ${C.divider}">No tasks in this phase.</div>` : sortSubtasksLikeV1(m.subtasks, m.subtaskOrder).map(taskRow).join("")}
        </div>
      </details>`;
  }).join("");

  const taskDetailLeft = `
    <div style="display:flex;align-items:baseline;justify-content:space-between;gap:20px;margin-bottom:4px">
      <h2 style="font-size:26px;letter-spacing:-0.02em;margin:0">Task detail</h2>
      ${phasesTotal > 0 ? `<button type="button" id="v2-phase-toggle-all" class="v2-toggle-btn" onclick="
        var ds=document.querySelectorAll('[data-v2-phase]');
        var anyClosed=false;
        ds.forEach(function(d){ if(!d.open) anyClosed=true; });
        ds.forEach(function(d){ d.open=anyClosed; });
        document.getElementById('v2-phase-toggle-all').textContent=anyClosed?'Collapse all':'Expand all';
      " style="font-family:${FONT};font-weight:800;font-size:11px;letter-spacing:.1em;text-transform:uppercase;padding:6px 10px;border:1px solid ${C.divider};cursor:pointer;flex-shrink:0">Expand all</button>` : ""}
    </div>
    <p style="font-size:13px;color:${C.n700};margin:0 0 24px">${totalSubs > 0 ? `All ${totalSubs} task${totalSubs === 1 ? "" : "s"} by phase, for project stakeholders.` : "No tasks recorded for this project yet."}</p>
    ${phasesTotal === 0 ? `<div style="font-size:13px;color:${C.n700}">No milestones yet.</div>` : phaseBlocks}`;

  // Status log
  const updateTypeChip = (type?: string) => {
    if (type === "executive") return chipFilled("Executive");
    const labels: Record<string, string> = { update: "Update", "heads-up": "Heads up", blocked: "Blocked", win: "Win", "whats-new": "What's new" };
    return chipOutline(labels[type ?? "update"] ?? "Update");
  };
  const renderUpdateRow = (u: (typeof project.updates)[number], withDivider: boolean) => `
        <div style="${withDivider ? `padding-bottom:12px;border-bottom:1px solid ${C.divider};margin-bottom:12px` : ""}">
          <div style="display:flex;align-items:baseline;justify-content:space-between;gap:10px">
            ${updateTypeChip(u.type)}
            <span style="font-size:11px;color:${C.n700}">${esc(u.when)}</span>
          </div>
          <p style="font-size:14px;line-height:1.45;margin:8px 0 0">${linkifyHtml(u.text, esc, `color:${C.accent700};text-decoration:underline`)}</p>
        </div>`;
  const STATUS_LOG_SHOWN = 2;
  const shownUpdates = project.updates.slice(0, STATUS_LOG_SHOWN);
  const olderUpdates = project.updates.slice(STATUS_LOG_SHOWN);
  const statusLogHtml = project.updates.length === 0
    ? `<div style="font-size:13px;color:${C.n700}">No status updates yet.</div>`
    : shownUpdates.map((u, i) => renderUpdateRow(u, i < shownUpdates.length - 1 || olderUpdates.length > 0)).join("")
      + (olderUpdates.length === 0 ? "" : `
        <details style="margin-top:0">
          <summary style="font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${C.accent700}">Show ${olderUpdates.length} older update${olderUpdates.length === 1 ? "" : "s"}</summary>
          <div style="margin-top:12px">${olderUpdates.map((u, i) => renderUpdateRow(u, i < olderUpdates.length - 1)).join("")}</div>
        </details>`);

  // Internal team
  const members = project.members ?? [];
  const teamHtml = members.length === 0
    ? `<div style="font-size:13px;color:${C.n700};padding:8px 0">No team members added.</div>`
    : members.map((mem) => {
        const contact = contacts.find((c) => c.id === mem.contactId);
        if (!contact) return "";
        const isOwner = contact.name === project.owner;
        const avBg = isOwner ? C.text : C.n300;
        const avFg = isOwner ? C.bg : C.text;
        return `
        <div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid ${C.divider}">
          <span style="width:26px;height:26px;background:${avBg};color:${avFg};font-family:${FONT};font-weight:800;font-size:10px;display:flex;align-items:center;justify-content:center;flex-shrink:0">${esc(initialsOf(contact.name))}</span>
          <span style="font-size:14px;font-weight:600;flex:1">${esc(contact.name)}</span>
          ${isOwner ? `<span style="font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${C.n700}">Owner</span>` : mem.role ? `<span style="font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${C.n700}">${esc(mem.role)}</span>` : ""}
        </div>`;
      }).join("");

  // External team
  const externalTeam = project.externalTeam ?? [];
  const externalTeamHtml = externalTeam.length === 0
    ? `<div style="font-size:13px;color:${C.n700};padding:8px 0">No external team members added.</div>`
    : externalTeam.map((mem) => `
        <div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid ${C.divider}">
          <span style="width:26px;height:26px;background:${C.n300};color:${C.text};font-family:${FONT};font-weight:800;font-size:10px;display:flex;align-items:center;justify-content:center;flex-shrink:0">${esc(initialsOf(mem.name))}</span>
          <div style="flex:1;min-width:0">
            <div style="font-size:14px;font-weight:600">${esc(mem.name)}</div>
            ${mem.company ? `<div style="font-size:12px;color:${C.n700};margin-top:1px">${esc(mem.company)}</div>` : ""}
          </div>
          ${mem.role ? `<span style="font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${C.n700}">${esc(mem.role)}</span>` : ""}
        </div>`).join("");

  // Stakeholders
  const stakeholders = project.stakeholders ?? [];
  const stakeholdersHtml = stakeholders.length === 0
    ? `<div style="font-size:13px;color:${C.n700};padding-top:8px">No stakeholders added.</div>`
    : stakeholders.map((s) => `
        <div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid ${C.divider}">
          <span style="font-size:14px;font-weight:600;flex:1">${esc(s.name)}</span>
          ${s.role ? `<span style="font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${C.n700}">${esc(s.role)}</span>` : ""}
        </div>`).join("");

  // Decisions
  const DECISION_STATUS_LABEL: Record<DecisionStatus, string> = { proposed: "Open", decided: "Decided", reversed: "Reversed" };
  const decisions = [...(project.decisions ?? [])].sort((a, b) => b.decidedDate.localeCompare(a.decidedDate));
  const renderDecisionRow = (d: (typeof decisions)[number], withDivider: boolean) => {
    const dialogIdx = decisions.indexOf(d);
    const statusLabel = DECISION_STATUS_LABEL[d.status];
    return `
        <div style="${withDivider ? `padding-bottom:12px;border-bottom:1px solid ${C.divider};margin-bottom:12px` : ""}">
          <div style="display:flex;align-items:baseline;justify-content:space-between;gap:10px">
            <span style="font-size:10px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${C.accent700}">${d.owner ? `${statusLabel} · ${esc(d.owner)}` : statusLabel}</span>
            <span style="font-size:11px;color:${C.n700}">${esc(d.decidedDate)}</span>
          </div>
          <button type="button" onclick="document.getElementById('v2-decision-${dialogIdx}').showModal()" style="display:block;width:100%;background:none;border:none;padding:0;font-family:${FONT};font-size:14px;font-weight:600;line-height:1.4;color:${C.accent700};cursor:pointer;text-align:left;margin-top:6px">${esc(d.title)}</button>
          ${d.description ? `<div style="font-size:13px;color:${C.n700};margin-top:3px">${esc(d.description)}</div>` : ""}
        </div>`;
  };
  const DECISIONS_SHOWN = 3;
  const shownDecisions = decisions.slice(0, DECISIONS_SHOWN);
  const olderDecisions = decisions.slice(DECISIONS_SHOWN);
  const decisionsHtml = decisions.length === 0
    ? `<div style="font-size:13px;color:${C.n700}">No decisions logged.</div>`
    : shownDecisions.map((d, i) => renderDecisionRow(d, i < shownDecisions.length - 1 || olderDecisions.length > 0)).join("")
      + (olderDecisions.length === 0 ? "" : `
        <details style="margin-top:0">
          <summary style="font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${C.accent700}">Show ${olderDecisions.length} older decision${olderDecisions.length === 1 ? "" : "s"}</summary>
          <div style="margin-top:12px">${olderDecisions.map((d, i) => renderDecisionRow(d, i < olderDecisions.length - 1)).join("")}</div>
        </details>`);
  const decisionDialogsHtml = decisions.map((d, i) => `
      <dialog id="v2-decision-${i}" class="v2-dialog">
        <div style="padding:24px">
          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:16px">
            <h3 style="font-size:18px;letter-spacing:-0.01em;margin:0;line-height:1.35">${esc(d.title)}</h3>
            <button type="button" onclick="this.closest('dialog').close()" class="v2-toggle-btn" style="font-family:${FONT};font-weight:800;font-size:11px;letter-spacing:.1em;text-transform:uppercase;padding:6px 10px;border:1px solid ${C.divider};cursor:pointer;flex-shrink:0">Close</button>
          </div>
          <div style="display:flex;align-items:center;gap:10px;margin-top:10px">
            <span style="font-size:11px;color:${C.n700};text-transform:capitalize">${esc(d.status)}</span>
          </div>
          <div class="v2-meta-row" style="display:grid;grid-template-columns:repeat(2,1fr);gap:12px;margin-top:16px;padding-top:16px;border-top:2px solid ${C.divider}">
            <div>
              <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600}">Owner</div>
              <div style="font-size:14px;margin-top:2px">${d.owner ? esc(d.owner) : "—"}</div>
            </div>
            <div>
              <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600}">Decided</div>
              <div style="font-size:14px;margin-top:2px">${fmtDateLong(d.decidedDate)}</div>
            </div>
          </div>
          ${d.description ? `
          <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600};border-top:2px solid ${C.divider};margin-top:16px;padding-top:12px;margin-bottom:4px">Description</div>
          <div style="font-size:13px;color:${C.n700};line-height:1.5">${esc(d.description)}</div>` : ""}
        </div>
      </dialog>`).join("");

  // Risk register
  const SEV_TEXT_COLOR: Record<string, string> = {
    critical: C.accent700,
    high: C.accent700,
    medium: RAG.amber.text,
    low: C.n700,
  };
  const risks = project.risks ?? [];
  const renderRiskRow = (r: (typeof risks)[number], withDivider: boolean) => {
    const sev = SEV_MATRIX[r.probability]?.[r.impact] ?? "low";
    const dialogIdx = risks.indexOf(r);
    return `
        <div style="${withDivider ? `padding-bottom:12px;border-bottom:1px solid ${C.divider};margin-bottom:12px` : ""}">
          <div style="display:flex;align-items:baseline;justify-content:space-between;gap:10px">
            ${chipOutline(sev, SEV_TEXT_COLOR[sev])}
            <span style="font-size:11px;color:${C.n700};text-transform:capitalize">${esc(r.status)}</span>
          </div>
          <button type="button" onclick="document.getElementById('v2-risk-${dialogIdx}').showModal()" style="display:block;width:100%;background:none;border:none;padding:0;font-family:${FONT};font-size:14px;line-height:1.4;color:${C.accent700};cursor:pointer;text-align:left;margin-top:6px">${esc(r.description)}</button>
          ${r.mitigation ? `<div style="font-size:13px;color:${C.n700};margin-top:3px">${esc(r.mitigation)}</div>` : ""}
        </div>`;
  };
  const RISKS_SHOWN = 2;
  const shownRisks = risks.slice(0, RISKS_SHOWN);
  const moreRisks = risks.slice(RISKS_SHOWN);
  const risksHtml = risks.length === 0
    ? `<div style="font-size:13px;color:${C.n700}">No risks logged.</div>`
    : shownRisks.map((r, i) => renderRiskRow(r, i < shownRisks.length - 1 || moreRisks.length > 0)).join("")
      + (moreRisks.length === 0 ? "" : `
        <details style="margin-top:0">
          <summary style="font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${C.accent700}">Show ${moreRisks.length} more risk${moreRisks.length === 1 ? "" : "s"}</summary>
          <div style="margin-top:12px">${moreRisks.map((r, i) => renderRiskRow(r, i < moreRisks.length - 1)).join("")}</div>
        </details>`);
  const riskDialogsHtml = risks.map((r, i) => {
    const sev = SEV_MATRIX[r.probability]?.[r.impact] ?? "low";
    return `
      <dialog id="v2-risk-${i}" class="v2-dialog">
        <div style="padding:24px">
          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:16px">
            <h3 style="font-size:18px;letter-spacing:-0.01em;margin:0;line-height:1.35">${esc(r.description)}</h3>
            <button type="button" onclick="this.closest('dialog').close()" class="v2-toggle-btn" style="font-family:${FONT};font-weight:800;font-size:11px;letter-spacing:.1em;text-transform:uppercase;padding:6px 10px;border:1px solid ${C.divider};cursor:pointer;flex-shrink:0">Close</button>
          </div>
          <div style="display:flex;align-items:center;gap:10px;margin-top:10px">
            ${chipOutline(sev, SEV_TEXT_COLOR[sev])}
            <span style="font-size:11px;color:${C.n700};text-transform:capitalize">${esc(r.status)}</span>
          </div>
          <div class="v2-meta-row" style="display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-top:16px;padding-top:16px;border-top:2px solid ${C.divider}">
            <div>
              <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600}">Category</div>
              <div style="font-size:14px;margin-top:2px">${esc(r.category)}</div>
            </div>
            <div>
              <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600}">Owner</div>
              <div style="font-size:14px;margin-top:2px">${r.owner ? esc(r.owner) : "—"}</div>
            </div>
            <div>
              <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600}">Probability</div>
              <div style="font-size:14px;margin-top:2px;text-transform:capitalize">${esc(r.probability)}</div>
            </div>
            <div>
              <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600}">Impact</div>
              <div style="font-size:14px;margin-top:2px;text-transform:capitalize">${esc(r.impact)}</div>
            </div>
          </div>
          ${r.mitigation ? `
          <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600};border-top:2px solid ${C.divider};margin-top:16px;padding-top:12px;margin-bottom:4px">Mitigation</div>
          <div style="font-size:13px;color:${C.n700};line-height:1.5">${esc(r.mitigation)}</div>` : ""}
        </div>
      </dialog>`;
  }).join("");

  // Issues
  const issues = project.issues ?? [];
  const renderIssueRow = (iss: (typeof issues)[number], withDivider: boolean) => {
    const dialogIdx = issues.indexOf(iss);
    return `
        <div style="${withDivider ? `padding-bottom:12px;border-bottom:1px solid ${C.divider};margin-bottom:12px` : ""}">
          <div style="display:flex;align-items:baseline;justify-content:space-between;gap:10px">
            ${chipOutline(iss.severity, SEV_TEXT_COLOR[iss.severity])}
            <span style="font-size:11px;color:${C.n700};text-transform:capitalize">${esc(iss.status)}</span>
          </div>
          <button type="button" onclick="document.getElementById('v2-issue-${dialogIdx}').showModal()" style="display:block;width:100%;background:none;border:none;padding:0;font-family:${FONT};font-size:14px;font-weight:600;line-height:1.4;color:${C.accent700};cursor:pointer;text-align:left;margin-top:6px">${esc(iss.title)}</button>
          ${iss.description ? `<div style="font-size:13px;color:${C.n700};margin-top:3px">${esc(iss.description)}</div>` : ""}
          ${iss.resolution ? `<div style="font-size:13px;color:${C.n700};margin-top:3px">${esc(iss.resolution)}</div>` : ""}
        </div>`;
  };
  const ISSUES_SHOWN = 2;
  const shownIssues = issues.slice(0, ISSUES_SHOWN);
  const moreIssues = issues.slice(ISSUES_SHOWN);
  const issuesHtml = issues.length === 0
    ? `<div style="font-size:13px;color:${C.n700}">No issues logged.</div>`
    : shownIssues.map((iss, i) => renderIssueRow(iss, i < shownIssues.length - 1 || moreIssues.length > 0)).join("")
      + (moreIssues.length === 0 ? "" : `
        <details style="margin-top:0">
          <summary style="font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${C.accent700}">Show ${moreIssues.length} more issue${moreIssues.length === 1 ? "" : "s"}</summary>
          <div style="margin-top:12px">${moreIssues.map((iss, i) => renderIssueRow(iss, i < moreIssues.length - 1)).join("")}</div>
        </details>`);
  const issueDialogsHtml = issues.map((iss, i) => `
      <dialog id="v2-issue-${i}" class="v2-dialog">
        <div style="padding:24px">
          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:16px">
            <h3 style="font-size:18px;letter-spacing:-0.01em;margin:0;line-height:1.35">${esc(iss.title)}</h3>
            <button type="button" onclick="this.closest('dialog').close()" class="v2-toggle-btn" style="font-family:${FONT};font-weight:800;font-size:11px;letter-spacing:.1em;text-transform:uppercase;padding:6px 10px;border:1px solid ${C.divider};cursor:pointer;flex-shrink:0">Close</button>
          </div>
          <div style="display:flex;align-items:center;gap:10px;margin-top:10px">
            ${chipOutline(iss.severity, SEV_TEXT_COLOR[iss.severity])}
            <span style="font-size:11px;color:${C.n700};text-transform:capitalize">${esc(iss.status)}</span>
          </div>
          <div class="v2-meta-row" style="display:grid;grid-template-columns:repeat(2,1fr);gap:12px;margin-top:16px;padding-top:16px;border-top:2px solid ${C.divider}">
            <div>
              <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600}">Owner</div>
              <div style="font-size:14px;margin-top:2px">${iss.owner ? esc(iss.owner) : "—"}</div>
            </div>
            <div>
              <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600}">Reported</div>
              <div style="font-size:14px;margin-top:2px">${fmtDateLong(iss.reportedDate)}</div>
            </div>
          </div>
          ${iss.description ? `
          <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600};border-top:2px solid ${C.divider};margin-top:16px;padding-top:12px;margin-bottom:4px">Description</div>
          <div style="font-size:13px;color:${C.n700};line-height:1.5">${esc(iss.description)}</div>` : ""}
          ${iss.resolution ? `
          <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600};border-top:2px solid ${C.divider};margin-top:16px;padding-top:12px;margin-bottom:4px">Resolution</div>
          <div style="font-size:13px;color:${C.n700};line-height:1.5">${esc(iss.resolution)}</div>` : ""}
        </div>
      </dialog>`).join("");

  // Resources
  const resourcesList = project.resources ?? [];
  const resourcesHtml = resourcesList.length === 0
    ? `<div style="font-size:13px;color:${C.n700}">No resources added.</div>`
    : resourcesList.map((r, i) => `
        <div style="padding:7px 0;${i < resourcesList.length - 1 ? `border-bottom:1px solid ${C.divider}` : ""}">
          <a href="${esc(safeHref(r.url))}" target="_blank" rel="noopener noreferrer" style="font-size:14px;font-weight:600;color:${C.accent700}">${esc(r.label)}</a>
        </div>`).join("");

  // Meetings — same newest-first sort as v1's Meeting Agendas section. The register only lists
  // meeting name + date; clicking the name opens a <dialog> pop-up with the full agenda and notes.
  const sortedAgendas = [...(project.agendas ?? [])].sort((a, b) => {
    const da = toDateInputValue(a.date), db = toDateInputValue(b.date);
    if (!da && !db) return 0;
    if (!da) return 1;
    if (!db) return -1;
    return db.localeCompare(da);
  });
  const meetingDialogsHtml = sortedAgendas.map((ag, i) => {
    const attendeeNames = ag.attendees
      .map((att) => findProjectContact(contactPool, att)?.name)
      .filter((n): n is string => !!n);
    const itemsHtml = ag.items.length === 0
      ? `<div style="font-size:13px;color:${C.n700}">No agenda items.</div>`
      : ag.items.map((it) => `
        <div style="padding:8px 0;border-top:1px solid ${C.divider}">
          <div style="font-size:14px;font-weight:600">${esc(it.text)}</div>
          ${it.detail ? `<div style="font-size:13px;color:${C.n700};margin-top:2px">${esc(it.detail)}</div>` : ""}
        </div>`).join("");
    return `
      <dialog id="v2-meeting-${i}" class="v2-dialog">
        <div style="padding:24px">
          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:16px">
            <h3 style="font-size:20px;letter-spacing:-0.01em;margin:0;line-height:1.3">${esc(ag.title)}</h3>
            <button type="button" onclick="this.closest('dialog').close()" class="v2-toggle-btn" style="font-family:${FONT};font-weight:800;font-size:11px;letter-spacing:.1em;text-transform:uppercase;padding:6px 10px;border:1px solid ${C.divider};cursor:pointer;flex-shrink:0">Close</button>
          </div>
          ${ag.date ? `<div style="font-size:12px;color:${C.n700};margin-top:4px">${fmtDateLong(ag.date)}</div>` : ""}
          ${attendeeNames.length > 0 ? `<div style="font-size:13px;color:${C.n700};margin-top:8px">${attendeeNames.map((n) => esc(n)).join(", ")}</div>` : ""}
          <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600};border-top:2px solid ${C.divider};margin-top:16px;padding-top:12px;margin-bottom:4px">Agenda</div>
          ${itemsHtml}
          ${ag.notes ? `
          <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600};border-top:2px solid ${C.divider};margin-top:16px;padding-top:12px;margin-bottom:4px">Notes</div>
          <div style="font-size:13px;color:${C.n700};line-height:1.5">${mdText(ag.notes)}</div>` : ""}
        </div>
      </dialog>`;
  }).join("");
  const meetingsHtml = sortedAgendas.length === 0
    ? `<div style="font-size:13px;color:${C.n700}">No meetings logged.</div>`
    : sortedAgendas.map((ag, i) => `
        <div style="display:flex;align-items:baseline;justify-content:space-between;gap:10px;padding:7px 0;border-bottom:1px solid ${C.divider}">
          <button type="button" onclick="document.getElementById('v2-meeting-${i}').showModal()" style="background:none;border:none;padding:0;font-family:${FONT};font-size:14px;font-weight:600;color:${C.accent700};cursor:pointer;text-align:left">${esc(ag.title)}</button>
          ${ag.date ? `<span style="font-size:11px;color:${C.n700};white-space:nowrap">${fmtDateShort(ag.date)}</span>` : ""}
        </div>`).join("");

  // Open registers — one row per right-rail section, each a count that jumps to its section.
  const statusLogCount = project.updates.length;
  const teamCount = members.length;
  const externalTeamCount = externalTeam.length;
  const stakeholdersCount = stakeholders.length;
  const meetingsCount = sortedAgendas.length;
  const decisionsCount = decisions.length;
  const risksCount = project.risks?.length ?? 0;
  const issuesCount = project.issues?.length ?? 0;
  const resourcesCount = resourcesList.length;
  let registerNote = "";
  if (risksCount === 0) {
    const flagged = ([
      ["Timeline", project.timelineRisk],
      ["Budget", project.budgetRisk],
      ["Resourcing", project.resourceRisk],
    ] as [string, "green" | "amber" | "red" | undefined][]).find(([, v]) => v === "amber" || v === "red");
    if (flagged) registerNote = `${flagged[0]} is flagged ${RAG[flagged[1]!].label.toLowerCase()} — no formal risk has been logged for it yet.`;
  }
  // Jump links also force the (now-collapsed-by-default) target section open, so the count
  // always lands somewhere visible rather than on a collapsed summary.
  const jumpLink = (targetId: string, count: number) =>
    `<a href="#${targetId}" onclick="var d=document.getElementById('${targetId}');if(d)d.open=true" style="font-family:${FONT};font-weight:800;color:inherit">${count}</a>`;
  const registerRow = (label: string, targetId: string, count: number) => `
    <div style="display:flex;justify-content:space-between;padding:7px 0;border-bottom:1px solid ${C.divider};font-size:14px">
      <span>${esc(label)}</span>${jumpLink(targetId, count)}
    </div>`;
  const registersHtml = `
    ${businessCaseFilled.length > 0 ? registerRow("Business case fields", "v2-band-businesscase", businessCaseFilled.length) : ""}
    ${registerRow("Status updates", "v2-status-log", statusLogCount)}
    ${registerRow("Team members", "v2-internal-team", teamCount)}
    ${registerRow("External team", "v2-external-team", externalTeamCount)}
    ${registerRow("Stakeholders", "v2-stakeholders", stakeholdersCount)}
    ${registerRow("Meetings logged", "v2-meetings", meetingsCount)}
    ${registerRow("Decisions logged", "v2-decisions", decisionsCount)}
    ${registerRow("Risks logged", "v2-risk-register", risksCount)}
    ${registerRow("Issues logged", "v2-issues", issuesCount)}
    ${registerRow("Resources attached", "v2-resources", resourcesCount)}
    ${registerNote ? `<div style="font-size:13px;color:${C.n700};margin-top:10px;line-height:1.45">${esc(registerNote)}</div>` : ""}`;

  // Business case — a rail register like the others, omitted entirely when no field is filled.
  const businessCaseHtml = businessCaseFilled.map(([label, value]) => `
      <div style="margin-bottom:16px">
        <div style="font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600};margin-bottom:6px">${esc(label)}</div>
        <p style="font-size:14px;line-height:1.55;margin:0;white-space:pre-wrap">${esc(value!.trim())}</p>
      </div>`).join("");

  /** Whole-section accordion — the label is the toggle, shaded like the milestone headers
   *  (same font/style/underline, plus a background tint) so sections don't blend together. */
  const railSection = (label: string, body: string, opts: { marginBottom?: number; defaultOpen?: boolean; id?: string; mailLink?: string } = {}) => {
    const { marginBottom = 28, defaultOpen = false, id, mailLink = "" } = opts;
    return `
      <details data-v2-rail${defaultOpen ? " open" : ""}${id ? ` id="${id}"` : ""} style="margin-bottom:${marginBottom}px">
        <summary style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600};background:${C.n200};border-bottom:2px solid ${C.divider};padding:8px 10px;margin-bottom:12px">
          <span>${esc(label)}</span>
          <span class="v2-rail-chev">&#9656;</span>
        </summary>
        ${mailLink ? `<div style="margin-bottom:12px">${mailLink}</div>` : ""}
        ${body}
      </details>`;
  };

  const railToggleAll = `
    <div style="display:flex;justify-content:flex-end;margin-bottom:14px">
      <button type="button" id="v2-rail-toggle-all" class="v2-toggle-btn" onclick="
        var ds=document.querySelectorAll('[data-v2-rail]');
        var anyClosed=false;
        ds.forEach(function(d){ if(!d.open) anyClosed=true; });
        ds.forEach(function(d){ d.open=anyClosed; });
        document.getElementById('v2-rail-toggle-all').textContent=anyClosed?'Collapse all':'Expand all';
      " style="font-family:${FONT};font-weight:800;font-size:11px;letter-spacing:.1em;text-transform:uppercase;padding:6px 10px;border:1px solid ${C.divider};cursor:pointer;flex-shrink:0">Expand all</button>
    </div>`;

  // Plain-text versions of each rail register, for the "email the PM" pencil in its header.
  const textOrNone = (lines: string[]) => (lines.length ? lines.join("\n") : "(None yet)");
  const statusLogText = textOrNone(project.updates.map((u) => `- ${u.when} [${u.type ?? "update"}]: ${linksAsPlainText(u.text)}`));
  const teamText = textOrNone(members.flatMap((mem) => {
    const c = contacts.find((x) => x.id === mem.contactId);
    return c ? [`- ${c.name}${mem.role ? ` — ${mem.role}` : ""}`] : [];
  }));
  const externalTeamText = textOrNone(externalTeam.map((m) =>
    `- ${m.name}${m.company ? ` (${m.company})` : ""}${m.role ? ` — ${m.role}` : ""}`));
  const stakeholdersText = textOrNone(stakeholders.map((s) => `- ${s.name}${s.role ? ` — ${s.role}` : ""}`));
  const meetingsText = textOrNone(sortedAgendas.map((ag) =>
    `- ${ag.title}${ag.date ? ` (${ag.date})` : ""}${ag.items.length ? `\n${ag.items.map((it) => `    • ${it.text}`).join("\n")}` : ""}`));
  const decisionsText = textOrNone(decisions.map((d) =>
    `- ${d.title} [${DECISION_STATUS_LABEL[d.status]}${d.owner ? `, ${d.owner}` : ""}${d.decidedDate ? `, ${d.decidedDate}` : ""}]${d.description ? `\n    ${d.description}` : ""}`));
  const risksText = textOrNone(risks.map((r) =>
    `- ${r.description} [${SEV_MATRIX[r.probability]?.[r.impact] ?? "low"}, ${r.status}${r.owner ? `, ${r.owner}` : ""}]${r.mitigation ? `\n    Mitigation: ${r.mitigation}` : ""}`));
  const issuesText = textOrNone(issues.map((iss) =>
    `- ${iss.title} [${iss.severity}, ${iss.status}${iss.owner ? `, ${iss.owner}` : ""}]${iss.description ? `\n    ${iss.description}` : ""}${iss.resolution ? `\n    Resolution: ${iss.resolution}` : ""}`));
  const resourcesText = textOrNone(resourcesList.map((r) => `- ${r.label}: ${r.url}`));

  const RAIL_MAIL_TEXT = "Send the PM any changes";
  const detailRight = railToggleAll + [
    railSection("Open registers", registersHtml, { defaultOpen: true }),
    businessCaseFilled.length > 0
      ? railSection("Business case", businessCaseHtml, {
          id: "v2-band-businesscase",
          mailLink: sectionMailLink(
            "Business case",
            businessCaseFilled.map(([label, value]) => `${label}:\n${value!.trim()}`).join("\n\n"),
            "bizcase",
            RAIL_MAIL_TEXT,
          ),
        })
      : "",
    railSection("Status log", statusLogHtml, { id: "v2-status-log", mailLink: sectionMailLink("Status log", statusLogText, "statuslog", RAIL_MAIL_TEXT) }),
    railSection("Internal team", teamHtml, { id: "v2-internal-team", mailLink: sectionMailLink("Internal team", teamText, "team", RAIL_MAIL_TEXT) }),
    railSection("External team", externalTeamHtml, { id: "v2-external-team", mailLink: sectionMailLink("External team", externalTeamText, "extteam", RAIL_MAIL_TEXT) }),
    railSection("Stakeholders", stakeholdersHtml, { id: "v2-stakeholders", mailLink: sectionMailLink("Stakeholders", stakeholdersText, "stakeholders", RAIL_MAIL_TEXT) }),
    railSection("Meetings", meetingsHtml, { id: "v2-meetings", mailLink: sectionMailLink("Meetings", meetingsText, "meetings", RAIL_MAIL_TEXT) }),
    railSection("Decisions", decisionsHtml, { id: "v2-decisions", mailLink: sectionMailLink("Decisions", decisionsText, "decisions", RAIL_MAIL_TEXT) }),
    railSection("Risk register", risksHtml, { id: "v2-risk-register", mailLink: sectionMailLink("Risk register", risksText, "risks", RAIL_MAIL_TEXT) }),
    railSection("Issues", issuesHtml, { id: "v2-issues", mailLink: sectionMailLink("Issues", issuesText, "issues", RAIL_MAIL_TEXT) }),
    railSection("Resources", resourcesHtml, { marginBottom: 0, id: "v2-resources", mailLink: sectionMailLink("Resources", resourcesText, "resources", RAIL_MAIL_TEXT) }),
  ].join("");

  const bandG = `
  <div id="v2-band-g" class="v2-2col v2-band-g" style="border-top:2px solid ${C.divider}">
    <div class="v2-band-g-left" style="padding:32px">${taskDetailLeft}</div>
    <div class="v2-right" style="padding:32px">${detailRight}</div>
  </div>
  ${meetingDialogsHtml}
  ${decisionDialogsHtml}
  ${riskDialogsHtml}
  ${issueDialogsHtml}`;

  /* ── Band H — Footer ──────────────────────────────────────────────────────────────────────── */
  const feedbackHtml = feedbackEmail
    ? `<a href="${esc(safeHref(`mailto:${feedbackEmail}?subject=${encodeURIComponent(`${project.title}: Report feedback`)}`))}" class="v2-feedback-link" style="font-family:${FONT};font-weight:800;font-size:11px;letter-spacing:.1em;text-transform:uppercase;text-decoration:none;color:${C.accent}">Send feedback</a>`
    : "";
  const bandH = `
  <div style="border-top:2px solid ${C.divider};padding:16px 32px;display:flex;align-items:center;justify-content:space-between;gap:20px">
    <span style="font-size:11px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${C.n600}">${esc(project.title)} · Generated ${esc(exportDate)}</span>
    ${feedbackHtml}
  </div>`;

  /* ── Full document ────────────────────────────────────────────────────────────────────────── */
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${esc(project.title)} — Project Dashboard</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;600;800&display=swap">
  <style>
    *,*::before,*::after{box-sizing:border-box}
    body{margin:0;background:${C.bg};color:${C.text};font-family:${FONT};font-size:15px;line-height:1.55}
    h1,h2,h3{font-family:${FONT};font-weight:800;margin:0}
    p{margin:0}
    a{text-decoration:none}
    .v2-toggle-btn{background:transparent;color:${C.text}}
    .v2-toggle-btn.v2-selected{background:${C.accent};color:${C.bg}}
    .v2-toggle-btn:hover:not(.v2-selected){background:rgba(32,30,29,0.1)}
    details>summary{list-style:none;cursor:pointer}
    details>summary::-webkit-details-marker{display:none}
    .v2-rail-chev{display:inline-block;font-size:8px;line-height:1;color:${C.n600};transition:transform .15s;flex-shrink:0}
    details[open]>summary .v2-rail-chev{transform:rotate(90deg)}
    .v2-feedback-link:hover{color:${C.accent700}}
    dialog.v2-dialog{border:2px solid ${C.divider};border-radius:0;padding:0;background:${C.bg};color:${C.text};max-width:560px;width:90vw}
    dialog.v2-dialog::backdrop{background:rgba(32,30,29,.55)}
    :focus-visible{outline:2px solid ${C.accent};outline-offset:2px}
    .v2-2col{display:grid;grid-template-columns:1.85fr 1fr}
    .v2-band-b .v2-right,.v2-band-e .v2-right{border-left:2px solid ${C.divider}}
    .v2-band-g .v2-band-g-left{border-right:2px solid ${C.divider}}
    .v2-metrics{display:grid;grid-template-columns:repeat(var(--cols,4),1fr)}
    .v2-phase-grid{display:grid;grid-template-columns:repeat(4,1fr)}
    @media (max-width: 999px) {
      .v2-2col{grid-template-columns:1fr!important}
      .v2-band-b .v2-right,.v2-band-e .v2-right{border-left:none;border-top:2px solid ${C.divider}}
      .v2-band-g .v2-band-g-left{border-right:none;border-bottom:2px solid ${C.divider}}
      .v2-band-d-right{border-left:none!important;border-top:2px solid rgba(243,242,242,.45);padding-left:0!important;padding-top:24px}
      .v2-metrics{grid-template-columns:repeat(2,1fr)}
      .v2-phase-grid{grid-template-columns:repeat(2,1fr)}
      .v2-meta-row{grid-template-columns:repeat(2,1fr)}
      .v2-h1{font-size:44px!important}
      .v2-poster-stmt{font-size:26px!important}
    }
  </style>
</head>
<body>
<div style="max-width:1320px;margin:0 auto;background:${C.bg}">
  ${bandA}
  ${bandB}
  ${bandC}
  ${bandD}
  ${bandE}
  ${bandF}
  ${bandG}
  ${bandH}
</div>
<script>
  // Executive/Full detail toggle drives the URL hash (#executive / #full-detail), so the two
  // views are separately linkable/bookmarkable and the browser back/forward buttons work.
  function v2SetView(view) {
    var exec = document.getElementById('v2-btn-exec');
    var full = document.getElementById('v2-btn-full');
    var detail = document.getElementById('v2-band-g');
    if (view === 'executive') {
      exec.classList.add('v2-selected'); full.classList.remove('v2-selected');
      detail.style.display = 'none';
    } else {
      full.classList.add('v2-selected'); exec.classList.remove('v2-selected');
      detail.style.display = '';
    }
  }
  if (location.hash.replace('#', '') === 'executive') v2SetView('executive');
  window.addEventListener('hashchange', function () {
    v2SetView(location.hash.replace('#', '') === 'executive' ? 'executive' : 'full-detail');
  });
</script>
</body>
</html>`;

  const blob = new Blob([html], { type: "text/html" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${project.title.toLowerCase().replace(/[^a-z0-9]/g, "")}.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
