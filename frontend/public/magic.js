/* ============================================================
   Origin — Magic UI–style enhancements (progressive, tasteful)
   Adapted for the live SPA: exposes window.__magicApply() so it can
   re-run after each view render. Effects are idempotent (dataset
   guards) and settle on the natural visible state. No-op under
   prefers-reduced-motion.
     - NumberTicker : scores / percents count up on reveal
     - BlurFade     : staggered blur+rise entrance
     - Shimmer      : moving sheen on primary buttons
     - ShineBorder  : animated gradient hairline on signature panels
   ============================================================ */
(function () {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const EASE = "cubic-bezier(0.22,1,0.36,1)";

  /* ---------------- NUMBER TICKER ---------------- */
  function parseStat(text) {
    const m = (text || "").trim().match(/^([^\d-]*)(-?[\d,]*\.?\d+)([^\d]*)$/);
    if (!m) return null;
    const raw = m[2].replace(/,/g, "");
    if (raw === "") return null;
    const value = parseFloat(raw);
    if (!isFinite(value)) return null;
    const decimals = (raw.split(".")[1] || "").length;
    const grouped = m[2].includes(",");
    return { prefix: m[1], value, decimals, suffix: m[3], grouped };
  }
  function fmt(n, p) {
    let s = n.toFixed(p.decimals);
    if (p.grouped) s = Number(s).toLocaleString("en-US", { minimumFractionDigits: p.decimals, maximumFractionDigits: p.decimals });
    return p.prefix + s + p.suffix;
  }
  function tick(el) {
    if (el.dataset.ticked) return; el.dataset.ticked = "1";
    const p = parseStat(el.textContent);
    if (!p || p.value === 0) return;
    if (reduce) { el.textContent = fmt(p.value, p); return; }
    const dur = 1000, t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / dur);
      const eased = 1 - Math.pow(1 - k, 3);
      el.textContent = fmt(p.value * eased, p);
      if (k < 1) requestAnimationFrame(step); else el.textContent = fmt(p.value, p);
    };
    el.textContent = fmt(0, p);
    requestAnimationFrame(step);
  }
  const TICK_SEL = ".rv, .sp, .asn, .fn, .nav-item .count, .ws-facet .fh span:last-child";

  function applyTicker(root) {
    const els = [...(root || document).querySelectorAll(TICK_SEL)].filter((el) => !el.dataset.ticked);
    if (!els.length) return;
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => { if (en.isIntersecting) { tick(en.target); io.unobserve(en.target); } });
    }, { threshold: 0.4 });
    els.forEach((el) => io.observe(el));
  }

  /* ---------------- BLUR FADE (staggered entrance) ---------------- */
  const REVEAL_SEL = ".card, .role-card, .ws-facet, .cand-row, .ccard, .wp-repo, .wp-sec, .job-card";
  function applyBlurFade(root) {
    if (reduce) return;
    const els = [...(root || document).querySelectorAll(REVEAL_SEL)]
      .filter((el) => !el.closest(".rail") && !el.dataset.mgReveal);
    if (!els.length) return;
    const io = new IntersectionObserver((entries, obs) => {
      const vis = entries.filter((e) => e.isIntersecting).sort((a, b) =>
        a.target.compareDocumentPosition(b.target) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
      vis.forEach((e, i) => {
        const el = e.target; el.dataset.mgReveal = "1";
        el.animate(
          [{ opacity: 0, filter: "blur(7px)", transform: "translateY(12px)" }, { opacity: 1, filter: "blur(0px)", transform: "translateY(0)" }],
          { duration: 540, delay: Math.min(i, 6) * 52, easing: EASE }
        );
        obs.unobserve(el);
      });
    }, { threshold: 0.08 });
    els.forEach((el) => io.observe(el));
    setTimeout(() => els.forEach((el) => { el.dataset.mgReveal = "1"; }), 2500);
  }

  /* ---------------- SHIMMER on primary buttons ---------------- */
  function applyShimmer(root) {
    if (reduce) return;
    (root || document).querySelectorAll(".btn-acc").forEach((b) => {
      if (b.dataset.shimmer) return; b.dataset.shimmer = "1"; b.classList.add("mg-shimmer");
    });
  }

  /* ---------------- SHINE BORDER on signature panels ---------------- */
  function applyShine(root) {
    (root || document).querySelectorAll(".ws-right").forEach((c) => c.classList.add("mg-shine"));
  }

  window.__magicApply = function (root) {
    applyShimmer(root);
    applyShine(root);
    applyTicker(root);
    applyBlurFade(root);
  };

  // initial pass (login screen)
  window.__magicApply();
})();
