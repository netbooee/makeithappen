/**
 * "Export Advanced Status" — a self-contained HTML project report with two views:
 *   - Executive (the default): the latest update as a headline, what is still open, one strip of
 *     numbers, and the phases on a calendar. Meant to be read in about a screen.
 *   - Full detail: a workspace for the project team — a filterable task table plus a tab per register.
 * Same "Modernist" design system as exportHtmlV2.ts ("Export status"), whose tokens and pure
 * helpers it reuses. The layout, markup, and CSS here are its own.
 */
import type { Contact, DecisionStatus, Milestone, Project, Subtask } from "./types";
import { safeHref } from "./safeUrl";
import { PROJECT_TYPE_LABEL, TASK_STATUS_LABEL, parseTimestamp } from "../components/ui";
import { nextActionSubtasks } from "../pages/projects/NextActionsSection";
import { assigneeAvatar, findProjectContact, projectContactPool } from "./projectContacts";
import { linkifyHtml, linksAsPlainText } from "./linkify";
import {
  C, MILESTONE_STATUS_META, RAG, SEV_MATRIX, STATUS_LABEL,
  dateRangeCopy, daysRemaining, esc, fmtDateLong, fmtDateShort, formatBudget, initialsOf,
  isExportOverdue, isSubtaskComplete, mdText, parseExportDate, remainingBudget,
  sortMilestones, sortSubtasksLikeV1, toDateInputValue,
} from "./exportHtmlV2";

const NEXT_ACTIONS_SHOWN = 3;
const WHATS_NEW_SHOWN = 3;
const OPEN_ITEMS_SHOWN = 4;
const MAX_HEADLINE = 170;

const DECISION_STATUS_LABEL: Record<DecisionStatus, string> = { proposed: "Open", decided: "Decided", reversed: "Reversed" };
const UPDATE_TYPE_LABEL: Record<string, string> = {
  update: "Update", "heads-up": "Heads up", blocked: "Blocked", win: "Win", "whats-new": "What's new", executive: "Executive",
};
const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 3, low: 4 };
const DECISION_RANK = 2; // an open decision outranks a medium risk, but not a high one

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/-/g, " ");
const count = (n: number) => `<span class="ct">${n}</span>`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const hasDue = (due: string | undefined) => !!due && due !== "No date" && due !== "Not set";

/** Words whose trailing period does not end a sentence, so the headline isn't cut at "vs." or "Inc.". */
const ABBREVIATION = /(?:^|[\s(])(?:[A-Za-z]|vs|etc|e\.g|i\.e|inc|corp|co|ltd|llc|mr|mrs|ms|dr|jr|sr|st|no|dept|approx|est|[A-Z]\.[A-Z])\.$/i;

/** Splits an update into its first sentence (the headline) and the rest. The headline is empty when the
 *  first sentence is too long to work as one, or when the split would land inside a [label](url) link. */
function splitHeadline(text: string): { headline: string; rest: string } {
  const t = text.trim();
  const breaks = /[.!?](?=\s)|\n/g;
  for (let m = breaks.exec(t); m; m = breaks.exec(t)) {
    const end = m[0] === "\n" ? m.index : m.index + 1;
    const head = t.slice(0, end).trim();
    if (head.length > MAX_HEADLINE) break;
    if (!head || ABBREVIATION.test(head)) continue;
    if (head.split("[").length !== head.split("]").length || head.split("(").length !== head.split(")").length) continue;
    return { headline: head, rest: t.slice(end).trim() };
  }
  return t.length <= MAX_HEADLINE ? { headline: t, rest: "" } : { headline: "", rest: t };
}

/* ── Phase timeline ──────────────────────────────────────────────────────────────────────────── */
const DAY = 86_400_000;
const dayNumber = (d: Date) => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY);

function phaseTimeline(project: Project, milestones: Milestone[]): string {
  const today = new Date();
  const phases = milestones.map((m) => {
    const due = hasDue(m.due) ? parseExportDate(m.due) : null;
    const start = due ? parseExportDate(m.start) : null;
    // A start typed after its due date still draws, as the span between the two.
    return start && due && start > due ? { m, start: due, due: start } : { m, start, due };
  });
  const dates = [...phases.flatMap((p) => [p.start, p.due]), parseExportDate(project.start), parseExportDate(project.due)]
    .filter((d): d is Date => !!d);

  let months = "", grid = "", todayMark = "";
  let pos = (_d: Date) => 0;
  if (dates.length > 0) {
    // Overdue work stretches the calendar to today, so the line shows how late it is.
    if (milestones.some((m) => m.status !== "complete")) {
      const last = new Date(Math.max(...dates.map(Number)));
      if (today > last) dates.push(today);
    }
    const min = new Date(Math.min(...dates.map(Number))), max = new Date(Math.max(...dates.map(Number)));
    const from = new Date(min.getFullYear(), min.getMonth(), 1);
    const to = new Date(max.getFullYear(), max.getMonth() + 1, 1);
    const span = dayNumber(to) - dayNumber(from);
    pos = (d) => ((dayNumber(d) - dayNumber(from)) / span) * 100;

    const total = (to.getFullYear() - from.getFullYear()) * 12 + to.getMonth() - from.getMonth();
    const step = [1, 2, 3, 6, 12].find((s) => total / s <= 12) ?? Math.ceil(total / 12);
    const multiYear = min.getFullYear() !== max.getFullYear();
    for (let i = 0; i < total; i += step) {
      const d = new Date(from.getFullYear(), from.getMonth() + i, 1);
      const newYear = multiYear && (i === 0 || new Date(d.getFullYear(), d.getMonth() - step, 1).getFullYear() !== d.getFullYear());
      const label = d.toLocaleDateString("en-US", { month: "short" }) + (newYear ? ` ${d.getFullYear()}` : "");
      months += `<span style="left:${pos(d).toFixed(2)}%">${label}</span>`;
      if (i > 0) grid += `<i style="left:${pos(d).toFixed(2)}%"></i>`;
    }
    if (today >= from && today < to) {
      const x = pos(today);
      todayMark = `<div class="tl-today" aria-hidden="true"><div></div><div class="track"><u class="${x < 50 ? "r" : ""}" style="left:${x.toFixed(2)}%"><span>${fmtDateShort(toIso(today))}</span></u></div><div></div></div>`;
    }
  }

  const rows = phases.map(({ m, start, due }, i) => {
    const total = m.subtasks.length;
    const done = m.subtasks.filter(isSubtaskComplete).length;
    const complete = m.status === "complete";
    const late = m.status === "active" && isExportOverdue(m.due);
    const fill = complete ? 100 : total > 0 ? Math.round((done / total) * 100) : 0;
    const label = dateRangeCopy(m);
    let mark = "", labelFits = true;
    if (!due) {
      mark = `<em style="left:0">${label}</em>`;
    } else {
      const a = pos(start ?? due), b = pos(due);
      mark = start
        ? `<b class="bar" style="left:${a.toFixed(2)}%;width:${Math.max(b - a, 0.6).toFixed(2)}%"><s style="width:${fill}%"></s></b>`
        : `<b class="dia${complete ? "" : " todo"}" style="left:${b.toFixed(2)}%"></b>`;
      if (b < 70) mark += `<em style="left:calc(${b.toFixed(2)}% + 14px)">${label}</em>`;
      else if (a > 30) mark += `<em style="right:calc(${(100 - a).toFixed(2)}% + 14px)">${label}</em>`;
      else labelFits = false;
    }
    const meta = MILESTONE_STATUS_META[m.status] ?? { label: m.status, accent: false };
    return `
      <div class="tl-row">
        <div class="tl-name"><span class="num">${String(i + 1).padStart(2, "0")}</span><strong>${esc(m.title)}<small${labelFits ? "" : ` class="on"`}>${label}</small></strong></div>
        <div class="track">${grid}${mark}</div>
        <div class="tl-st"><span>${total > 0 ? `${done} / ${plural(total, "task")}` : "No tasks"}</span><span class="${complete ? "ok" : late ? "bad" : ""}">${late ? "Overdue" : esc(meta.label)}</span></div>
      </div>`;
  }).join("");

  return `${months ? `<div class="tl-row tl-head" aria-hidden="true"><div></div><div class="track">${months}</div><div></div></div>` : ""}
    <div class="tl-body">${rows}${todayMark}</div>`;
}

function toIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/* ══════════════════════════════════════════════════════════════════════════════════════════════
   Report
   ══════════════════════════════════════════════════════════════════════════════════════════════ */
export function buildAdvancedStatusHtml(project: Project, contacts: Contact[], feedbackEmail = "", workspaceLabel = ""): string {
  const exportDate = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  const milestones = sortMilestones(project.milestones, project.milestoneOrder);
  const allTasks = milestones.flatMap((m) => m.subtasks);
  const totalTasks = allTasks.length;
  const doneTasks = allTasks.filter(isSubtaskComplete).length;
  const pct = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0;
  const phasesOpen = milestones.filter((m) => m.status !== "complete").length;
  const pool = projectContactPool(project, contacts);
  const rag = project.risk ? RAG[project.risk] : null;

  /* ── "Email the PM" links ─────────────────────────────────────────────────────────────────── */
  // Shown only when a project manager with an email is tagged on the Internal team.
  const pm = project.projectManagerContactId ? contacts.find((c) => c.id === project.projectManagerContactId) : undefined;
  const mailLink = (section: string, text: string): string => {
    if (!pm?.email) return "";
    const intro = "Edit the section below to provide an update to the project manager.\n\n---\n\n";
    const mailto = (body: string) =>
      `mailto:${pm.email}?subject=${encodeURIComponent(`${project.title} — ${section}`)}&body=${encodeURIComponent(intro + body)}`;
    // Outlook Classic drops mailto: URLs past ~2,000 characters, so long sections are trimmed in the
    // email. The click also copies the full text (data-copy), which covers browsers with no mail app.
    let href = mailto(text);
    for (let keep = text.length; href.length > 1900 && keep > 0;) {
      keep = Math.floor(keep * 0.85);
      // Array.from keeps emoji whole: encodeURIComponent throws on half a surrogate pair.
      href = mailto(`${Array.from(text).slice(0, keep).join("")}\n\n…(trimmed — the full section was copied to your clipboard; paste it here)`);
    }
    return `<a class="pm" href="${esc(safeHref(href))}" data-copy="${esc(intro + text)}" title="Email this section to ${esc(pm.name)} (also copies the text)">Send the PM any changes</a>`;
  };
  const lines = (l: string[]) => (l.length ? l.join("\n") : "(None yet)");

  /* ── Pop-ups ──────────────────────────────────────────────────────────────────────────────── */
  const dialogs: string[] = [];
  const dialog = (id: string, title: string, facts: [string, string][], blocks: [string, string][]): string => {
    const shownFacts = facts.filter(([, v]) => v);
    dialogs.push(`
    <dialog id="${id}" aria-labelledby="${id}-t">
      <div class="dh"><h3 id="${id}-t">${esc(title)}</h3><button type="button" data-close>Close</button></div>
      ${shownFacts.length ? `<dl class="facts">${shownFacts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>` : ""}
      ${blocks.filter(([, v]) => v).map(([k, v]) => `<h4>${k}</h4><div class="db">${v}</div>`).join("")}
    </dialog>`);
    return id;
  };

  /* ── Registers: decisions, risks, issues ──────────────────────────────────────────────────── */
  interface RegisterItem { dlg: string; title: string; open: boolean; rank: number; kind: string; state: string; tags: string[]; briefTags: string[]; body: string[] }

  const decisions: RegisterItem[] = [...(project.decisions ?? [])]
    .sort((a, b) => b.decidedDate.localeCompare(a.decidedDate))
    .map((d, i) => {
      const date = fmtDateLong(d.decidedDate);
      const state = DECISION_STATUS_LABEL[d.status];
      const tags = [esc(d.owner), date].filter(Boolean);
      return {
        dlg: dialog(`decision-${i}`, d.title, [["Status", state], ["Owner", esc(d.owner)], [d.status === "proposed" ? "Raised" : "Decided", date]], [["Description", esc(d.description)]]),
        title: d.title, open: d.status === "proposed", rank: DECISION_RANK, kind: "Decision", state, tags, briefTags: tags,
        body: [d.description ?? ""],
      };
    });
  const risks: RegisterItem[] = (project.risks ?? []).map((r, i) => {
    const sev = SEV_MATRIX[r.probability]?.[r.impact] ?? "low";
    return {
      dlg: dialog(`risk-${i}`, r.description,
        [["Severity", cap(sev)], ["Status", cap(r.status)], ["Owner", esc(r.owner)], ["Category", esc(r.category)], ["Probability", cap(r.probability)], ["Impact", cap(r.impact)]],
        [["Mitigation", esc(r.mitigation)]]),
      title: r.description, open: r.status === "open", rank: SEVERITY_RANK[sev], kind: "Risk", state: cap(r.status),
      tags: [cap(sev), esc(r.owner)].filter(Boolean), briefTags: [cap(sev), esc(r.owner)].filter(Boolean), body: [r.mitigation ?? ""],
    };
  });
  const issues: RegisterItem[] = (project.issues ?? []).map((iss, i) => ({
    dlg: dialog(`issue-${i}`, iss.title,
      [["Severity", cap(iss.severity)], ["Status", cap(iss.status)], ["Owner", esc(iss.owner)], ["Reported", fmtDateLong(iss.reportedDate)]],
      [["Description", esc(iss.description)], ["Resolution", esc(iss.resolution)]]),
    title: iss.title, open: iss.status !== "resolved", rank: SEVERITY_RANK[iss.severity] ?? 4, kind: "Issue", state: cap(iss.status),
    tags: [cap(iss.severity), esc(iss.owner)].filter(Boolean), briefTags: [cap(iss.severity), esc(iss.owner)].filter(Boolean),
    body: [iss.description ?? "", iss.resolution ?? ""],
  }));

  const itemButton = (x: RegisterItem) => `<button class="lk" type="button" data-dlg="${x.dlg}">${esc(x.title)}</button>`;
  const tagRow = (first: string, open: boolean, rest: string[]) =>
    `<div class="tags"><span class="${open ? "open" : ""}">${first}</span>${rest.map((t) => `<span>${t}</span>`).join("")}</div>`;
  const register = (title: string, items: RegisterItem[], empty: string, mail: string) => `
      <section><h3>${title} ${count(items.length)}</h3>${mail}
        ${items.length === 0 ? `<p class="none">${empty}</p>` : `<ul class="reg">${[...items].sort((a, b) => Number(b.open) - Number(a.open)).map((x) =>
          `<li>${tagRow(x.state, x.open, x.tags)}${itemButton(x)}${x.body.filter(Boolean).map((b) => `<p>${esc(b)}</p>`).join("")}</li>`).join("")}</ul>`}
      </section>`;
  const registerText = (items: RegisterItem[]) => lines(items.map((x) => `- ${x.title} [${x.state}]${x.body.filter(Boolean).map((b) => `\n    ${b}`).join("")}`));

  /* ── Executive view: brief ────────────────────────────────────────────────────────────────── */
  const newestFirst = (type: string) => project.updates
    .filter((u) => u.type === type)
    .sort((a, b) => parseTimestamp(b.when) - parseTimestamp(a.when));
  const update = newestFirst("executive")[0];
  const whatsNew = newestFirst("whats-new");
  const nextUp = project.nextActionsAiSummary?.trim() ?? "";
  const nextRows = nextActionSubtasks(project);
  const link = (t: string) => linkifyHtml(t, esc);

  const taskOwner = (s: Subtask) => {
    const av = assigneeAvatar(pool, s.assignee, s.who);
    const name = av.title ?? "";
    return { name, ini: findProjectContact(pool, s.assignee)?.ini ?? (name.length <= 3 ? name : initialsOf(name)) };
  };

  const updateHtml = (() => {
    if (!update) return "";
    const { headline, rest } = splitHeadline(update.text);
    return `<h2 class="lb">Executive update · ${esc(update.when)}</h2>
        ${headline ? `<p class="lead">${link(headline)}</p>` : ""}
        ${rest ? `<p class="rest">${link(rest)}</p>` : ""}${mailLink("Executive update", linksAsPlainText(update.text))}`;
  })();
  const nextHtml = !nextUp && nextRows.length === 0 ? "" : `
        <h2 class="lb nx">Coming up next</h2>
        ${nextUp ? `<p class="next">${esc(nextUp)}</p>${mailLink("Coming up next", nextUp)}` : ""}
        ${nextRows.length > 0 ? `<ul class="acts">${nextRows.slice(0, NEXT_ACTIONS_SHOWN).map(({ subtask: s }) =>
          `<li><strong>${esc(s.t)}</strong><span>${[esc(taskOwner(s).name), fmtDateShort(s.due)].filter(Boolean).join(" · ")}</span></li>`).join("")}</ul>` : ""}
        ${nextRows.length > NEXT_ACTIONS_SHOWN ? `<a href="#tasks" data-status="next">See all ${nextRows.length} next actions</a>` : ""}`;
  const briefMain = updateHtml || nextHtml ? updateHtml + nextHtml : `<p class="none">No executive update yet.</p>`;

  const openItems = [...decisions, ...risks, ...issues].filter((x) => x.open).sort((a, b) => a.rank - b.rank);
  const openHtml = `<h2 class="lb">Still open ${count(openItems.length)}</h2>
        ${openItems.length === 0 ? `<p class="none">No open decisions, risks or issues.</p>` : `<ul class="reg">${openItems.slice(0, OPEN_ITEMS_SHOWN).map((x) =>
          `<li>${tagRow(x.kind, true, x.briefTags)}${itemButton(x)}</li>`).join("")}</ul>`}
        ${openItems.length > OPEN_ITEMS_SHOWN ? `<a href="#decisions">See all ${openItems.length} open items</a>` : ""}`;
  const whatsNewHtml = whatsNew.length === 0 ? "" : `
        <h2 class="lb nx">What's new and exciting</h2>
        <ul class="reg">${whatsNew.slice(0, WHATS_NEW_SHOWN).map((u) => `<li><div class="tags"><span>${esc(u.when)}</span></div><div class="wn">${link(u.text)}</div></li>`).join("")}</ul>
        ${whatsNew.length > WHATS_NEW_SHOWN ? `<a href="#log">See ${whatsNew.length - WHATS_NEW_SHOWN} more in the status log</a>` : ""}`;

  /* ── Number strip (both views) ────────────────────────────────────────────────────────────── */
  const activeIdx = milestones.findIndex((m) => m.status !== "complete");
  const scheduleHtml = (() => {
    if (milestones.length === 0) return `<div class="big">No phases yet</div>`;
    const m = milestones[activeIdx >= 0 ? activeIdx : milestones.length - 1];
    return `<div class="big">${activeIdx >= 0 ? `Phase ${activeIdx + 1} of ${milestones.length}` : "All phases complete"}</div>
        <p>${esc(m.title)}${hasDue(m.due) ? ` closes ${esc(m.due)}` : ": dates to be set"}</p>`;
  })();
  const budgetHtml = !project.budget ? "" : (() => {
    const left = remainingBudget(project.budget, project.budgetSpent);
    return `<div><h2 class="lb">Budget</h2><div class="big">${formatBudget(project.budget)} allocated</div>
        <dl><div><dt>Approved</dt><dd>${formatBudget(project.budget)}</dd></div><div><dt>Spent</dt><dd>${formatBudget(project.budgetSpent)}</dd></div><div><dt>Remaining</dt><dd class="${left.negative ? "bad" : ""}">${left.fmt}</dd></div></dl></div>`;
  })();
  const riskRows = ([["Timeline", project.timelineRisk], ["Budget", project.budgetRisk], ["Resourcing", project.resourceRisk]] as const)
    .flatMap(([label, v]) => (v ? [`<li><i style="background:${RAG[v].swatch}"></i>${label}<b style="color:${RAG[v].text}">${RAG[v].label}</b></li>`] : []));
  const kpiHtml = `
  <section class="kpi${budgetHtml ? "" : " k3"}" aria-label="Key numbers">
    <div><h2 class="lb">Completion</h2><div class="big">${pct}%</div><p>${doneTasks} of ${plural(totalTasks, "task")} complete<br>${phasesOpen} of ${plural(milestones.length, "phase")} open</p></div>
    <div><h2 class="lb">Schedule</h2>${scheduleHtml}${project.timelineNote ? `<p>${esc(project.timelineNote)}</p>` : ""}</div>
    ${budgetHtml}
    <div><h2 class="lb">Risk breakdown</h2>${riskRows.length ? `<ul class="rag">${riskRows.join("")}</ul>` : `<p>Not tracked.</p>`}${project.riskNote ? `<p>${esc(project.riskNote)}</p>` : ""}</div>
  </section>`;

  /* ── Full detail: task table ──────────────────────────────────────────────────────────────── */
  const owners = new Set<string>();
  let anyUnassigned = false;
  const taskRow = (s: Subtask): string => {
    const complete = isSubtaskComplete(s);
    const canceled = !complete && s.taskStatus === "canceled";
    const late = !complete && !canceled && !!s.due && isExportOverdue(s.due);
    const next = !!s.next && !s.done;
    const { name, ini } = taskOwner(s);
    if (name) owners.add(name); else anyUnassigned = true;
    const state = complete ? "Complete" : s.taskStatus ? TASK_STATUS_LABEL[s.taskStatus] : "Open";
    const flags = [complete ? "complete" : canceled ? "canceled" : "open", late ? "late" : "", next ? "next" : ""].filter(Boolean).join(" ");
    const due = fmtDateShort(s.due);
    return `<tr data-who="${esc(name)}" data-st="${flags}"><td><div class="tk"><span class="ck${complete ? " on" : ""}" aria-hidden="true">${complete ? "✓" : ""}</span><div><span class="tn">${esc(s.t)}</span>${next ? `<span class="nt">Next</span>` : ""}${s.notes && !complete ? `<p>${esc(s.notes)}</p>` : ""}</div></div></td>`
      + `<td>${name ? `<span class="av">${esc(ini)}</span>${esc(name)}` : `<span class="mut">Unassigned</span>`}</td>`
      + `<td class="${late ? "bad" : ""}">${due ? `${due}${late ? " (overdue)" : ""}` : `<span class="mut">No date</span>`}</td>`
      + `<td class="${complete ? "ok" : s.taskStatus === "blocked" ? "bad" : ""}">${state}</td></tr>`;
  };
  const taskGroups = milestones.map((m, i) => {
    const done = m.subtasks.filter(isSubtaskComplete).length;
    const rows = m.subtasks.length === 0
      ? `<tr class="empty"><td colspan="4" class="mut">No tasks in this phase.</td></tr>`
      : sortSubtasksLikeV1(m.subtasks, m.subtaskOrder).map(taskRow).join("");
    return `<tbody data-phase><tr class="ph"><th colspan="4" scope="colgroup"><button type="button" aria-expanded="true"><i class="chev" aria-hidden="true"></i><span class="num">${String(i + 1).padStart(2, "0")}</span>${esc(m.title)}<span class="phm">${dateRangeCopy(m)}</span><span class="phc">${m.subtasks.length > 0 ? `${done} / ${m.subtasks.length}` : "0"}</span></button></th></tr>${rows}</tbody>`;
  }).join("");
  const ownerOptions = [...owners].sort((a, b) => a.localeCompare(b)).map((n) => `<option value="=${esc(n)}">${esc(n)}</option>`).join("")
    + (anyUnassigned ? `<option value="=">Unassigned</option>` : "");
  const tasksPanel = totalTasks === 0 ? `<p class="none">No tasks recorded for this project yet.</p>` : `
      <div class="tools">
        <label>Search<input id="q" type="search" placeholder="Task name"></label>
        <label>Assignee<select id="who"><option value="">Everyone</option>${ownerOptions}</select></label>
        <label>Status<select id="st"><option value="">All</option><option value="open">Open</option><option value="next">Next actions</option><option value="late">Overdue</option><option value="complete">Complete</option></select></label>
        <span id="n" role="status">${plural(totalTasks, "task")}</span><button type="button" id="ex">Collapse all</button>
      </div>
      <div class="scroll"><table><colgroup><col><col class="c2"><col class="c3"><col class="c4"></colgroup>
        <thead><tr><th scope="col">Task</th><th scope="col">Assignee</th><th scope="col">Due</th><th scope="col">Status</th></tr></thead>${taskGroups}</table></div>
      <p id="none" class="none" hidden>No tasks match these filters.</p>`;

  /* ── Full detail: the other tabs ──────────────────────────────────────────────────────────── */
  const members = (project.members ?? []).flatMap((mem) => {
    const c = contacts.find((x) => x.id === mem.contactId);
    return c ? [{ name: c.name, org: "", role: c.name === project.owner ? "Owner" : mem.role }] : [];
  });
  const external = (project.externalTeam ?? []).map((m) => ({ name: m.name, org: m.company, role: m.role }));
  const stakeholders = (project.stakeholders ?? []).map((s) => ({ name: s.name, org: "", role: s.role ?? "" }));
  type Person = (typeof members)[number];
  const peopleList = (title: string, people: Person[], empty: string) => `
      <section><h3>${title} ${count(people.length)}</h3>${mailLink(title, lines(people.map((p) => `- ${p.name}${p.org ? ` (${p.org})` : ""}${p.role ? ` — ${p.role}` : ""}`)))}
        ${people.length === 0 ? `<p class="none">${empty}</p>` : `<ul class="ppl">${people.map((p) =>
          `<li><span class="av">${esc(initialsOf(p.name))}</span><span>${esc(p.name)}${p.org ? `<small>${esc(p.org)}</small>` : ""}</span><span class="mut">${esc(p.role)}</span></li>`).join("")}</ul>`}
      </section>`;

  const agendas = [...(project.agendas ?? [])].sort((a, b) => toDateInputValue(b.date).localeCompare(toDateInputValue(a.date)));
  const meetingsHtml = agendas.map((ag, i) => {
    const attendees = ag.attendees.flatMap((a) => findProjectContact(pool, a)?.name ?? []);
    const id = dialog(`meeting-${i}`, ag.title, [["Date", fmtDateLong(ag.date)], ["Attendees", attendees.map(esc).join(", ")]], [
      ["Agenda", ag.items.length ? `<ul class="reg">${ag.items.map((it) => `<li><strong>${esc(it.text)}</strong>${it.detail ? `<p>${esc(it.detail)}</p>` : ""}</li>`).join("")}</ul>` : "No agenda items."],
      ["Notes", ag.notes ? mdText(ag.notes) : ""],
    ]);
    return `<li><button class="lk" type="button" data-dlg="${id}">${esc(ag.title)}</button><span class="mut">${fmtDateShort(ag.date)}</span></li>`;
  }).join("");
  const resources = project.resources ?? [];

  const businessCase = ([
    ["Problem or opportunity", project.problemOpportunity],
    ["Business justification", project.businessJustification],
    ["Project objectives", project.projectObjectives],
    ["Key deliverables", project.keyDeliverables],
    ["Expected ROI", project.expectedRoi],
  ] as const).flatMap(([label, v]) => (v?.trim() ? [{ label, text: v.trim() }] : []));

  const tabs: { id: string; label: string; n: number; body: string }[] = [
    { id: "tasks", label: "Tasks", n: totalTasks, body: tasksPanel },
    {
      id: "decisions", label: "Decisions, risks and issues", n: decisions.length + risks.length + issues.length,
      body: `<div class="cols">${register("Decisions", decisions, "No decisions logged.", mailLink("Decisions", registerText(decisions)))}${register("Risks", risks, "No risks logged.", mailLink("Risk register", registerText(risks)))}${register("Issues", issues, "No issues logged.", mailLink("Issues", registerText(issues)))}</div>`,
    },
    {
      id: "log", label: "Status log", n: project.updates.length,
      body: project.updates.length === 0 ? `<p class="none">No status updates yet.</p>` : `${mailLink("Status log", lines(project.updates.map((u) => `- ${u.when} [${UPDATE_TYPE_LABEL[u.type ?? "update"] ?? "Update"}]: ${linksAsPlainText(u.text)}`)))}
      <ol class="log">${project.updates.map((u) => `<li><div class="lm"><b>${esc(u.when)}</b><span>${UPDATE_TYPE_LABEL[u.type ?? "update"] ?? "Update"}</span></div><p>${link(u.text)}</p></li>`).join("")}</ol>`,
    },
    {
      id: "people", label: "People", n: members.length + external.length + stakeholders.length,
      body: `<div class="cols">${peopleList("Internal team", members, "No team members added.")}${peopleList("External team", external, "No external team members added.")}${peopleList("Stakeholders", stakeholders, "No stakeholders added.")}</div>`,
    },
    {
      id: "files", label: "Meetings and resources", n: agendas.length + resources.length,
      body: `<div class="cols two">
      <section><h3>Meetings ${count(agendas.length)}</h3>${mailLink("Meetings", lines(agendas.map((ag) => `- ${ag.title}${ag.date ? ` (${ag.date})` : ""}${ag.items.map((it) => `\n    • ${it.text}`).join("")}`)))}${meetingsHtml ? `<ul class="ppl">${meetingsHtml}</ul>` : `<p class="none">No meetings logged.</p>`}</section>
      <section><h3>Resources ${count(resources.length)}</h3>${mailLink("Resources", lines(resources.map((r) => `- ${r.label}: ${r.url}`)))}${resources.length ? `<ul class="ppl">${resources.map((r) => `<li><a href="${esc(safeHref(r.url))}" target="_blank" rel="noopener noreferrer">${esc(r.label)}</a></li>`).join("")}</ul>` : `<p class="none">No resources added.</p>`}</section></div>`,
    },
    ...(businessCase.length === 0 ? [] : [{
      id: "case", label: "Business case", n: businessCase.length,
      body: `${mailLink("Business case", businessCase.map((f) => `${f.label}:\n${f.text}`).join("\n\n"))}<div class="case">${businessCase.map((f) => `<div><h3>${f.label}</h3><p>${esc(f.text)}</p></div>`).join("")}</div>`,
    }]),
  ];

  /* ── Header ───────────────────────────────────────────────────────────────────────────────── */
  const typeTier = [project.projectType ? PROJECT_TYPE_LABEL[project.projectType] : "", project.tier ? `Tier ${project.tier}` : ""].filter(Boolean).join(" · ");
  const remaining = project.status === "complete" ? "" : daysRemaining(project.due).replace(/^1 days/, "1 day");
  const facts: [string, string][] = [
    ["Owner", esc(project.owner)],
    ["Status", esc(STATUS_LABEL[project.status] ?? project.status)],
    ["Start", fmtDateLong(project.start)],
    ["Due", hasDue(project.due) ? `${fmtDateLong(project.due)}${remaining ? ` <span class="${/overdue/.test(remaining) ? "bad" : ""}">${remaining}</span>` : ""}` : ""],
  ];
  const feedback = feedbackEmail
    ? `<a href="${esc(safeHref(`mailto:${feedbackEmail}?subject=${encodeURIComponent(`${project.title}: Report feedback`)}`))}">Send feedback</a>` : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(project.title)} — Advanced Status</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;600;800&display=swap">
<style>:root{--health:${rag ? rag.swatch : C.n500};--healtht:${rag ? rag.text : C.n700}}${CSS}</style>
</head>
<body class="is-exec">
<div class="page">
  <div class="top">
    <div><b>MakeItHappen</b><span>${workspaceLabel ? `${esc(workspaceLabel)} · ` : ""}Project Report</span></div>
    <div><span>Exported ${esc(exportDate)}</span><nav class="seg" aria-label="View"><a href="#executive" id="v-exec">Executive</a><a href="#full-detail" id="v-full">Full detail</a></nav></div>
  </div>
  <header>
    <div class="ti"><h1>${esc(project.title)}</h1><div class="health"><i></i><b>${rag ? rag.label : "Health"}</b><span>${rag ? rag.caption : "Not set"}</span></div>${project.clientLogo ? `<img src="${esc(project.clientLogo)}" alt="">` : ""}</div>
    ${typeTier ? `<p class="type">${esc(typeTier)}</p>` : ""}
    ${project.desc ? `<p class="goal">${esc(project.desc)}</p>` : ""}
    ${businessCase.length ? `<a class="bc" href="#case">Business case</a>` : ""}
    <dl class="meta">${facts.filter(([, v]) => v).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
  </header>
  <section class="brief exec"><div class="upd">${briefMain}</div><aside>${openHtml}${whatsNewHtml}</aside></section>
  ${kpiHtml}
  <section class="tl exec"><div class="sh"><h2>Delivery phases</h2><span>${plural(milestones.length, "phase")} · ${plural(totalTasks, "task")}</span></div>
    ${milestones.length === 0 ? `<p class="none">No milestones yet.</p>` : phaseTimeline(project, milestones)}
  </section>
  <section class="full">
    <div class="tabs" role="tablist" aria-label="Project detail">${tabs.map((t) => `<a role="tab" id="t-${t.id}" href="#${t.id}" aria-controls="p-${t.id}">${t.label}${count(t.n)}</a>`).join("")}</div>
    ${tabs.map((t) => `<div role="tabpanel" id="p-${t.id}" aria-labelledby="t-${t.id}">${t.body}</div>`).join("\n    ")}
  </section>
  ${dialogs.join("")}
  <footer><span>${esc(project.title)} · Generated ${esc(exportDate)}</span>${feedback}</footer>
</div>
<script>${SCRIPT}</script>
</body>
</html>`;
}

export function exportAdvancedStatusHtml(project: Project, contacts: Contact[], feedbackEmail = "", workspaceLabel = ""): void {
  const blob = new Blob([buildAdvancedStatusHtml(project, contacts, feedbackEmail, workspaceLabel)], { type: "text/html" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  // Distinct suffix so it never overwrites the "Export status" file for the same project.
  a.download = `${project.title.toLowerCase().replace(/[^a-z0-9]/g, "")}-advancedstatus.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/* ── Styles ──────────────────────────────────────────────────────────────────────────────────── */
const CSS = `
:root{--bg:${C.bg};--ink:${C.text};--mut:${C.n700};--rule:${C.divider};--hair:rgba(32,30,29,.18);--fill:${C.n200};--red:${C.accent};--redt:${C.accent700};--green:${RAG.green.swatch};--greent:${RAG.green.text}}
*,*::before,*::after{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:400 15px/1.5 Archivo,system-ui,sans-serif}
h1,h2,h3,p,ul,ol,dl,dd{margin:0;padding:0}ul,ol{list-style:none}b,strong,dd,th{font-weight:800}
button,input,select{font:inherit;color:inherit;border-radius:0}
a{color:var(--redt)}:focus-visible{outline:2px solid var(--red);outline-offset:2px}[hidden]{display:none!important}
.page{max-width:1320px;margin:0 auto}
.lb{font-size:13px;font-weight:600;color:var(--mut);line-height:1.4}
.mut{color:var(--mut)}.bad,.meta .bad{color:var(--redt);font-weight:600}.none{color:var(--mut)}.ok{color:var(--greent);font-weight:600}.num{color:var(--mut);font-weight:600;font-variant-numeric:tabular-nums}
.ct{font-weight:600;color:var(--mut);font-size:13px;margin-left:6px;font-variant-numeric:tabular-nums}
.top{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px 24px;padding:12px 32px;border-bottom:2px solid var(--rule);font-size:13px;color:var(--mut)}
.top>div{display:flex;align-items:center;gap:16px}.top b{color:var(--ink);font-size:14px;letter-spacing:.12em;text-transform:uppercase}
.seg{display:flex;border:1px solid var(--rule)}.seg a{white-space:nowrap;padding:7px 14px;color:var(--ink);text-decoration:none;font-weight:800}.seg a[aria-current]{background:var(--ink);color:var(--bg)}.seg a:not([aria-current]):hover{background:var(--fill)}
header{padding:26px 32px 20px}
.ti{display:flex;align-items:center;gap:20px}.ti h1{overflow-wrap:anywhere;font-size:40px;line-height:1.05;letter-spacing:-.03em;font-weight:800;text-wrap:balance}.ti img{height:44px;max-width:140px;object-fit:contain;margin-left:auto;filter:grayscale(1)}
.health{display:flex;align-items:center;gap:8px;border:1px solid var(--health);padding:5px 12px;white-space:nowrap;color:var(--healtht)}.health i{width:12px;height:12px;background:var(--health)}.type{font-weight:600;color:var(--mut);margin-top:6px}.bc{display:inline-block;margin-top:4px}
.goal{max-width:105ch;margin-top:8px;white-space:pre-line;color:var(--mut)}
.meta{display:flex;flex-wrap:wrap;gap:6px 36px;margin-top:14px}.meta div{display:flex;gap:8px}.meta dt{color:var(--mut)}.meta span{font-weight:400;color:var(--mut);margin-left:4px}
.brief>*,.kpi>*,.cols>*{min-width:0;overflow-wrap:anywhere}.brief{display:grid;grid-template-columns:1.85fr 1fr;border-top:4px solid var(--health)}
.upd{padding:24px 32px 26px}.lead{font-size:30px;line-height:1.2;letter-spacing:-.02em;font-weight:800;margin:8px 0 12px;text-wrap:balance;max-width:30em}.rest{white-space:pre-line;font-size:18px;line-height:1.5;max-width:68ch}.nx{margin-top:20px}.upd>.nx:first-child{margin-top:0}.next{max-width:80ch;margin-top:4px;white-space:pre-line}.pm{display:inline-block;font-size:13px;margin-top:6px}.acts{margin:8px 0 6px;max-width:80ch}.acts li{display:flex;justify-content:space-between;gap:20px;padding:7px 0;border-top:1px solid var(--hair)}.acts strong{font-weight:600}.acts span{color:var(--mut);white-space:nowrap}.wn{font-weight:600;line-height:1.4}aside .none{margin-top:6px}
aside{border-left:2px solid var(--rule);padding:24px 32px}
.reg li{padding:12px 0;border-bottom:1px solid var(--hair)}.reg li:last-child{border:0}.reg p{color:var(--mut);margin-top:4px}
.tags{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:13px;color:var(--mut);margin-bottom:4px}.tags span::first-letter{text-transform:uppercase}.tags .open{color:var(--redt);font-weight:800}
.lk{background:none;border:0;padding:0;text-align:left;font-weight:600;cursor:pointer;line-height:1.4}.lk:hover{color:var(--redt);text-decoration:underline}
.kpi{display:grid;grid-template-columns:.8fr 1.1fr 1fr 1fr;border-top:2px solid var(--rule);border-bottom:2px solid var(--rule);font-size:14px}
.kpi>div{padding:18px 24px 18px;border-left:1px solid var(--rule)}.kpi>div:first-child{border:0;padding-left:32px}.kpi>div:last-child{padding-right:32px}
.k3{grid-template-columns:.8fr 1.2fr 1fr}.big{font-size:22px;font-weight:800;letter-spacing:-.015em;line-height:1.25;margin:4px 0}.kpi p{color:var(--mut)}.kpi p+p{margin-top:4px}
.kpi dl{display:flex;gap:22px}.kpi dt{color:var(--mut)}
.rag{margin:4px 0}.rag li{display:flex;align-items:center;gap:8px}.rag i{width:10px;height:10px;background:var(--green)}.rag b{margin-left:auto;color:var(--greent)}
.tl{padding:22px 32px 34px}.sh{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:6px}.sh h2{font-size:22px;font-weight:800;letter-spacing:-.015em}.sh span{color:var(--mut);font-size:14px}
.tl-row,.tl-today{display:grid;grid-template-columns:320px 1fr 170px;gap:20px;align-items:center}
.tl-row{min-height:42px;border-top:1px solid var(--hair)}.tl-head{min-height:26px;border:0;font-size:13px;color:var(--mut)}
.track{position:relative;height:100%;min-height:26px}.tl-head span{position:absolute;padding-left:6px;top:3px}
.track i{position:absolute;top:0;bottom:0;width:1px;background:var(--hair)}
.tl-name{display:flex;gap:12px;line-height:1.3}.tl-name strong{min-width:0;overflow-wrap:anywhere}.tl-name small{display:none;font-size:13px;font-weight:400;color:var(--mut)}.tl-name small.on{display:block}.tl-name{padding:4px 0}.tl-row .track{align-self:stretch}.tl-st{display:flex;justify-content:space-between;font-size:14px;color:var(--mut)}
.bar,.dia{position:absolute;top:50%}.bar{height:14px;margin-top:-7px;background:${C.n400}}.bar s{display:block;height:100%;background:var(--green)}.dia{background:var(--green)}.dia.todo{background:var(--bg);border:3px solid ${C.n600}}.dia{width:15px;height:15px;margin:-7.5px 0 0 -7.5px;transform:rotate(45deg)}
.track em{position:absolute;z-index:1;top:50%;transform:translateY(-50%);font-style:normal;font-size:13px;color:var(--mut);white-space:nowrap;background:var(--bg);padding:0 4px}
.tl-body{position:relative;border-bottom:1px solid var(--hair)}.tl-today{position:absolute;inset:0;pointer-events:none}
.track u{position:absolute;top:0;bottom:0;width:2px;background:var(--ink)}.track u.r span{right:auto;left:0}.track u span{position:absolute;top:100%;right:0;font-size:12px;font-weight:600;background:var(--ink);color:var(--bg);padding:1px 6px;white-space:nowrap}
.tabs{display:flex;overflow-x:auto;padding:0 32px;gap:28px;border-bottom:2px solid var(--rule)}
.tabs a{padding:15px 0 12px;border-bottom:4px solid transparent;color:var(--mut);text-decoration:none;font-weight:600;white-space:nowrap}.tabs a:hover{color:var(--ink)}.tabs a[aria-selected=true]{color:var(--ink);border-color:var(--red)}
[role=tabpanel]{padding:20px 32px 36px}
.tools{display:flex;flex-wrap:wrap;align-items:center;gap:12px 20px;margin-bottom:14px;font-size:14px}.tools label{display:flex;align-items:center;gap:8px;color:var(--mut)}.tools input,.tools select,.tools button{height:36px;border:1px solid var(--rule);background:var(--bg);padding:0 10px;color:var(--ink)}.tools button{font-weight:600;cursor:pointer}.tools button:hover{background:var(--fill)}#n{margin-left:auto;color:var(--mut)}
.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse;table-layout:fixed}.c2{width:230px}.c3{width:150px}.c4{width:120px}
thead th{text-align:left;font-size:13px;font-weight:600;color:var(--mut);padding:6px 12px}
td{padding:9px 12px;border-top:1px solid var(--hair);vertical-align:top}.tk{display:flex;gap:12px}td p{color:var(--mut);font-size:14px;white-space:pre-line}.ck{flex:none;width:14px;height:14px;margin-top:4px;border:1px solid var(--rule);font-size:12px;line-height:14px;text-align:center}.ck.on{border:0;color:var(--greent)}.nt{display:inline-block;margin-left:10px;padding:0 6px;font-size:12px;font-weight:800;background:var(--redt);color:var(--bg)}
.ph th{padding:0;border-top:2px solid var(--rule)}.ph button{display:flex;align-items:center;gap:12px;width:100%;padding:9px 12px;border:0;background:var(--fill);font-weight:800;text-align:left;cursor:pointer}.phm{margin-left:auto;font-weight:400;font-size:14px;color:var(--mut)}.phc{font-size:14px;width:56px;text-align:right}
.chev{width:7px;height:7px;border-right:2px solid;border-bottom:2px solid;transform:rotate(-45deg)}[aria-expanded=true] .chev{transform:rotate(45deg)}
.av{display:inline-block;width:28px;font-size:12px;font-weight:800;text-align:center;border:1px solid var(--rule);margin-right:10px;line-height:20px;flex-shrink:0}
#none{padding:28px 12px}
.cols{display:grid;grid-template-columns:repeat(3,1fr);gap:36px}.two{grid-template-columns:1fr 1fr}.cols .none{padding-top:12px}.cols h3{font-size:18px;font-weight:800;padding-bottom:8px;border-bottom:2px solid var(--rule)}
.ppl li{display:flex;align-items:center;gap:4px;padding:9px 0;border-bottom:1px solid var(--hair)}.ppl li>.mut{margin-left:auto;padding-left:12px;text-align:right}.ppl small{display:block;font-size:13px;color:var(--mut)}
.log li{display:grid;grid-template-columns:220px 1fr;gap:24px;padding:14px 0;border-top:1px solid var(--hair)}.log li:first-child{border:0}.log p{max-width:85ch;white-space:pre-line}.lm b,.lm span{display:block}.lm span{color:var(--mut);font-size:14px}
.case{display:grid;gap:22px}.case>div{display:grid;grid-template-columns:220px 1fr;gap:24px}.case h3{font-size:15px;font-weight:800}.case p{max-width:85ch;white-space:pre-line}.case,.log{margin-top:4px}
footer{display:flex;justify-content:space-between;gap:20px;border-top:2px solid var(--rule);padding:14px 32px;font-size:13px;color:var(--mut)}
dialog{border:2px solid var(--rule);padding:24px;background:var(--bg);color:var(--ink);max-width:600px;width:90vw;overflow-wrap:anywhere}dialog::backdrop{background:rgba(32,30,29,.55)}.dh{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}.dh h3{font-size:18px;line-height:1.35;font-weight:800}.dh button{border:1px solid var(--rule);background:none;padding:6px 12px;font-size:14px;font-weight:600;cursor:pointer}.dh button:hover{background:var(--fill)}.facts{display:flex;flex-wrap:wrap;gap:10px 28px;margin-top:16px;padding-top:14px;border-top:2px solid var(--rule)}.facts dt{font-size:13px;color:var(--mut)}.facts dd{font-weight:600}dialog h4{margin:18px 0 4px;font-size:14px;font-weight:800}.db{line-height:1.5}.db ul:not(.reg){list-style:disc}.db ol{list-style:decimal}.db>.reg li{padding:8px 0}
body.is-exec .full,body.is-full .exec{display:none}
@media(max-width:999px){.brief,.cols,.two{grid-template-columns:1fr}aside{border-left:0;border-top:2px solid var(--rule)}.kpi{grid-template-columns:1fr 1fr}.kpi>div:nth-child(3){border-left:0;padding-left:32px}.k3>div:nth-child(3){grid-column:1/-1}.kpi>div:nth-child(n+3){border-top:1px solid var(--rule)}.tl-row,.tl-today{grid-template-columns:200px 1fr 90px;gap:12px}.tl-name small.on{display:block}.tl-name{padding:4px 0}.tl-row .track{align-self:stretch}.tl-st{flex-direction:column}.track em{display:none}.tl-name small{display:block}.log li,.case>div{grid-template-columns:1fr;gap:4px}}
@media(max-width:640px){.acts li{display:block}.acts span{display:block;white-space:normal}.type,.goal{overflow-wrap:anywhere}.top,header,.upd,aside,.tl,[role=tabpanel],footer{padding-left:18px;padding-right:18px}.tabs{padding:0 18px}.ti{flex-wrap:wrap;gap:12px}.ti h1{overflow-wrap:anywhere;font-size:30px}.ti img{display:none}.lead{font-size:24px}.rest{white-space:pre-line;font-size:16px}.kpi{grid-template-columns:1fr}.kpi>div,.kpi>div:first-child,.kpi>div:nth-child(3){border-left:0;padding:14px 18px}.kpi>div+div{border-top:1px solid var(--rule)}.tl-head,.tl-today{display:none}.tl-row{grid-template-columns:1fr auto;padding:10px 0}.tl-row .track{grid-column:1/-1;order:3;min-height:16px}table{min-width:640px}.phm{display:none}}
@media print{.seg,.tools,.pm{display:none!important}.page{max-width:none}*{print-color-adjust:exact;-webkit-print-color-adjust:exact}.brief,.kpi,.tl{break-inside:avoid}}
`;

/* ── Behaviour inside the exported file. Static on purpose: no project data is written into it. ── */
const SCRIPT = `
// #executive, #full-detail and each tab have their own link; Back and Forward work.
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const tabs=$$('[role=tab]');
function route(){
  const h=location.hash.slice(1),tab=tabs.find(t=>t.hash==='#'+h);
  const full=!!tab||h==='full-detail';
  document.body.className=full?'is-full':'is-exec';
  [['#v-exec',!full],['#v-full',full]].forEach(([s,on])=>on?$(s).setAttribute('aria-current','page'):$(s).removeAttribute('aria-current'));
  const cur=tab||tabs[0];
  tabs.forEach(t=>{const on=t===cur;t.setAttribute('aria-selected',on);t.tabIndex=on?0:-1;$('#p-'+t.hash.slice(1)).hidden=!on});
  scrollTo(0,0);
}
addEventListener('hashchange',route);
$('[role=tablist]').addEventListener('keydown',e=>{const d={ArrowRight:1,ArrowLeft:-1}[e.key];if(!d)return;const t=tabs[(tabs.indexOf(document.activeElement)+d+tabs.length)%tabs.length];location.hash=t.hash;t.focus()});
$$('[data-dlg]').forEach(b=>b.onclick=()=>document.getElementById(b.dataset.dlg).showModal());
$$('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
// Copies the section too, for browsers with no mail app registered.
$$('[data-copy]').forEach(a=>a.addEventListener('click',()=>{if(!navigator.clipboard)return;const t=a.textContent;navigator.clipboard.writeText(a.dataset.copy).then(()=>{a.textContent='Copied to clipboard';setTimeout(()=>{a.textContent=t},1500)},()=>{})}));
if($('#q')){
const groups=$$('[data-phase]').map(g=>({g,b:g.querySelector('button'),rows:[...g.querySelectorAll('[data-st]')],empty:g.querySelector('.empty')}));
const isOpen=x=>x.b.getAttribute('aria-expanded')==='true';
function filter(){
  const q=$('#q').value.trim().toLowerCase(),w=$('#who').value,s=$('#st').value,any=q||w||s;let n=0;
  groups.forEach(x=>{let k=0;const open=isOpen(x);
    x.rows.forEach(r=>{const m=(!q||r.cells[0].textContent.toLowerCase().includes(q))&&(!w||'='+r.dataset.who===w)&&(!s||r.dataset.st.split(' ').includes(s));k+=m;r.hidden=!(m&&open)});
    if(x.empty)x.empty.hidden=!open;
    x.g.hidden=!k&&!(x.empty&&!any);n+=k});
  $('#n').textContent=n+(n===1?' task':' tasks');$('#none').hidden=n>0;$('.scroll').hidden=!n;
  $('#ex').textContent=groups.some(isOpen)?'Collapse all':'Expand all';
}
groups.forEach(x=>x.b.onclick=()=>{x.b.setAttribute('aria-expanded',!isOpen(x));filter()});
$('#ex').onclick=()=>{const any=groups.some(isOpen);groups.forEach(x=>x.b.setAttribute('aria-expanded',!any));filter()};
['q','who','st'].forEach(i=>$('#'+i).addEventListener('input',filter));
$$('[data-status]').forEach(a=>a.addEventListener('click',()=>{$('#q').value='';$('#who').value='';$('#st').value=a.dataset.status;filter()}));
}
route();
`;
