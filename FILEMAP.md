# FILEMAP — what every file does

A lookup so you can name the right files when opening a scoped brief.
**Keep this updated:** any new file added to `src/` gets a row here in the same commit.

## Three rules that save the most confusion

1. Adding a **field** to anything usually touches three files: `types.ts` (the shape) + the UI file (editing it) + `exportHtml.ts` (showing it in the export). They travel together.
2. The **live app** and the **exported HTML** are entirely separate code. Changing one never changes the other — say which you mean.
3. `ProjectDetail.tsx` is the page *frame*. The right-rail cards live in their own files. "Change the stakeholders card" → `StakeholderSection.tsx`.

---

## Top level / shell

| File | What it is | Name it when you're changing… |
|---|---|---|
| `src/App.tsx` | Route table (HashRouter) + login gate | adding a page, changing a URL |
| `src/main.tsx` | React entry point | almost never |
| `src/components/Shell.tsx` | Left nav, breadcrumbs, page chrome | nav items, breadcrumb labels |
| `src/styles.css` | All global CSS + design tokens (`--ink`, `--border`, `.card`, `.rail-card`) | colors, spacing, any shared class |
| `src/store/store.tsx` | Whole app state + every mutation (`updateProject`, etc.) | saving/persisting data, new mutations |
| `src/lib/types.ts` | Every data shape (`Project`, `Contact`, `Task`, `Milestone`…) | adding a *field* to anything |
| `src/data/seed.ts` | Demo data the app boots with | the sample content you see in demo mode |
| `src/vite-env.d.ts` | Vite type shims | almost never |

## Pages (one per nav item)

