/* Wheel Climbs — hangboard prescriptions for each phase and week.
   Hangboard only (no lifts) so the shoulders stay engaged. Half crimp is the main grip, front-three open
   drag the second; both use the same hang lengths, effort and 3 min rest between sets.
   Session names match the workouts in the training app, so they can be run from its timer. */
WC.FB = {
  tiers: {
    foundation: { s: 30, name: 'Foundation', eff: 'moderate: finish each hang with about 10 s to spare' },
    strength:   { s: 10, name: 'Strength',   eff: 'hard: you could hold about 3 s longer' },
    max:        { s: 7,  name: 'Max',        eff: 'hard: 1–2 s left in the tank' },
    peak:       { s: 5,  name: 'Peak',       eff: 'maximal: nothing left at 5 s' },
    easy:       { s: 7,  name: 'Easy',       eff: 'easy, about 5/10' },
  },
  // Starting load for each tier as a share of the max-hang test's total load (bodyweight + added),
  // shown as a range of ± band lb. Will's own rule of thumb, not from the course; change freely.
  loadPct: { foundation: 0.585, strength: 0.84, max: 0.875, peak: 0.925, easy: 0.675 },
  loadBand: { foundation: 7.5, strength: 5, max: 5, peak: 5, easy: 5 },
};
// Latest max-hang test per grip from strength.json. A past week only sees tests from before it.
WC.hangTests = function (ST, mondayIso, isPast) {
  if (!ST || !ST.sessions || !ST.bodyweight_kg) return null;
  const out = {};
  for (const s of ST.sessions) {
    if (!s.date || (isPast && s.date >= mondayIso)) continue;
    for (const e of s.entries || []) {
      if (e.key !== 'hang_test' || e.added_kg == null) continue;
      const g = e.grip === 'f3' ? 'f3' : 'half';
      if (!out[g] || s.date > out[g].date) out[g] = { date: s.date, added_kg: e.added_kg };
    }
  }
  if (!out.half && !out.f3) return null;
  out.bw_kg = ST.bodyweight_kg;
  return out;
};
// "−60 to −45 lb" for one grip and tier.
WC.loadRange = function (tests, grip, tier) {
  const t = tests && tests[grip], pct = WC.FB.loadPct[tier];
  if (!t || pct == null) return null;
  const LB = 2.2046226, bw = tests.bw_kg * LB, total = bw + t.added_kg * LB;
  const r = (x) => Math.round(x / 2.5) * 2.5;
  const mid = r(pct * total - bw);
  const fmt = (x) => (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x);
  const b = WC.FB.loadBand[tier] || 5;
  return `${fmt(mid - b)} to ${fmt(mid + b)} lb`;
};
// Which tier this week, and how many sets of each grip. Strength (10 s) → Max (7 s) → Peak (5 s) through the year;
// deload weeks and maintenance phases drop to Easy.
WC.fingers = function (phaseKey, wk) {
  const block = Math.ceil(wk.weekNo / 4);
  if (wk.deload) return { tier: 'easy', half: 6, f3: 4 };
  switch (phaseKey) {
    case 'prep1': return { tier: 'foundation', half: 6, f3: 4, f3tier: 'easy' };
    case 'base1': return block === 1 ? { tier: 'strength', half: 5, f3: 3 } : { tier: 'max', half: 5, f3: 3 };
    case 'base2': return { tier: 'max', half: 4, f3: 2 };
    case 'build1': return { tier: 'easy', half: 6, f3: 4 };
    case 'base3': return { tier: 'strength', half: 5, f3: 3 };
    case 'build2': return wk.weekNo <= 2 ? { tier: 'max', half: 5, f3: 3 } : { tier: 'peak', half: 4, f3: 4 };
    case 'taper2': case 'peak2': return { tier: 'easy', half: 4, f3: 2 };
    default: return null;
  }
};
// Hangboard block for a session card, one bullet per line ("\n"-separated; the plan page renders them as a list).
WC.fingerText = function (f, tests) {
  if (!f) return '';
  const T = WC.FB.tiers, t = T[f.tier], t3 = T[f.f3tier || f.tier];
  const lh = WC.loadRange(tests, 'half', f.tier), l3 = f.f3 ? WC.loadRange(tests, 'f3', f.f3tier || f.tier) : null;
  const lines = [`Hangboard (app: Half 4 – Hang – ${t.name}${f.f3 ? `, F3 Open – Hang – ${t3.name}` : ''})`];
  if (!['easy', 'foundation'].includes(f.tier)) lines.push('Recruitment: half crimp 5 s × 6, very easy → challenging, 2 min rest');
  lines.push(`Half crimp ${f.half} × ${t.s} s on 20 mm${lh ? `, start ${lh}` : ''}`);
  if (f.f3) lines.push(`Front three ${f.f3} × ${t3.s} s${f.f3tier ? ' easy' : ''}${l3 ? `, start ${l3}` : ''}`);
  lines.push(`3 min rest; ${t.eff.replace('you could', 'could').replace('about ', '~')}`);
  if (lh || l3) {
    const dates = [lh && tests.half.date, l3 && tests.f3.date].filter(Boolean).sort();
    lines.push(`Loads from ${d3.timeFormat('%b %-d')(new Date(dates[dates.length - 1] + 'T12:00:00'))} test; adjust to effort`);
  }
  lines.push(`Log: “half crimp hang 20mm +Xlb ${f.half}x${t.s}s”${f.f3 ? `, “f3 open hang 20mm +Xlb ${f.f3}x${t3.s}s”` : ''}`);
  return lines.join('\n');
};
