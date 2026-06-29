/* ============================================================
   Origin Hire — full recruiter SPA flow, wired to the HR-Match
   backend. Design + flow by Origin (Dashboard · AI Search ·
   Candidates · Pipeline · Messages). Auth, the agentic search,
   and candidate matching are LIVE; pipeline/messages state is
   client-side (the backend doesn't model those yet).
   ============================================================ */
(function () {
  "use strict";

  const API = "/api";
  const TKEY = "hr_token";
  const THEME_KEY = "origin-theme";

  /* ---------------- live state ---------------- */
  const state = {
    token: localStorage.getItem(TKEY) || null,
    name: localStorage.getItem("hr_name") || "Recruiter",
    busy: false,
  };
  let ROLES = [];                 // each search becomes a "role"
  const CANDS = {};               // roleId -> [design-shape candidates]
  const CONV = {};                // roleId -> backend conversation id
  let THREADS = [];               // client-side message threads
  let roleSeq = 1;
  let activeRole = null;
  let activeThread = null;
  let selectedCand = null;
  let searchRole = null;          // role being built in the current AI Search session
  let searchConv = null;          // conversation id for that session

  /* ---------------- theme ---------------- */
  function applyTheme(t) { document.documentElement.setAttribute("data-theme", t); refreshThemeBtn(t); }
  function refreshThemeBtn(t) {
    const b = document.getElementById("themeToggle"); if (!b) return;
    const light = t === "light";
    b.querySelector("[data-theme-label]").textContent = light ? "Dark mode" : "Light mode";
    b.querySelector("[data-theme-icon]").innerHTML = light
      ? '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"></path>'
      : '<circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"></path>';
  }
  // Magic UI animated theme toggler — circular View-Transition reveal from the click point.
  window.__toggleTheme = function (e) {
    const n = (localStorage.getItem(THEME_KEY) || "dark") === "dark" ? "light" : "dark";
    const run = () => { localStorage.setItem(THEME_KEY, n); applyTheme(n); };
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!document.startViewTransition || reduce || !e) { run(); return; }
    const x = e.clientX, y = e.clientY;
    const t = document.startViewTransition(run);
    t.ready.then(() => {
      const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
      document.documentElement.animate(
        { clipPath: ["circle(0px at " + x + "px " + y + "px)", "circle(" + r + "px at " + x + "px " + y + "px)"] },
        { duration: 520, easing: "cubic-bezier(0.22,1,0.36,1)", pseudoElement: "::view-transition-new(root)" }
      );
    });
  };

  /* ---------------- api ---------------- */
  function authHeaders() { return state.token ? { Authorization: "Bearer " + state.token } : {}; }
  async function api(path, opts = {}) {
    const res = await fetch(API + path, { method: opts.method || "GET", headers: { "Content-Type": "application/json", ...authHeaders() }, body: opts.body ? JSON.stringify(opts.body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || res.statusText);
    return data;
  }
  async function streamTurn(message, conversationId, h) {
    const res = await fetch(API + "/chat", { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders() }, body: JSON.stringify({ message, conversation_id: conversationId }) });
    if (!res.ok || !res.body) { h.onError && h.onError("Request failed (" + res.status + ")"); return; }
    const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = "";
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      const parts = buf.split("\n\n"); buf = parts.pop();
      for (const p of parts) {
        let ev = "message", data = "";
        for (const ln of p.split("\n")) { if (ln.startsWith("event:")) ev = ln.slice(6).trim(); else if (ln.startsWith("data:")) data += ln.slice(5).trim(); }
        if (!data) continue;
        const obj = JSON.parse(data);
        if (ev === "conversation") h.onConversation && h.onConversation(obj.conversation_id);
        else if (ev === "spec") h.onSpec && h.onSpec(obj);
        else if (ev === "results") h.onResults && h.onResults(obj);
        else if (ev === "message") h.onMessage && h.onMessage(obj.content);
        else if (ev === "error") h.onError && h.onError(obj.detail);
      }
    }
  }

  /* ---------------- helpers ---------------- */
  const initials = (n) => (n || "?").split(" ").map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  function esc(s) { return (s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;"); }
  function ringHTML(p, cls) { return '<div class="ring on-card' + (cls ? " " + cls : "") + '" style="--p:' + p + ';"><span class="rv">' + p + "</span></div>"; }
  const CHK = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"></path></svg>';
  const CROSS = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"></path></svg>';
  function matchIcon(s) { return s === "ok" ? CHK : CROSS; }
  function jmChips(match) { return match.map((m) => '<span class="jm ' + m.status + '">' + matchIcon(m.status) + esc(m.k) + (m.score ? '<span class="pv">' + m.score + "</span>" : "") + "</span>").join(""); }
  const AGENT_ICON = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v3M12 18v3M3 12h3M18 12h3"></path><circle cx="12" cy="12" r="3.4"></circle></svg>';
  function agentMsg(inner) { return '<div class="msg agent"><span class="mav">' + AGENT_ICON + '</span><div class="bubble">' + inner + "</div></div>"; }
  function chatAppend(streamId, html) { const s = document.getElementById(streamId); if (!s) return null; const w = document.createElement("div"); w.innerHTML = html; const node = w.firstElementChild; s.appendChild(node); s.scrollTop = s.scrollHeight; return node; }
  function graphHTML(seed) { const cls = ["gl0", "gl1", "gl2", "gl3", "gl4"]; let s = seed || 1337; const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff; let h = ""; for (let i = 0; i < 30 * 7; i++) { const r = rnd(); const l = r < 0.4 ? 0 : r < 0.62 ? 1 : r < 0.8 ? 2 : r < 0.93 ? 3 : 4; h += '<i class="' + cls[l] + '"></i>'; } return h; }
  function seedOf(str) { str = String(str); let h = 0; for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) & 0x7fffffff; return h || 1337; }
  function facetOpt(label, ct, on) { return '<label class="facet-opt' + (on ? " on" : "") + '"><span class="box">' + (on ? CHK : "") + "</span>" + label + '<span class="ct">' + ct + "</span></label>"; }
  function toast(title, desc) {
    const t = document.createElement("div"); t.className = "bg-toast"; t.setAttribute("data-transient", "");
    const ex = document.querySelectorAll(".bg-toast[data-transient]").length; t.style.bottom = (22 + ex * 72) + "px";
    t.innerHTML = '<span style="width:30px;height:30px;flex:none;border-radius:9px;display:grid;place-items:center;background:var(--acc);color:var(--acc-ink);"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"></path></svg></span><div><div class="tt">' + title + '</div><div class="td">' + desc + "</div></div>";
    document.body.appendChild(t);
    setTimeout(() => { t.style.transition = "opacity .3s,transform .3s"; t.style.opacity = "0"; t.style.transform = "translateY(8px)"; setTimeout(() => t.remove(), 320); }, 2600);
  }

  /* ---------------- real → design-shape transforms ---------------- */
  function wantedFrom(spec) { return [...((spec && spec.must_have_skills) || []).map((k) => [k, 1]), ...((spec && spec.nice_to_have_skills) || []).map((k) => [k, 0])]; }
  function toDesignCand(c, spec) {
    const have = new Set((c.skills || []).map((s) => s.toLowerCase()));
    let wanted = wantedFrom(spec);
    if (!wanted.length) wanted = (c.skills || []).slice(0, 6).map((k) => [k, 0]);
    let oi = 0;
    const match = wanted.map(([k, must]) => {
      const ok = have.has(k.toLowerCase());
      const score = ok ? Math.max(58, Math.round(c.skill_score || 70) - (oi++) * 4) : undefined;
      return { k, status: ok ? "ok" : "miss", score, must: !!must };
    });
    const id = String(c.id);
    return {
      id, name: c.name, initials: initials(c.name), tag: c.title || "Engineer",
      jd: Math.round((c.match_score || 0) * 100), signal: Math.round(c.semantic_score || 0),
      loc: c.location || "Remote", avail: "open", stage: "sourced", messaged: false, started: false,
      spark: Array.from({ length: 16 }, (_, i) => 4 + ((Number(c.id) * 13 + i * 7) % 20)),
      match, summary: c.summary || "", skills: c.skills || [], experience: c.experience_years,
    };
  }
  function reqsFrom(spec, fallbackText) {
    const reqs = [];
    ((spec && spec.must_have_skills) || []).forEach((k) => reqs.push({ k, must: 1 }));
    ((spec && spec.nice_to_have_skills) || []).forEach((k) => reqs.push({ k, must: 0 }));
    if (spec && spec.min_experience != null) reqs.push({ k: spec.min_experience + "+ yrs", must: 0 });
    if (spec && spec.location) reqs.push({ k: spec.location, must: 0 });
    if (!reqs.length && fallbackText) reqs.push({ k: fallbackText.slice(0, 20), must: 0 });
    return reqs;
  }
  function roleTitle(spec, text) {
    let t = (spec && spec.semantic_query) || (text || "").split("\n")[0] || "Candidate search";
    t = t.replace(/^(looking for|find|hire|need)\s+/i, "").trim();
    return t.charAt(0).toUpperCase() + t.slice(1, 52);
  }

  /* ---------------- agent step animation ---------------- */
  const STEP_LABELS = ["Parsing job description", "Extracting requirements", "Searching verified candidates", "Scoring proof per requirement", "Ranking matches"];
  function step(label) { return '<div class="astep"><span class="ai"><svg class="chk" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"></path></svg><svg class="spin" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 3a9 9 0 1 0 9 9"></path></svg></span>' + label + "</div>"; }
  function stepsBlock(lead) { return '<div style="margin-bottom:10px;">' + lead + "</div><div class=\"agent-steps\">" + STEP_LABELS.map(step).join("") + "</div>"; }
  function animateSteps(node) {
    const steps = [...node.querySelectorAll(".astep")]; let i = 0, stopped = false;
    steps[0] && steps[0].classList.add("run");
    const tick = () => { if (stopped) return; if (i > 0) { steps[i - 1].classList.remove("run"); steps[i - 1].classList.add("done"); } if (i < steps.length - 1) { steps[i].classList.add("run"); i++; setTimeout(tick, 600); } };
    setTimeout(tick, 600);
    return () => { stopped = true; steps.forEach((s) => { s.classList.remove("run"); s.classList.add("done"); }); };
  }

  /* ---------------- SIDEBAR ---------------- */
  function statusMeta(s) { return { sourcing: ["Sourcing", "sb-sourcing", "s-sourcing"], interviewing: ["Interviewing", "sb-interviewing", "s-interviewing"], offer: ["Offer out", "sb-offer", "s-offer"], filled: ["Filled", "sb-filled", "s-filled"] }[s] || ["Sourcing", "sb-sourcing", "s-sourcing"]; }
  function buildRail() {
    const rail = document.getElementById("rail"); if (!rail) return;
    const navItem = (route, label, icon, extra) => '<a class="nav-item' + (currentRoute === route ? " active" : "") + '" href="#' + route + '"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + icon + "</svg>" + label + (extra || "") + "</a>";
    const candRoute = "candidates/" + (activeRole || (ROLES[0] && ROLES[0].id) || "");
    const pipeRoute = "pipeline/" + (activeRole || (ROLES[0] && ROLES[0].id) || "");
    const unread = THREADS.filter((t) => t.unread).length;
    const rolePills = ROLES.length ? ROLES.map((r) => { const sm = statusMeta(r.status); return '<a class="role-pill' + (r.id === activeRole && (currentRoute.indexOf("candidates") === 0 || currentRoute.indexOf("pipeline") === 0) ? " active" : "") + '" href="#candidates/' + r.id + '"><span class="rd ' + sm[2] + '"></span><span class="rn">' + esc(r.title) + '</span><span class="rc">' + r.stats.shortlisted + "</span></a>"; }).join("") : '<div style="font-size:12px;color:var(--ink-4);padding:6px 10px;font-family:var(--mono);">No searches yet</div>';
    rail.innerHTML =
      '<a class="brand" href="#roles" style="text-decoration:none;color:inherit;"><span class="mk"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#141414" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 12 H8.6"></path><circle cx="12" cy="12" r="3.3"></circle><path d="M15.4 12 H20.5"></path></svg></span><span>origin</span><span class="brand-mode">hire</span></a>' +
      '<a class="btn btn-acc new-role-btn" href="#search/new" style="justify-content:center;"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"></path></svg>New search</a>' +
      '<div class="nav-group" style="margin-top:14px;">' +
        navItem("roles", "Dashboard", '<rect x="3" y="3" width="7" height="9" rx="1.5"></rect><rect x="14" y="3" width="7" height="5" rx="1.5"></rect><rect x="14" y="12" width="7" height="9" rx="1.5"></rect><rect x="3" y="16" width="7" height="5" rx="1.5"></rect>') +
        navItem("search", "AI Search", '<path d="M12 3v3M12 18v3M3 12h3M18 12h3"></path><circle cx="12" cy="12" r="3.4"></circle>') +
        navItem(candRoute, "Candidates", '<circle cx="9" cy="8" r="3.2"></circle><path d="M3.5 20a5.5 5.5 0 0 1 11 0"></path><path d="M16 6.5a3 3 0 0 1 0 5.8M18.5 20a5.5 5.5 0 0 0-3-4.9"></path>') +
        navItem(pipeRoute, "Pipeline", '<rect x="3" y="4" width="4" height="16" rx="1"></rect><rect x="10" y="4" width="4" height="11" rx="1"></rect><rect x="17" y="4" width="4" height="7" rx="1"></rect>') +
        navItem("messages", "Messages", '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>', unread ? '<span class="count">' + unread + "</span>" : "") +
      "</div>" +
      '<div class="nav-group"><div class="nav-section-label">Open searches</div>' + rolePills + "</div>" +
      '<div class="rail-foot">' +
        '<button class="rail-action" id="themeToggle" onclick="__toggleTheme(event)"><svg data-theme-icon width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></svg><span data-theme-label>Light mode</span></button>' +
        '<button class="rail-action" id="logoutBtn"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"></path></svg>Logout</button>' +
        '<div class="user-chip" style="margin-top:6px;"><span class="av round" style="width:34px;height:34px;font-size:13px;">' + initials(state.name) + '</span><div class="meta"><div class="nm">' + esc(state.name) + '</div><div class="hd">Recruiter</div></div></div>' +
      "</div>";
    refreshThemeBtn(localStorage.getItem(THEME_KEY) || "dark");
    const lo = document.getElementById("logoutBtn"); if (lo) lo.onclick = logout;
  }

  /* ---------------- VIEWS ---------------- */
  function crumb(t) { const c = document.getElementById("crumb"); if (c) c.innerHTML = t; }

  function renderRoles() {
    crumb("HIRE / <b>Dashboard</b>");
    if (!ROLES.length) {
      return '<div class="vhead"><div><h1>Hiring dashboard</h1><p>Start an <span class="hi">AI search</span> — paste a JD and Origin ranks verified candidates by proof.</p></div></div>' +
        '<div class="empty"><div class="eic"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v3M12 18v3M3 12h3M18 12h3"></path><circle cx="12" cy="12" r="4"></circle></svg></div><h2>No searches yet</h2><p>Create your first search — paste a job description and the agent finds your best-matched verified candidates.</p><a class="btn btn-acc ea" href="#search/new"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"></path></svg>New search</a></div>';
    }
    const cards = ROLES.map((r) => {
      const sm = statusMeta(r.status);
      const reqs = r.reqs.slice(0, 5).map((q) => '<span class="rq' + (q.must ? " must" : "") + '">' + esc(q.k) + "</span>").join("");
      const f = r.stats;
      return '<article class="card role-card" data-role="' + r.id + '"><div class="rc-top"><div><div class="rc-title">' + esc(r.title) + '</div><div class="rc-sub">' + esc(r.dept) + " · " + esc(r.loc) + '</div></div><span class="status-badge ' + sm[1] + '"><i class="' + sm[2] + '"></i>' + sm[0] + "</span></div>" +
        '<div class="rc-reqs">' + reqs + "</div>" +
        '<div class="funnel"><div class="fstep"><div class="fn">' + f.matched + '</div><div class="fl">Matched</div></div><div class="fstep"><div class="fn">' + f.shortlisted + '</div><div class="fl">Shortlist</div></div><div class="fstep"><div class="fn">' + f.contacted + '</div><div class="fl">Contacted</div></div><div class="fstep"><div class="fn">' + f.interview + '</div><div class="fl">Interview</div></div><div class="fstep"><div class="fn">' + f.offer + '</div><div class="fl">Offer</div></div></div>' +
        '<div class="rc-foot"><span>' + f.evaluated + " evaluated · " + r.posted + '</span><span>View →</span></div></article>';
    }).join("");
    return '<div class="vhead"><div><h1>Hiring dashboard</h1><p>You have <span class="hi">' + ROLES.length + " active search" + (ROLES.length > 1 ? "es" : "") + "</span> · " + ROLES.reduce((a, r) => a + r.stats.shortlisted, 0) + ' candidates shortlisted</p></div><div class="vhead-actions"><a class="btn btn-acc" href="#search/new"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"></path></svg>New search</a></div></div>' +
      '<div class="role-grid">' + cards + "</div>";
  }

  function renderProfilePanel(c) {
    if (!c) return '<div class="wp"><div style="color:var(--ink-4);font-size:13px;">Select a candidate.</div></div>';
    const matched = c.match.filter((m) => m.status === "ok").length;
    const skills = c.match.filter((m) => m.score).sort((a, b) => b.score - a.score).map((m) => '<div class="skill"><div class="sh"><span class="sn">' + esc(m.k) + ' <span class="verified">✓</span></span><span class="sp">' + m.score + '</span></div><div class="bar"><i style="width:' + m.score + '%"></i></div></div>').join("");
    const t = (c.match.filter((m) => m.score).sort((a, b) => b.score - a.score)[0] || { k: "Systems" }).k;
    const repos = [{ n: c.initials.toLowerCase() + "/" + t.toLowerCase().replace(/\s+/g, "-") + "-core", d: "Primary " + t + " project from verified contribution history.", v: Math.min(98, c.jd + 2) }, { n: c.initials.toLowerCase() + "/toolkit", d: "Open-source toolkit with active adoption.", v: Math.max(70, c.jd - 7) }].map((r) => '<div class="wp-repo"><div><div class="rn">' + esc(r.n) + ' <span class="verified">✓</span></div><div class="rd">' + esc(r.d) + '</div></div><div class="rsc"><div class="v">' + r.v + '</div><div class="c">impact</div></div></div>').join("");
    const sl = c.stage !== "sourced";
    return '<div class="wp"><div class="wp-head"><span class="av round">' + c.initials + '</span><div><div class="nm">' + esc(c.name) + ' <span class="verified">✓ VERIFIED</span></div><div class="tag">' + esc(c.tag) + '</div><div class="meta-row"><span class="avail"><i></i>Open to roles</span><span class="dot-sep"></span><span class="mi"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 21s-7-5.7-7-11a7 7 0 0 1 14 0c0 5.3-7 11-7 11z"></path><circle cx="12" cy="10" r="2.5"></circle></svg>' + esc(c.loc) + '</span>' + (c.experience != null ? '<span class="dot-sep"></span><span class="mono" style="font-size:12px;color:var(--ink-4);">' + c.experience + " yrs</span>" : "") + '</div></div><div class="wp-match">' + ringHTML(c.jd) + '<span class="ml">JD match</span></div></div>' +
      '<div class="wp-actions"><button class="btn btn-acc" data-act="message" data-id="' + c.id + '"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>Message</button><button class="btn btn-ghost" data-act="similar" data-id="' + c.id + '"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4v6h6M20 20v-6h-6M20 9a8 8 0 0 0-14-3M4 15a8 8 0 0 0 14 3"></path></svg>More like this</button><button class="star-btn' + (sl ? " on" : "") + '" data-act="shortlist" data-id="' + c.id + '" title="Shortlist"><svg width="16" height="16" viewBox="0 0 24 24" fill="' + (sl ? "currentColor" : "none") + '" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l2.9 6 6.1.5-4.6 4 1.4 6L12 17l-5.8 2.5 1.4-6L3 9.5 9.1 9z"></path></svg></button></div>' +
      '<div class="wp-sec"><div class="sh"><span>JD requirements</span><span class="sm"><b style="color:var(--acc)">' + matched + "</b>/" + c.match.length + ' matched</span></div><div class="wp-jm">' + jmChips(c.match) + "</div></div>" +
      '<div class="wp-sec wp-graph"><div class="sh"><span>Verified contribution history</span><span class="sm">last 7 months</span></div><div class="graph">' + graphHTML(seedOf(c.id + c.name)) + '</div><div class="glegend">Less <i class="gl0"></i><i class="gl1"></i><i class="gl2"></i><i class="gl3"></i><i class="gl4"></i> More</div></div>' +
      (skills ? '<div class="wp-sec"><div class="sh"><span>Verified skills</span><span class="sm">match confidence</span></div><div class="skills">' + skills + "</div></div>" : "") +
      (c.summary ? '<div class="wp-sec"><div class="sh"><span>Summary</span></div><div style="font-size:13.5px;color:var(--ink-2);line-height:1.6;">' + esc(c.summary) + "</div></div>" : "") +
      '<div class="wp-sec"><div class="sh"><span>Pinned projects</span></div><div class="wp-repos">' + repos + "</div></div></div>";
  }

  function renderCandidates(roleId) {
    activeRole = roleId || activeRole || (ROLES[0] && ROLES[0].id);
    const role = ROLES.find((r) => r.id === activeRole);
    if (!role) { crumb("HIRE / <b>Candidates</b>"); return emptyCandidates(); }
    crumb("HIRE / <b>" + esc(role.title) + "</b> / Candidates");
    const list = (CANDS[activeRole] || []).slice().sort((a, b) => b.jd - a.jd);
    if (!list.length) return emptyCandidates();
    if (!selectedCand || !list.find((c) => c.id === selectedCand)) selectedCand = list[0].id;

    const reqsBar = role.reqs.map((q) => '<span class="rq' + (q.must ? " must" : "") + '">' + esc(q.k) + "</span>").join("");
    const rows = list.map((c) => { const sl = c.stage !== "sourced"; return '<div class="cand-row' + (c.id === selectedCand ? " sel" : "") + '" data-cand="' + c.id + '">' + ringHTML(c.jd) + '<div class="ci"><div class="cn">' + esc(c.name) + ' <span class="verified">✓</span></div><div class="ct">' + c.match.filter((m) => m.status === "ok").length + "/" + c.match.length + " reqs · " + esc(c.loc.split(",")[0]) + '</div></div><svg class="cstar' + (sl ? " on" : "") + '" width="15" height="15" viewBox="0 0 24 24" fill="' + (sl ? "currentColor" : "none") + '" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l2.9 6 6.1.5-4.6 4 1.4 6L12 17l-5.8 2.5 1.4-6L3 9.5 9.1 9z"></path></svg></div>'; }).join("");
    const left = '<div class="ws-col ws-left"><div class="ws-facet mg-shine" style="position:relative;"><div class="fh"><span>Active search</span><a href="#search/new">New</a></div><div style="font-family:var(--disp);font-weight:500;font-size:14px;letter-spacing:-0.01em;line-height:1.4;">' + esc(role.title) + '</div><div class="rc-reqs" style="margin-top:10px;">' + reqsBar + "</div></div>" +
      '<div class="ws-facet"><div class="fh"><span>Min JD match</span></div><div class="range"><input type="range" min="0" max="100" value="0" id="wsMin"><div class="rl"><span>0</span><span id="wsMinV" style="color:var(--acc);">0%+</span><span>100</span></div></div></div>' +
      '<div class="ws-facet"><div class="fh"><span>Ranked candidates</span><span style="color:var(--acc);">' + list.length + '</span></div><div class="cand-list" id="candList">' + rows + "</div></div></div>";
    const mid = '<div class="ws-col ws-mid" id="wsMid">' + renderProfilePanel(list.find((c) => c.id === selectedCand)) + "</div>";
    const top = list[0];
    const right = '<div class="ws-col ws-right"><div class="dock-head"><span class="da">' + AGENT_ICON + '</span><div><div class="dt">Hiring agent</div><div class="ds"><span class="live"></span>Refine ' + (CANDS[activeRole] || []).length + ' candidates</div></div></div><div class="dock-stream" id="dockStream">' +
      agentMsg("<b style=\"color:var(--acc)\">" + (CANDS[activeRole] || []).length + "</b> candidates ranked for <b style=\"color:var(--ink)\">" + esc(role.title) + "</b>. <b style=\"color:var(--ink)\">" + esc(top.name) + "</b> is your strongest match. Refine — e.g. <em>“only 5+ years”</em>, <em>“must know Kubernetes”</em>, or <em>“more like " + esc(top.name.split(" ")[0]) + "”</em>." +
        '<div class="suggest"><span class="sgg" data-dock="only 5+ years experience">5+ years</span><span class="sgg" data-dock="exclude blockchain">Exclude blockchain</span></div>') +
      '</div><div class="dock-foot"><div class="chat-composer"><textarea id="dockInput" rows="1" placeholder="Refine the shortlist…"></textarea><button class="send" id="dockSend"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"></path></svg></button></div></div></div>';
    return '<div class="vhead"><div><h1>Candidates for ' + esc(role.title) + '</h1><p>Browse on the left, read the proof in the middle, refine with the <span class="hi">agent</span> on the right.</p></div><div class="vhead-actions"><a class="btn btn-ghost" href="#pipeline/' + role.id + '"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="4" height="16" rx="1"></rect><rect x="10" y="4" width="4" height="11" rx="1"></rect><rect x="17" y="4" width="4" height="7" rx="1"></rect></svg>Pipeline</a></div></div><div class="workspace">' + left + mid + right + "</div>";
  }
  function emptyCandidates() { return '<div class="vhead"><div><h1>Candidates</h1><p>Run an <span class="hi">AI search</span> to populate ranked candidates.</p></div></div><div class="empty"><div class="eic"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.2-3.2"></path></svg></div><h2>No candidates yet</h2><p>Paste a job description in AI Search — ranked, verified candidates appear here.</p><a class="btn btn-acc ea" href="#search/new">Start a search</a></div>'; }

  const STAGES = [["sourced", "Sourced", "s-sourcing"], ["shortlisted", "Shortlisted", "s-offer"], ["contacted", "Contacted", "s-interviewing"], ["interview", "Interviewing", "s-interviewing"], ["offer", "Offer", "s-offer"]];
  function renderPipeline(roleId) {
    activeRole = roleId || activeRole || (ROLES[0] && ROLES[0].id);
    const role = ROLES.find((r) => r.id === activeRole);
    if (!role) { crumb("HIRE / <b>Pipeline</b>"); return emptyCandidates(); }
    crumb("HIRE / <b>" + esc(role.title) + "</b> / Pipeline");
    const list = CANDS[activeRole] || [];
    const cols = STAGES.map(([key, label, dot]) => {
      const inStage = list.filter((c) => c.stage === key);
      const cards = inStage.map((c) => {
        const flags = [];
        if (c.messaged) flags.push('<span class="pflag msg"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>Messaged</span>');
        flags.push('<span class="pflag">' + esc(c.loc.split(",")[0]) + "</span>");
        return '<div class="pcard" data-cand="' + c.id + '"><div class="ph"><span class="av round">' + c.initials + '</span><div><div class="pn">' + esc(c.name) + ' <span class="verified">✓</span></div><div class="pm">' + esc(c.tag) + '</div></div>' + ringHTML(c.jd) + '</div><div class="pmeta">' + flags.join("") + "</div>" + (c.started ? '<div class="pstarted"><span class="pulse"></span>In ' + label + "</div>" : "") + "</div>";
      }).join("") || '<div style="font-size:12px;color:var(--ink-4);font-family:var(--mono);padding:8px 2px;">Empty</div>';
      return '<div class="pcol"><div class="pcol-h"><span class="dot ' + dot + '"></span><span class="pt">' + label + '</span><span class="pn">' + inStage.length + "</span></div>" + cards + "</div>";
    }).join("");
    return '<div class="vhead"><div><h1>Hiring pipeline</h1><p><span class="hi">' + esc(role.title) + '</span> · shortlist candidates to move them into the pipeline</p></div><div class="vhead-actions"><a class="btn btn-ghost" href="#candidates/' + role.id + '">Candidates</a></div></div><div class="pipe-board">' + cols + "</div>";
  }

  function renderMessages() {
    crumb("HIRE / <b>Messages</b>");
    if (!THREADS.length) return '<div class="vhead"><div><h1>Messages</h1><p>Reach out to candidates from their profile — your conversations land here.</p></div></div><div class="empty"><div class="eic"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg></div><h2>No messages yet</h2><p>Open a candidate and hit Message to start an outreach thread.</p></div>';
    if (!activeThread || !THREADS.find((t) => t.id === activeThread)) activeThread = THREADS[0].id;
    const threads = THREADS.map((t) => '<div class="thread' + (t.id === activeThread ? " active" : "") + '" data-thread="' + t.id + '"><span class="av round">' + t.initials + '</span><div class="ti"><div class="tn">' + esc(t.name) + '</div><div class="tp">' + esc(t.preview) + '</div></div><div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px;"><span class="tr">' + t.time + "</span>" + (t.unread ? '<span class="unread"></span>' : "") + "</div></div>").join("");
    const th = THREADS.find((t) => t.id === activeThread);
    const bubbles = th.msgs.length ? th.msgs.map((m) => '<div class="cmsg ' + (m.who === "me" ? "me" : "them") + '">' + esc(m.t) + '<span class="ct">' + m.time + "</span></div>").join("") : '<div style="align-self:center;color:var(--ink-4);font-size:13px;font-family:var(--mono);">Start the conversation</div>';
    return '<div class="vhead"><div><h1>Messages</h1><p>Outreach across your <span class="hi">searches</span></p></div></div><div class="msg-layout"><div class="thread-list"><div class="thread-search"><div class="search"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.2-3.2"></path></svg><input placeholder="Search messages"></div></div>' + threads + '</div><div class="conv"><div class="conv-head"><span class="av round">' + th.initials + '</span><div class="ci"><div class="cn">' + esc(th.name) + ' <span class="verified">✓</span></div><div class="cr">' + esc(th.role) + ' · candidate</div></div></div><div class="conv-body" id="convBody"><div class="conv-day">Conversation</div>' + bubbles + '</div><div class="conv-composer"><input id="msgInput" placeholder="Write a message…"><button class="send" id="msgSend"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"></path></svg></button></div></div></div>';
  }

  const SAMPLE_JD = "Senior Backend Engineer\n\nWe're building a distributed platform and need a senior engineer to own core services.\n\nRequirements:\n• 5+ years building backend systems\n• Strong API design and PostgreSQL\n• Python or Go\n• Distributed systems experience";
  function renderSearch() {
    crumb("HIRE / <b>AI Search</b>");
    searchRole = null; searchConv = null; // each visit starts a fresh search
    return '<div class="vhead"><div><h1>Search candidates with AI</h1><p>Paste a job description — the agent reads it, searches <span class="hi">verified candidates</span>, and ranks by proof. Refine in plain English.</p></div></div>' +
      '<div class="chat-wrap"><div class="chat-col"><div class="chat-stream" id="chatStream">' +
        agentMsg("Hi " + esc(state.name.split(" ")[0]) + " 👋 Paste a job description and I'll find your best-matched verified candidates. You can refine with follow-ups like <em>\"only 5+ years\"</em>, <em>\"must know Kubernetes\"</em> or <em>\"exclude blockchain\"</em>." +
          '<div class="suggest"><span class="sgg" data-sample>Paste sample JD</span><span class="sgg" data-quick="Senior ML engineer, PyTorch and NLP, 5+ years">ML / LLM role</span><span class="sgg" data-quick="Full-stack TypeScript engineer with React and Node">Full-stack TS</span></div>') +
      '</div><div class="chat-composer"><textarea id="chatInput" rows="1" placeholder="Paste a JD or ask the agent…"></textarea><button class="send" id="chatSend"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"></path></svg></button></div></div>' +
      '<aside class="chat-side"><section class="card pad"><div class="card-h" style="margin-bottom:12px;"><span class="ct">Search context</span></div><div style="font-size:13px;color:var(--ink-3);line-height:1.55;">The agent embeds your JD and ranks <b style="color:var(--ink);">verified candidates</b> by semantic match to their proof, blended with explicit skill overlap.</div></section>' +
        '<section class="card pad"><div class="card-h" style="margin-bottom:12px;"><span class="ct">How matching works</span></div><div style="display:flex;flex-direction:column;gap:11px;font-size:13px;color:var(--ink-2);"><div style="display:flex;gap:10px;"><span style="color:var(--acc);font-family:var(--mono);font-size:11px;">01</span>Parse must-have skills & seniority</div><div style="display:flex;gap:10px;"><span style="color:var(--acc);font-family:var(--mono);font-size:11px;">02</span>Vector search across candidate proof</div><div style="display:flex;gap:10px;"><span style="color:var(--acc);font-family:var(--mono);font-size:11px;">03</span>Rank, score & explain every match</div></div></section></aside></div>';
  }

  /* ---------------- AGENTIC SEARCH (live) ---------------- */
  function chatCardsHTML(designCands, role) {
    return '<div class="chat-cands">' + designCands.slice(0, 3).map((c) => '<div class="ccard" data-cand="' + c.id + '" data-role="' + role.id + '">' + ringHTML(c.jd) + '<div class="ci"><div class="cn">' + esc(c.name) + ' <span class="verified">✓</span></div><div class="ct">' + esc(c.tag) + '</div><div class="cmatch">' + c.match.filter((m) => m.status === "ok").length + "/" + c.match.length + " requirements · Signal " + c.signal + '</div></div><div class="cact"><button class="star-btn" data-act="shortlist" data-id="' + c.id + '" data-role="' + role.id + '" title="Shortlist"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l2.9 6 6.1.5-4.6 4 1.4 6L12 17l-5.8 2.5 1.4-6L3 9.5 9.1 9z"></path></svg></button></div></div>').join("") + "</div>";
  }
  function reqChipsHTML(spec) { const reqs = reqsFrom(spec); return reqs.length ? '<div class="chat-reqs">' + reqs.map((q) => '<span class="rq' + (q.must ? " must" : "") + '">' + esc(q.k) + "</span>").join("") + "</div>" : ""; }

  function runSearch(text) {
    if (state.busy) return; state.busy = true;
    chatAppend("chatStream", '<div class="msg user"><span class="mav">' + initials(state.name) + '</span><div class="bubble">' + (text.length > 60 ? '<div class="jd-pasted">' + esc(text) + "</div>" : esc(text)) + "</div></div>");
    const node = chatAppend("chatStream", agentMsg(stepsBlock("Reading your request…")));
    const finishSteps = animateSteps(node);
    let spec = null, results = [], reply = "";
    streamTurn(text, searchConv, {
      onConversation: (id) => { searchConv = id; },
      onSpec: (s) => { spec = s; },
      onResults: (r) => { results = r; },
      onMessage: (m) => { reply = m; },
      onError: (e) => { finishSteps(); node.querySelector(".bubble").innerHTML = '<span style="color:oklch(0.72 0.16 25)">⚠ ' + esc(e) + "</span>"; state.busy = false; },
    }).then(() => {
      if (state.busy === false) return; // errored
      finishSteps();
      const design = results.map((c) => toDesignCand(c, spec));
      let role = searchRole && ROLES.find((r) => r.id === searchRole);
      if (!role) {
        role = { id: "r" + (roleSeq++), title: roleTitle(spec, text), dept: "AI search", loc: (spec && spec.location) || "Any", status: "sourcing", posted: "just now", reqs: reqsFrom(spec, text), stats: { evaluated: design.length, matched: design.length, shortlisted: 0, contacted: 0, interview: 0, offer: 0 } };
        ROLES.unshift(role); searchRole = role.id; CONV[role.id] = searchConv;
      } else {
        role.reqs = reqsFrom(spec, text); role.stats.matched = design.length; role.stats.evaluated = design.length;
      }
      CANDS[role.id] = design; activeRole = role.id; CONV[role.id] = searchConv;
      const mustCt = ((spec && spec.must_have_skills) || []).length;
      let html = (reply ? esc(reply) : "Done — here are your closest matches.");
      if (design.length) {
        html = "Done. I extracted <b style=\"color:var(--ink)\">" + reqsFrom(spec).length + " requirements</b>" + (mustCt ? " (" + mustCt + " must-have)" : "") + " and ranked <b style=\"color:var(--acc)\">" + design.length + " candidates</b>." + reqChipsHTML(spec) + chatCardsHTML(design, role) +
          '<div class="suggest"><span class="sgg" data-goto="candidates" data-role="' + role.id + '">View all ' + design.length + '</span><span class="sgg" data-quick="only 5+ years experience">5+ years</span><span class="sgg" data-quick="exclude blockchain">Exclude blockchain</span></div>';
      } else { html = (reply ? esc(reply) : "No candidates matched.") + reqChipsHTML(spec) + '<div style="margin-top:8px;color:var(--ink-4);font-size:13px;">Try loosening the requirements.</div>'; }
      node.querySelector(".bubble").innerHTML = html;
      const s = document.getElementById("chatStream"); if (s) s.scrollTop = s.scrollHeight;
      if (window.__magicApply) window.__magicApply(node);
      state.busy = false; buildRail();
      if (design.length) toast("Search complete", design.length + " candidates ranked against your JD.");
    });
  }

  function runDock(text) {
    if (state.busy || !activeRole) return; state.busy = true;
    chatAppend("dockStream", '<div class="msg user"><span class="mav">' + initials(state.name) + '</span><div class="bubble">' + esc(text) + "</div></div>");
    const node = chatAppend("dockStream", agentMsg(stepsBlock("Refining…")));
    const finishSteps = animateSteps(node);
    let spec = null, results = [], reply = "";
    streamTurn(text, CONV[activeRole], {
      onConversation: (id) => { CONV[activeRole] = id; },
      onSpec: (s) => { spec = s; }, onResults: (r) => { results = r; }, onMessage: (m) => { reply = m; },
      onError: (e) => { finishSteps(); node.querySelector(".bubble").innerHTML = '<span style="color:oklch(0.72 0.16 25)">⚠ ' + esc(e) + "</span>"; state.busy = false; },
    }).then(() => {
      if (state.busy === false) return;
      finishSteps();
      const prevStages = {}; (CANDS[activeRole] || []).forEach((c) => { prevStages[c.id] = { stage: c.stage, messaged: c.messaged, started: c.started }; });
      const design = results.map((c) => { const d = toDesignCand(c, spec); if (prevStages[d.id]) Object.assign(d, prevStages[d.id]); return d; });
      CANDS[activeRole] = design;
      const role = ROLES.find((r) => r.id === activeRole); if (role) { role.reqs = reqsFrom(spec, text); role.stats.matched = design.length; }
      node.querySelector(".bubble").innerHTML = (reply ? esc(reply) : "Updated your shortlist.") + reqChipsHTML(spec) + '<div style="margin-top:8px;font-family:var(--mono);font-size:11px;color:var(--ink-4);">' + design.length + " candidates now match.</div>";
      const s = document.getElementById("dockStream"); if (s) s.scrollTop = s.scrollHeight;
      state.busy = false;
      refreshCandList(); buildRail();
    });
  }
  function refreshCandList() {
    const list = (CANDS[activeRole] || []).slice().sort((a, b) => b.jd - a.jd);
    if (!list.find((c) => c.id === selectedCand)) selectedCand = list[0] && list[0].id;
    const cl = document.getElementById("candList");
    if (cl) cl.innerHTML = list.map((c) => { const sl = c.stage !== "sourced"; return '<div class="cand-row' + (c.id === selectedCand ? " sel" : "") + '" data-cand="' + c.id + '">' + ringHTML(c.jd) + '<div class="ci"><div class="cn">' + esc(c.name) + ' <span class="verified">✓</span></div><div class="ct">' + c.match.filter((m) => m.status === "ok").length + "/" + c.match.length + " reqs · " + esc(c.loc.split(",")[0]) + '</div></div><svg class="cstar' + (sl ? " on" : "") + '" width="15" height="15" viewBox="0 0 24 24" fill="' + (sl ? "currentColor" : "none") + '" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l2.9 6 6.1.5-4.6 4 1.4 6L12 17l-5.8 2.5 1.4-6L3 9.5 9.1 9z"></path></svg></div>'; }).join("");
    const mid = document.getElementById("wsMid"); if (mid) mid.innerHTML = renderProfilePanel(list.find((c) => c.id === selectedCand));
    wireCandRows();
    if (window.__magicApply) window.__magicApply(document.querySelector(".workspace"));
  }

  /* ---------------- ROUTER ---------------- */
  let currentRoute = "roles";
  function route() {
    const hash = (location.hash || "#roles").slice(1);
    const [base, arg] = hash.split("/");
    currentRoute = (base === "candidates" || base === "pipeline") ? base + "/" + (arg || activeRole || "") : base;
    const view = document.getElementById("view");
    let html = "";
    if (base === "roles") html = renderRoles();
    else if (base === "candidates") html = renderCandidates(arg);
    else if (base === "pipeline") html = renderPipeline(arg);
    else if (base === "messages") html = renderMessages();
    else if (base === "search") html = renderSearch();
    else html = renderRoles();
    view.innerHTML = html; view.scrollTop = 0;
    buildRail(); wireView(base);
    if (window.__magicApply) window.__magicApply(view);
  }

  function wireComposer(inputId, sendId, run) {
    const input = document.getElementById(inputId), send = document.getElementById(sendId);
    if (!input || !send) return;
    const submit = () => { const v = input.value.trim(); if (!v) return; input.value = ""; input.style.height = "auto"; run(v); };
    send.onclick = submit;
    input.addEventListener("input", () => { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 120) + "px"; });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); } });
  }
  function wireCandRows() {
    document.querySelectorAll(".cand-row").forEach((r) => r.addEventListener("click", () => {
      selectedCand = r.dataset.cand;
      document.querySelectorAll(".cand-row").forEach((x) => x.classList.toggle("sel", x === r));
      const c = (CANDS[activeRole] || []).find((x) => x.id === selectedCand);
      const mid = document.getElementById("wsMid"); if (mid) { mid.innerHTML = renderProfilePanel(c); mid.scrollTop = 0; if (window.__magicApply) window.__magicApply(mid); }
    }));
  }
  function wireView(base) {
    document.querySelectorAll(".role-card").forEach((c) => c.addEventListener("click", () => { selectedCand = null; location.hash = "candidates/" + c.dataset.role; }));
    if (base === "search") wireComposer("chatInput", "chatSend", runSearch);
    if (base === "candidates") {
      wireComposer("dockInput", "dockSend", runDock); wireCandRows();
      const mn = document.getElementById("wsMin"), mnv = document.getElementById("wsMinV");
      if (mn) mn.addEventListener("input", () => { mnv.textContent = mn.value + "%+"; document.querySelectorAll(".cand-row").forEach((row) => { const c = (CANDS[activeRole] || []).find((x) => x.id === row.dataset.cand); row.style.display = c && c.jd >= +mn.value ? "" : "none"; }); });
    }
    if (base === "messages") {
      document.querySelectorAll(".thread").forEach((t) => t.addEventListener("click", () => { activeThread = t.dataset.thread; const th = THREADS.find((x) => x.id === activeThread); if (th) th.unread = false; route(); }));
      const mi = document.getElementById("msgInput"), ms = document.getElementById("msgSend"), body = document.getElementById("convBody");
      const sendMsg = () => { const v = mi.value.trim(); if (!v) return; const b = document.createElement("div"); b.className = "cmsg me"; b.innerHTML = esc(v) + '<span class="ct">Just now</span>'; body.appendChild(b); body.scrollTop = body.scrollHeight; mi.value = ""; const th = THREADS.find((t) => t.id === activeThread); if (th) { th.msgs.push({ who: "me", t: v, time: "Just now" }); th.preview = v; } };
      if (ms) ms.onclick = sendMsg;
      if (mi) mi.addEventListener("keydown", (e) => { if (e.key === "Enter") sendMsg(); });
    }
  }

  /* ---------------- global actions ---------------- */
  function findCand(id, roleId) { const r = roleId || activeRole; return (CANDS[r] || []).find((c) => c.id === String(id)); }
  document.addEventListener("click", function (e) {
    const sgg = e.target.closest(".sgg");
    if (sgg) {
      if (sgg.dataset.sample !== undefined) runSearch(SAMPLE_JD);
      else if (sgg.dataset.quick) { if (document.getElementById("dockStream")) runDock(sgg.dataset.quick); else runSearch(sgg.dataset.quick); }
      else if (sgg.dataset.dock) runDock(sgg.dataset.dock);
      else if (sgg.dataset.goto === "candidates") { selectedCand = null; location.hash = "candidates/" + (sgg.dataset.role || activeRole); }
      return;
    }
    const cc = e.target.closest(".ccard");
    if (cc && cc.dataset.cand && !e.target.closest("[data-act]")) { selectedCand = cc.dataset.cand; location.hash = "candidates/" + (cc.dataset.role || activeRole); return; }
    const a = e.target.closest("[data-act]"); if (!a) return;
    const act = a.dataset.act, id = a.dataset.id;
    const c = findCand(id, a.dataset.role);
    if (act === "shortlist") {
      const on = a.classList.toggle("on"); const svg = a.querySelector("svg"); if (svg) svg.setAttribute("fill", on ? "currentColor" : "none");
      if (c) { if (on) { if (c.stage === "sourced") c.stage = "shortlisted"; c.started = true; } else { c.stage = "sourced"; c.started = false; } const role = ROLES.find((r) => r.id === (a.dataset.role || activeRole)); if (role) role.stats.shortlisted = (CANDS[role.id] || []).filter((x) => x.stage !== "sourced").length; toast(on ? "Shortlisted" : "Removed", c.name + (on ? " added to pipeline." : " removed.")); }
      const rowStar = document.querySelector('.cand-row[data-cand="' + id + '"] .cstar'); if (rowStar) { rowStar.classList.toggle("on", on); rowStar.setAttribute("fill", on ? "currentColor" : "none"); }
      buildRail();
    } else if (act === "message" && c) {
      let th = THREADS.find((t) => t.id === c.id);
      if (!th) { const role = ROLES.find((r) => r.id === activeRole); th = { id: c.id, name: c.name, initials: c.initials, role: (role && role.title) || "Candidate", unread: false, time: "now", preview: "New conversation", msgs: [] }; THREADS.unshift(th); c.messaged = true; }
      activeThread = c.id; location.hash = "messages";
    } else if (act === "similar" && c) { location.hash = "candidates/" + activeRole; runDock("more like " + c.name); }
  });

  /* ---------------- login ---------------- */
  function showApp() { document.getElementById("view-login").classList.add("hidden"); document.getElementById("app").style.display = "grid"; if (!location.hash) location.hash = "#roles"; else route(); }
  function showLogin() { document.getElementById("view-login").classList.remove("hidden"); document.getElementById("app").style.display = "none"; }
  function logout() { localStorage.removeItem(TKEY); localStorage.removeItem("hr_name"); state.token = null; ROLES = []; THREADS = []; Object.keys(CANDS).forEach((k) => delete CANDS[k]); showLogin(); }
  async function doLogin() {
    const email = document.getElementById("loginEmail").value.trim();
    const pass = document.getElementById("loginPass").value;
    const name = document.getElementById("loginName").value.trim();
    const errEl = document.getElementById("loginErr"); errEl.style.display = "none";
    if (!email || !pass) { errEl.textContent = "Enter your email and password."; errEl.style.display = "block"; return; }
    const btn = document.getElementById("loginBtn"); btn.style.opacity = ".6"; btn.style.pointerEvents = "none";
    try {
      let r;
      try { r = await api("/auth/login", { method: "POST", body: { email, password: pass } }); }
      catch (_) { r = await api("/auth/register", { method: "POST", body: { email, password: pass, name: name || email.split("@")[0] } }); }
      state.token = r.access_token; state.name = r.name || name || email.split("@")[0];
      localStorage.setItem(TKEY, state.token); localStorage.setItem("hr_name", state.name);
      showApp();
    } catch (e) { errEl.textContent = e.message || "Could not sign in."; errEl.style.display = "block"; }
    finally { btn.style.opacity = ""; btn.style.pointerEvents = ""; }
  }

  /* ---------------- init ---------------- */
  applyTheme(localStorage.getItem(THEME_KEY) || "dark");
  window.addEventListener("hashchange", () => { if (!document.getElementById("view-login").classList.contains("hidden")) return; route(); });
  document.getElementById("loginBtn").addEventListener("click", (e) => { e.preventDefault(); doLogin(); });
  ["loginEmail", "loginPass", "loginName"].forEach((id) => { const el = document.getElementById(id); el && el.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); doLogin(); } }); });
  const menu = document.getElementById("menu"); if (menu) menu.addEventListener("click", () => document.getElementById("rail").classList.toggle("open"));
  if (state.token) showApp(); else showLogin();
})();