| File | What it is |
|---|---|
| `src/pages/Today.tsx` | Today dashboard |
| `src/pages/Tasks.tsx` | Task list / groups, plus an "Orphaned Tasks" section at the bottom listing every task (any status) with no project assigned |
| `src/pages/Updates.tsx` | Cross-project status updates feed |
| `src/pages/Contacts.tsx` | Contact list + contact detail |
| `src/pages/Assistant.tsx` | Claude chat page |
| `src/pages/ProjectSites.tsx` | Project links/sites index |
| `src/pages/ExecutiveUpdate.tsx` | Portfolio Executive Update page — Modernist-styled roll-up across every active project (health, risk, budget, schedule, editable summary poster, per-project detail with RAG-coloured risk/timeline/budget notes, Next actions with owner, due date and Late/Blocked/Waiting/Delegated pills, and "What's new and exciting" from What's-new status updates beneath them), plus the per-project ExecEntry data layer used to build the portfolio report |
| `src/pages/Help.tsx` | Help & Getting Started page — collapsible sections explaining each part of the app |
| `src/pages/Login.tsx` | Supabase sign-in (only shows if env-configured) |

## Project pages — `src/pages/projects/`

| File | What it is |
|---|---|
| `ProjectList.tsx` | The projects index grid |
| `ProjectDetail.tsx` | **The big one** — project page layout, header, tabs, right-rail assembly, export menu, and the Internal Team card (incl. the crown toggle that tags a member as project manager → `projectManagerContactId`) |
| `ProjectModal.tsx` | Create/edit project dialog |
| `MilestoneCard.tsx` | A milestone + its subtasks |
| `AddMilestone.tsx` | Add-milestone form |
| `PasteMilestones.tsx` | Paste-outline-to-milestones control: textarea + live preview, creates milestones + tasks in bulk |
| `AddProjectTaskRow.tsx` | Inline "add task" row |
| `StakeholderSection.tsx` | Stakeholders rail card (names, satisfaction faces, notes) |
| `ExternalTeamSection.tsx` | External team rail card |
| `ResourcesSection.tsx` | Links/resources rail card |
| `KpiSection.tsx` | Budget / risk / progress KPI strip |
| `NextActionsSection.tsx` | Next-action subtasks across all milestones, read-only with click-through to edit |
| `BusinessCaseSection.tsx` | Business case register: problem/opportunity, justification, objectives, deliverables, expected ROI — each independently editable, plus a paste-to-fill box that AI-parses a pasted charter/business-case doc into the five fields |
| `RiskTracker.tsx` | Risk register table |
| `IssueTracker.tsx` | Issue tracker table |
| `DecisionsTracker.tsx` | Decisions log table |
| `MeetingAgendasSection.tsx` | Meeting agendas: build, edit, export |
| `ProjectNotesSection.tsx` | Project notes: markdown notes + links, edit/view toggle |
| `DraftEmailPanel.tsx` | AI-drafted status email panel |
| `UpdateTypeTag.tsx` | The update / heads-up / blocked / win / what's new / executive pills and the type picker |

## Shared components

| File | What it is |
|---|---|
| `src/components/ui.tsx` | Shared primitives: `Avatar`, `StatusChip`, `Checkbox`, `DateInput`, `ProgressDial`, date formatters |
| `src/components/LinkifiedText.tsx` | Renders status-update text with `[label](url)` and bare http(s)/www links made clickable (new tab), via `linkify.ts` |
| `src/components/MarkdownPreview.tsx` | Shared Markdown render styles (`mdComponents`) and a `MarkdownPreview` component, used by Project Notes, Meeting Agenda notes, and the task/subtask notes preview |
| `src/components/TaskEditPanel.tsx` | Slide-out task editor — includes the notes Markdown Preview toggle and the "Email status" button that opens `TaskStatusEmailPanel` |
| `src/components/SubtaskEditPanel.tsx` | Slide-out subtask editor — same notes Preview toggle and "Email status" button as `TaskEditPanel` |
| `src/components/SearchModal.tsx` | Global search |
| `src/components/TweaksPanel.tsx` | Settings / preferences panel |
| `src/components/OnboardingChecklist.tsx` | Dismissible first-run checklist card, shown at the top of the Projects page until dismissed (`localStorage`) |
| `src/components/ErrorBoundary.tsx` | Top-level React error boundary — catches any uncaught render error and shows a message + reload button instead of a blank page. Wraps `<App />` in `main.tsx` |
| `src/components/TaskStatusEmailPanel.tsx` | "Email status request" side panel — previews the Outlook-safe HTML email built by `taskStatusEmail.ts` and offers Outlook/Gmail deep links plus rich/plain clipboard copy. Opened from `TaskEditPanel`/`SubtaskEditPanel` |

## Lib

| File | What it is |
|---|---|
| `src/lib/exportHtml.ts` | **All project exports** — project report HTML, PDF, agenda HTML, status CSV. Self-contained HTML strings, separate from the live UI |
| `src/lib/exportHtmlV2.ts` | "Export status" (v2.0) — independent recreation of the project report in the "Modernist" design system (flat, zero-radius, Archivo, 2px rules), with its own Executive/Full-detail toggle, a "What's new and exciting" column beside the executive-update poster (status updates tagged What's new), right-rail collapsible registers (incl. Business case), and the per-section "email the PM" links (header pencils + "Send the PM any changes" in rail sections; mailto to the tagged project manager, clipboard fallback). Self-contained, does not import from `exportHtml.ts`. Its design tokens and pure helpers are exported for `exportAdvancedStatusHtml.ts` |
| `src/lib/exportAdvancedStatusHtml.ts` | "Export Advanced Status" — project report with a one-page Executive view (default: update headline, open decisions/risks/issues, number strip, phase calendar) and a Full detail view (tabs per register, searchable/filterable task table). Reuses the tokens and pure helpers from `exportHtmlV2.ts`; layout, CSS and script are its own |
| `src/lib/exportExecUpdateHtml.ts` | Static HTML export of the Modernist portfolio report shown on the Executive Update page — mirrors its bands (title, metrics, summary poster, project detail, footer), built from the shared `PortfolioSummary` in `portfolioReport.ts` |
| `src/lib/portfolioReport.ts` | Pure computation for the Modernist portfolio view in `ExecutiveUpdate.tsx` — RAG roll-ups, the proportional portfolio-health rule (`portfolioHealth`, described in plain English by `PORTFOLIO_HEALTH_RULE`) and its explanatory note, phase stepper, budget/schedule aggregation, next-action due dates + status pills (`nextActionMeta`, `NEXT_TAG_STYLE`), composed (templated, not AI) narrative bands, and the poster `summary` (manual override when set, else auto-composed) |
| `src/lib/claude.ts` | Every AI call: draft/suggest-edits for status updates, agenda notes, and the exec "coming up next" line, draft email, the project "Coming up next" paragraph (describes upcoming tasks; doesn't restate the exec update), write the executive narrative, assistant chat, business-case + contact import parsing |
| `src/lib/tasks.ts` | `nextActionCount` — the shared undone-next-action count (Tasks + Subtasks) used by both the Tasks page and the Shell nav badge; `progressStatusLabel` — one-string progress status for a Task/Subtask |
| `src/lib/supabase.ts` | Auth + cloud save/load (env-gated; app works without it) |
| `src/lib/linkify.ts` | Link detection for plain-text fields (status updates): `linkTokens`, `linkifyHtml` for the HTML exports, `linksAsPlainText` for emails/clipboard. Every href goes through `safeHref` |
| `src/lib/safeUrl.ts` | URL sanitizer for user-entered links |
| `src/lib/safeStorage.ts` | `safeGetItem`/`safeSetItem`/`safeRemoveItem` — localStorage wrappers that swallow a thrown access (Safari Private Browsing, blocked site data) instead of crashing render |
| `src/lib/constants.ts` | Context lists per workspace |
| `src/lib/projectContacts.ts` | Per-project contact pool (members + external team + stakeholders) for task assignment: option list, `kind:id` ref encode/parse, initials, avatar resolution, assignee email lookup |
| `src/lib/parseMilestonePaste.ts` | Pure parser: plain-text outline → ordered `{ title, tasks[] }[]` for the paste-milestones feature |
| `src/lib/manualOrder.ts` | `applyManualOrder` — generic helper that applies a manual id-list reorder (`project.milestoneOrder`, `milestone.subtaskOrder`) on top of a default comparator, falling back to the default entirely when unset. Shared by ProjectDetail, ProjectList, `exportHtml.ts`, and `exportHtmlV2.ts` (and through it `exportAdvancedStatusHtml.ts`) so manual order stays consistent everywhere |
| `src/lib/taskStatusEmail.ts` | Builds the Outlook-safe HTML (and matching plain-text block) for a task's "email status request" — a `Provide Status` call-to-action button that drafts a reply back to the project manager. Self-contained, same duplicated-helpers convention as the export files |
