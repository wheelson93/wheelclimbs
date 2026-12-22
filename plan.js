/* Wheel Climbs — weekly plan. Built in the browser from aerobic.json + ticks.csv. */
(async function () {
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const [D, tickText, AV, ST, RD] = await Promise.all([
    fetch('aerobic.json', { cache: 'no-cache' }).then((r) => r.json()),
    fetch('ticks.csv', { cache: 'no-cache' }).then((r) => r.text()),
    fetch('availability.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch('strength.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch('readiness.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  const T = D.thresholds;
  const DAY = 864e5;
  const iso = (d) => d3.timeFormat('%Y-%m-%d')(d);
  const today = d3.timeDay(new Date());
  const curMonday = d3.timeMonday(today);
  // ?w=YYYY-MM-DD shows any week of the season; future weeks are projected as if the plan in between gets done.
  const wParam = new URLSearchParams(location.search).get('w');
  const monday = wParam && /^\d{4}-\d{2}-\d{2}$/.test(wParam) ? d3.timeMonday(new Date(wParam + 'T12:00:00')) : curMonday;
  const isFuture = monday > curMonday, isPast = monday < curMonday, isNow = !isFuture && !isPast;
  const days = d3.range(7).map((i) => d3.timeDay.offset(monday, i));
  const ticks = d3.csvParse(tickText);
  const acts = D.activities || [];
  const sessions = D.sessions || [];
  const z2lo = T.aet - 15, z2hi = T.aet;
  $('#updated').textContent = d3.timeFormat('%b %-d, %Y')(new Date(D.updated + 'T12:00:00'));

  // ---------- phase ----------
  const PHASES = WC.phases;
  const dt = (x) => new Date(x + 'T12:00:00');
  // Everything that shapes the week is read as of Monday, so syncing this week's sessions doesn't rewrite the plan midweek.
  const phase = WC.phaseOn(iso(monday));
  const nextPhase = PHASES[PHASES.indexOf(phase) + 1] || phase;
  const WK = WC.weekInfo(iso(monday)); // week of phase, deload, test week
  const restWk = WK.rest;
  const deload = WK.deload && !restWk, testWeek = WK.test && WK.phase === phase && !restWk;
  const volFactor = deload ? 0.5 : phase.type === 'taper' ? 0.6 : phase.type === 'recover' ? 0.7 : 1;

  // ---------- recent load ----------
  const round15 = (m) => Math.round(m / 15) * 15;
  const within = (dateStr, from, to) => dateStr >= iso(from) && dateStr < iso(to);
  const fourAgo = d3.timeWeek.offset(monday, -4);
  // Weekly aerobic minutes: logged for past weeks, the planned target from this week on (memoized walk forward).
  const wkKey = (m) => iso(m), tgtMemo = {};
  const actualMin = (m) => d3.sum(acts.filter((a) => within(a.date, m, d3.timeWeek.offset(m, 1))), (a) => a.moving_min || 0);
  const weekMin = (m) => (m < curMonday ? actualMin(m) : targetFor(m));
  function targetFor(m) {
    const k = wkKey(m); if (tgtMemo[k] != null) return tgtMemo[k];
    const ph = WC.phaseOn(k), wi = WC.weekInfo(k);
    const vf = wi.rest ? 0.35 : wi.deload ? 0.5 : ph.type === 'taper' ? 0.6 : ph.type === 'recover' ? 0.7 : 1;
    const avg4 = d3.sum(d3.range(1, 5), (j) => weekMin(d3.timeWeek.offset(m, -j))) / 4;
    return (tgtMemo[k] = round15(Math.min(ph.aerCap || 360, Math.max(90, round15(avg4 * 1.2))) * vf));
  }
  const aerMin4 = d3.sum(d3.range(1, 5), (j) => weekMin(d3.timeWeek.offset(monday, -j))) / 4;
  const climbDates = new Set([...sessions.filter((s) => s.sport === 'RockClimbing').map((s) => s.date), ...ticks.map((t) => t.Date)]);
  const climbs4 = isFuture ? (phase.climbs || 2) : [...climbDates].filter((d) => within(d, fourAgo, monday)).length / 4;
  const aerTarget = round15(Math.min(phase.aerCap || 360, Math.max(90, round15(aerMin4 * 1.2))) * volFactor);
  const midMin = Math.max(40, round15(aerTarget * (1 - (phase.longShare || 0.6))));
  let longMin = Math.max(60, aerTarget - midMin);
  const vertTarget = Math.round((longMin / 60) * 600 / 100) * 100;
  // Drift test every 4 weeks while AeT is more than 10% below AnT (base still building), otherwise every 6.
  const retestDays = (T.ant - T.aet) / T.ant > 0.10 ? 28 : 42;
  const dueOn = (m, lt) => !['taper', 'peak'].includes(WC.phaseOn(iso(m)).type) && (!lt || lt.protocol !== 'test' || (d3.timeDay.offset(m, 6) - new Date(lt.date + 'T12:00:00')) / DAY >= retestDays); // due if it comes due by Sunday
  let lastTest = (D.drift_tests || []).filter((t) => t.date < iso(isFuture ? curMonday : monday)).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  // Future weeks: assume each test gets done on the Wednesday of the week it comes due.
  if (isFuture) for (let m = curMonday; m < monday; m = d3.timeWeek.offset(m, 1)) if (dueOn(m, lastTest) && !WC.weekInfo(iso(m)).rest) lastTest = { date: iso(d3.timeDay.offset(m, 2)), protocol: 'test' };
  const testDue = !restWk && dueOn(monday, lastTest);
  const climbTarget = phase.climbs || 2;
  const easeIn = climbs4 < 1;

  // ---------- templates (Mon..Sun) ----------
  const Z2 = (min, extra) => ({ kind: 'aerobic', title: 'Zone 2', detail: `${min} min at ${z2lo}–${z2hi} bpm. Incline walk, stair stepper or easy trail. Walk the hills if HR climbs past ${z2hi}.${extra ? ' ' + extra : ''}`, min });
  const DRIFT = { kind: 'drift', title: 'Drift test', detail: `15 min warm-up, then 60 min (40 at the very least) at one steady pace starting around ${T.aet} bpm on a flat loop, or a treadmill at 1% to jog or 10% to hike. Don't speed up or slow down. Name it “Drift test” in Strava and the site scores it overnight.`, min: 75 };
  const LONG = { kind: 'aerobic', title: 'Long day', detail: `${Math.floor(longMin / 60)}h${longMin % 60 ? ' ' + (longMin % 60) + 'm' : ''} hike with ~${vertTarget.toLocaleString()} ft of vert, mostly under ${z2hi} bpm. North Table, Galbraith or Mt Falcon all work close to home.`, min: longMin };
  // Alpine endurance (Training for the New Alpinism, applied). Goal-day numbers live in phases.js (goals.exum.vertFt / packLb).
  const BWlb = Math.round(((ST && ST.bodyweight_kg) || 81) * 2.2046);
  const gVert = WC.goals.exum.vertFt || 5000, gPack = WC.goals.exum.packLb || 30;
  const lb5 = (x) => Math.max(5, Math.round(x / 5) * 5), ft100 = (x) => Math.round(x / 100) * 100;
  const adGap = (T.ant - T.aet) / T.ant;       // AeT within ~10% of AnT = aerobic base ready for Zone 3 work
  const baseReady = adGap <= 0.10;
  const blk8 = ((WK.weekNo - 1) % 8) + 1;
  const z3lo = T.ant - 15, z3hi = T.ant - 3;
  // Long day: no pack in Base 1; Base 2 carries a light day pack only (~10% of bodyweight, max 15 lb), since the heavy loading lives in the weekly carry; Build carries goal vertical with a growing share of the goal pack.
  let longPack = 0, longVert = vertTarget, longNote = '';
  if (phase.key === 'base2') longPack = Math.min(15, lb5(BWlb * 0.10));
  if (phase.key === 'build1') {
    longVert = gVert; longPack = lb5(gPack * (WK.weekNo <= 2 ? 0.5 : WK.weekNo === 3 ? 0.6 : 1));
    if (WK.weekNo === 5) longNote = ` Back-to-back big days if you can: about ${ft100(gVert * 1.5).toLocaleString()} ft over the two days with the full pack.`;
    if (WK.weekNo === 6) longNote = ' Dress rehearsal: a big Colorado peak at goal-day vertical, full pack, all-day easy pace.';
  }
  if (deload) { longPack = longPack ? lb5(longPack / 2) : 0; longVert = ft100(longVert * 0.6); }
  // Build sets vert from the goal, so size the time from the vert: ~1,000 ft/h up with a pack at Zone 2, ~2,000 ft/h down.
  const longByVert = phase.key === 'build1' && round15((longVert / 1000 + longVert / 2000) * 60) > longMin;
  if (longByVert) { longMin = round15((longVert / 1000 + longVert / 2000) * 60); LONG.min = longMin; }
  // Long-day hike picks within ~1 h of Arvada. mi/vert are round-trip; drive is minutes from Olde Town; months = when it's usually in shape.
  const ALL = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const HIKES = [
    { name: 'North Table Mountain loop', mi: 7, vert: 1000, drive: 15, months: ALL, tip: 'muddy after snowmelt' },
    { name: 'Mount Galbraith loop', mi: 4.2, vert: 1000, drive: 20, months: ALL },
    { name: 'Mount Sanitas loop', mi: 3.2, vert: 1300, drive: 30, months: ALL, ice: true },
    { name: 'Royal Arch', mi: 3.4, vert: 1400, drive: 35, months: ALL, ice: true },
    { name: 'Mount Morrison', mi: 3.4, vert: 2000, drive: 30, months: ALL, tip: 'steep, hands on rock near the top' },
    { name: 'Mount Falcon from Morrison (east loop)', mi: 9, vert: 2100, drive: 30, months: ALL },
    { name: 'Green Mountain via Gregory Canyon & Ranger', mi: 4.7, vert: 2300, drive: 35, months: ALL, ice: true },
    { name: 'Bear Peak via Fern Canyon (NCAR)', mi: 8, vert: 2850, drive: 35, months: ALL, ice: true },
    { name: 'South Boulder Peak via Shadow Canyon', mi: 7.8, vert: 2950, drive: 35, months: ALL, ice: true },
    { name: 'James Peak via St. Mary’s Glacier', mi: 8, vert: 2950, drive: 55, months: [6, 7, 8, 9, 10], tip: 'alpine: start early, off the summit by noon' },
    { name: 'Grays & Torreys (summer trailhead)', mi: 8.5, vert: 3600, drive: 60, months: [6, 7, 8, 9], tip: '14ers: start early, off the summits by noon' },
    { name: 'Mount Morrison twice', mi: 6.8, vert: 4000, drive: 30, months: ALL, tip: 'lap it: steep, close, easy to bail' },
    { name: 'Bear Peak + Green Mountain from NCAR', mi: 11, vert: 4000, drive: 35, months: [4, 5, 6, 7, 8, 9, 10, 11] },
    { name: 'Grays & Torreys from Bakerville, walking the road', mi: 13.6, vert: 5000, drive: 55, months: [6, 7, 8, 9], tip: 'Exum-sized day at altitude; start early' },
    { name: 'Boulder Skyline Traverse', mi: 16.7, vert: 5700, drive: 35, months: [5, 6, 7, 8, 9, 10], tip: 'point to point: shuttle or a ride back' },
  ];
  const mon = monday.getMonth() + 1;
  const miss = (h) => (h.vert < longVert ? 1.5 : 1) * Math.abs(h.vert - longVert); // coming up short counts more than going a bit over
  const near = HIKES.filter((h) => h.months.includes(mon)).sort((a, b) => miss(a) - miss(b));
  const fit = near.filter((h) => h.vert >= longVert * 0.7 && h.vert <= longVert * 1.35);
  const pool = (fit.length ? fit : near).slice(0, 3);
  const close = pool.filter((h) => Math.abs(h.vert - longVert) <= longVert * 0.15); // rotate among close matches for variety
  const hike = close.length > 1 ? close[(WK.weekNo - 1) % close.length] : pool[0], hikeAlt = pool.find((h) => h !== hike);
  const wintry = [11, 12, 1, 2, 3, 4].includes(mon);
  const hikeLine = (h) => { const notes = [h.ice && wintry ? 'bring microspikes' : '', h.tip || ''].filter(Boolean).join('; '); return `${h.name} (${h.mi} mi, ~${h.vert.toLocaleString()} ft, ${h.drive} min away${notes ? '; ' + notes : ''})`; };
  LONG.detail = `${Math.floor(longMin / 60)}h${longMin % 60 ? ' ' + (longMin % 60) + 'm' : ''} hike with ~${longVert.toLocaleString()} ft of vert${longPack ? (phase.key === 'base2' ? `, with a light day pack (about ${longPack} lb)` : `, carrying ${longPack} lb (water jugs work: 8 lb a gallon)`) : ''}, mostly under ${z2hi} bpm (you should be able to breathe through your nose).${longNote} This week: ${hikeLine(hike)}.${hikeAlt ? ` Or ${hikeLine(hikeAlt)}.` : ''}${hike.vert < longVert * 0.85 ? ' Add an extra loop or lap to reach the vert.' : ''}`;
  // Midweek aerobic session by phase.
  let MID = Z2(midMin);
  if (phase.key === 'base1' && !deload) {
    MID = baseReady && blk8 >= 5 && blk8 <= 7
      ? { kind: 'aerobic', title: 'Hill climb · Zone 3', detail: `${midMin} min: warm up 15 min, then 3–4 × 10 min of sustained uphill at ${z3lo}–${z3hi} bpm with easy walking down between. Stair stepper works.`, min: midMin }
      : { kind: 'aerobic', title: 'Steep uphill · Zone 1', detail: `${midMin} min on the steepest sustained terrain you have (stair stepper on incline, Mt Sanitas, Green Mountain), at the top of ${z2lo}–${z2hi} bpm. Steep and slow beats flat and fast.`, min: midMin };
  }
  if (phase.key === 'base2' && !deload) {
    const v = ft100(gVert * (0.5 + 0.5 * Math.min(1, (WK.weekNo - 1) / 10))), pk = lb5(BWlb * Math.min(0.25, 0.10 + 0.05 * Math.floor((WK.weekNo - 1) / 3)));
    MID = { kind: 'aerobic', title: 'Water-jug carry', detail: `Muscular endurance: ${v.toLocaleString()} ft of steep uphill with ${pk} lb, in the boots you'll wear on ${WC.goals.exum.short}. Pick genuinely steep ground (30–60% grade, steeper than most trails). Your legs should burn while you can still talk; if breathing is what slows you, the hill is too flat or you are going too fast.${baseReady ? '' : ` Your aerobic base is still catching up, so if your heart rate sits above ${z2hi} for more than a few minutes, take weight out rather than push through.`} Pour the water out on top and walk down easy. Keep the next two days easy for the first few weeks. No hill? 12-inch box step-ups, ${v.toLocaleString()} steps.`, min: Math.max(midMin, Math.round(v / 1000 * 25)) };
  }
  if (phase.key === 'build1' && !deload) {
    const v = ft100(gVert * (WK.weekNo <= 3 ? 0.5 : 0.75)), pk = lb5(gPack * (WK.weekNo <= 3 ? 0.75 : 1));
    MID = { kind: 'aerobic', title: 'Hill climb · Zone 3, boots + pack', detail: `${v.toLocaleString()} ft of sustained uphill (repeats on a shorter hill are fine) with ${pk} lb, in mountain boots, hard but steady at ${z3lo}–${z3hi} bpm. This is the hardest aerobic session of the week; keep the day before and after easy.`, min: Math.max(midMin, Math.round(v / 1000 * 30)) };
  }
  const boxTest = `Test first: box step test, 1,000 steps on a 12-in box in boots, ${lb5(BWlb * 0.2)} lb pack (20% BW), fastest sustainable pace`;
  if (testWeek && !testDue) MID = { kind: 'aerobic', title: 'AnT test', detail: `Threshold time trial, ideally after 3 easy days: 15 min easy warm-up, then 30 min solo as hard as you can hold evenly, on a steep uphill hike or a treadmill at 15%. Pace it so you don't blow up early. Stop the recording the moment the 30 min ends and name it "AnT test" in Strava; the site takes your average HR over the whole 30 min as your anaerobic threshold (now ${T.ant}${T.ant_measured ? '' : ', estimated'}).`, min: 60 };
  // Flexibility (names match the training app). Same two targets all block, twice a week, so they can be measured and progressed; deload, taper and peak weeks just maintain.
  const flexEasy = deload || ['taper', 'peak'].includes(phase.type);
  const FLEX = flexEasy ? 'Flexibility Maintenance'
    : 'on two rest days this week, Side Split – L1 and Glutes and Hamstrings (same pair all block; on the first of each block log "side split ___cm" and "pancake ___cm"). Ankle Flexibility only if your ankles feel stiff';
  const REST = (t, det) => ({ kind: 'rest', title: t || 'Rest', detail: det || `Off, or an easy walk. Flexibility: ${FLEX}. If fingers feel good, the Abrahangs protocol: 10 min of 10 s hangs across grips at very easy effort, feet on the ground. Any morning with 10 min: Morning Mobility or Pulses and Kicks.` });
  // Strength: pick the two areas trained least recently (from strength.json), so the benchmarks move evenly.
  const fingersOnWall = ['prep1', 'base1', 'base2', 'base3', 'build2'].includes(phase.key);
  // Strength-day areas, built from the training app's Conditioning workouts and circuits (names match the app).
  // Base phases run 4 × 6 strength sets; build phases switch pulling to max-strength negatives and power pulls.
  const buildPhase = ['build1', 'build2'].includes(phase.key);
  const fallBuild = ['base3', 'build2', 'taper2', 'peak2'].includes(phase.key);
  const sBlk = Math.ceil(WK.weekNo / 4), oddWk = WK.weekNo % 2 === 1;
  const easyCore = deload || ['taper', 'peak', 'recover'].includes(phase.type);
  const early = ['fall', 'prep1'].includes(phase.key) || (phase.key === 'base1' && sBlk === 1);
  const midCore = phase.key === 'base1';
  const coreTxt = easyCore ? 'Floor Core Conditioning 1'
    : early ? `${WK.weekNo <= 2 ? 'Core – Bar Build 1' : 'Core – Bar Build 2'}, then Core – 3`
    : midCore ? 'Core – Bar Strength 1, then Floor Core 1'
    : `Core – Bar Strength 2, then ${oddWk ? 'Floor Core 2' : 'Core 8'}`;
  const pullWarm = fallBuild ? '1 Arm Activations' : 'Activations';
  const pullMain = buildPhase ? 'Negatives – Max Strength, then Power Pull Ups'
    : sBlk % 2 === 0 ? 'Vacuum Backed'
    : 'Pull Ups – Strength, Low Row – Strength';
  const pushTxt = (oddWk ? 'Bullet Proof Shoulders' : 'Compression Strength') + ', then Sleeper Stretch and Shoulder Dislocations';
  const legsTxt = buildPhase ? 'Power Generation (legs)'
    : sBlk % 3 === 2 ? 'Tension Builder'
    : sBlk % 3 === 0 ? 'Powerlifting (legs only: deadlift, back squat)'
    : 'Goblet Squat – Strength, Kettlebell Swings – Strength, TRX Hamstring Curl';
  const forearmTxt = oddWk ? 'Heavy Roller Extensor' : 'Forearm Dumbbell Curls';
  // Strava log lines for the strength day: names the parser (strength_log.py) recognizes, prefilled from the last
  // time each was logged. Sets follow the week (2 on deload/maintenance weeks, otherwise the app's 4).
  const nS = deload || buildPhase ? 2 : 4;
  const LOGS = {
    pull: [fallBuild ? '1 arm activations 4x7s/side' : 'activations 4x7s'].concat(buildPhase ? [`negatives +__lb ${nS}x3`, `power pull ups ${nS}x3`]
      : sBlk % 2 === 0 ? [`bent over row __lb ${nS}x6`, `wide pull ups ${nS}x6`, `bent over fly __lb ${nS}x6`]
      : [`pull ups +__lb ${nS}x6`, `low row __lb ${nS}x6`]),
    push: oddWk ? [`arnold press __lb ${nS}x6`, `shoulder shrug __lb ${nS}x6`, `prone shoulder rotations __lb ${nS}x6`]
      : [`bench press __lb ${nS}x6`, `incline chest press __lb ${nS}x6`, `lock offs ${nS}x10s`],
    core: easyCore ? ['crunches 2x__', 'side plank 2x__s/side', 'plank 2x__s']
      : early || midCore ? ['leg raises 2x__', 'window wipers 2x__', 'l-sit 2x__s', 'side plank 2x__s/side']
      : oddWk ? ['leg raises 2x__', 'l-sit 2x__s', 'v-sits 2x__', 'hollow hold 2x60s', 'side plank +__lb 2x60s/side'] : ['leg raises 3x__', 'crunches 3x__', 'back extension 3x__s'],
    legs: buildPhase ? [`countermovement jumps ${nS}x3`, `goblet squat __lb ${nS}x6`]
      : sBlk % 3 === 2 ? [`rack pull __lb ${nS}x6`, `overhead squat __lb ${nS}x6`, `low row __lb ${nS}x6`]
      : sBlk % 3 === 0 ? [`deadlift __lb ${nS}x6`, `back squat __lb ${nS}x6`]
      : [`goblet squat __lb ${nS}x6`, `kb swings __lb ${nS}x6`, `trx hamstring curl ${nS}x6`],
  };
  const forearmLog = oddWk ? ['roller extensor 3x10'] : ['flexor curls __lb 3x10', 'extensor curls __lb 3x10'];
  const AREAS = {
    pull: [fingersOnWall ? 'pull' : 'fingers + pull', (fingersOnWall ? '' : 'Hangboard 6 × 10 s on 20 mm, ') + pullWarm + ', then ' + pullMain],
    push: ['push', pushTxt],
    core: ['core', coreTxt],
    legs: ['legs', legsTxt],
  };
  // Base 2 and Build: legs get their work from water-jug carries and hill climbs, so they leave the rotation (Training for the New Alpinism).
  const alpineLegs = ['base2', 'build1'].includes(phase.key);
  if (alpineLegs) delete AREAS.legs;
  const legMaint = [
    alpineLegs && !deload ? 'Downhill legs: Box Step-Downs 3 × 10/leg, 3 s down' : '',
    alpineLegs && WK.weekNo % 2 === 0 && !deload ? 'Leg maintenance: Goblet Squat 3 × 5, heavy and fast' : '',
  ].filter(Boolean);
  const lastDone = {};
  const cutoff = iso(isFuture ? curMonday : monday);
  ((ST && ST.sessions) || []).forEach((x) => (x.entries || []).forEach((e) => { if (['pull', 'push', 'core', 'legs'].includes(e.cat) && x.date < cutoff && (!lastDone[e.cat] || x.date > lastDone[e.cat])) lastDone[e.cat] = x.date; }));
  // Future weeks: walk the rotation forward, assuming each planned strength day happens (Thursday) with the two stalest areas.
  if (isFuture) for (let m = curMonday; m < monday; m = d3.timeWeek.offset(m, 1)) {
    const ph = WC.phaseOn(iso(m)), wi = WC.weekInfo(iso(m));
    if (wi.rest || ['taper', 'peak'].includes(ph.type) || (['build1', 'build2'].includes(ph.key) && wi.weekNo % 2 === 1 && !wi.test)) continue;
    const keys = ['pull', 'push', 'core'].concat(['base2', 'build1'].includes(ph.key) ? [] : ['legs']);
    keys.sort((a, b) => (lastDone[a] || '0').localeCompare(lastDone[b] || '0')).slice(0, 2).forEach((k) => (lastDone[k] = iso(d3.timeDay.offset(m, 3))));
  }
  const focus = Object.keys(AREAS).sort((a, b) => (lastDone[a] || '0').localeCompare(lastDone[b] || '0')).slice(0, 2);
  const KB = { kind: 'strength', title: `Strength · ${focus.map((k) => AREAS[k][0]).join(' + ')}${deload ? ' · deload' : buildPhase ? ' · maintenance' : ''}`,
    detail: [
      deload ? 'Deload: 2 sets each instead of 3–4, nothing to failure' : buildPhase ? 'Maintenance: 2 sets each instead of 4, ~35 min, nothing to failure' : '~55 min',
      testWeek ? boxTest : '',
      'Warm-up: General Warm Up',
      ...focus.map((k) => `${AREAS[k][0].replace(/^./, (c) => c.toUpperCase())}: ${AREAS[k][1]}`),
      `Forearms: ${forearmTxt}`,
      ...legMaint,
    ].filter(Boolean).join('\n'),
    log: WC.fillLog([
      testWeek ? 'box step test 1000ft __:__' : '',
      ...(fingersOnWall ? [] : ['half crimp hang 20mm +__lb 6x10s']),
      ...focus.flatMap((k) => LOGS[k]), ...forearmLog,
      alpineLegs && !deload ? 'box step-downs 3x10/leg' : '',
      alpineLegs && WK.weekNo % 2 === 0 && !deload ? 'goblet squat __lb 3x5' : '',
    ].filter(Boolean), ST) };
  // Climbing sessions per phase, named after the Lattice session library. Arrays are [c1, out] or [c1, c2, out].
  // Fingerboard work goes first in a session (before climbing); weights live on the separate strength day.
  // Hangboard block from fingers.js: tier and sets follow the phase, the week of the block and deloads.
  const FBf = WC.fingers(phase.key, WK), FBt = WC.hangTests(ST, iso(monday), isPast);
  const FB = WC.fingerText(FBf, FBt), FBlog = WC.fingerLog(FBf, FBt);
  const C = (title, detail) => ({ kind: 'climb', title, detail, ...(detail && detail.startsWith(FB) && FB ? { log: FBlog } : {}) });
  // Strength and power workouts (names match the training app). Base 1 moves from submaximal to max by block.
  const SP = {
    mileage: ['boulder mileage', 'Boulder Mileage.'],
    intervals: ['strength intervals', 'Strength Intervals.'],
    pyramid: ['boulder pyramid', 'Boulder Pyramid.'],
    board: ['board session', 'Board Session (Tension or Kilter).'],
    flash: ['flashing boulders', 'Flashing Boulders.'],
    boardMax: ['board max efforts', 'Board Max Efforts (Tension or Kilter).'],
    boulderMax: ['boulder max efforts', 'Boulder Max Efforts on boulders like the project.'],
  };
  const blk = Math.ceil(WK.weekNo / 4);
  // Aerobic base workouts (names match the training app). All on routes or circuits, never close to failure.
  const AB = {
    arcS: 'ARC Short', arcM: 'ARC Medium', arcL: 'ARC Long', fiveThree: '5 On 3 Off', oneOne: '1 On 1 Off',
    eightFive: '8 On 5 Off', tenTen: '10 On 10 Off', oneTwo: '1 On 2 Off', acMileage: 'AC Boulder Mileage',
  };
  // Power endurance workouts (names match the training app).
  const PE = {
    long: 'Long Boulders.', ext: 'Extended Boulders.', pyramid: 'Route Pyramid.', broken: 'Broken 30s.',
    doubles: 'Route Doubles.', fourx4: '4x4s.', ancap: 'AnCap Project.',
  };
  const spBase1 = SP[blk === 1 ? 'intervals' : blk === 2 ? 'pyramid' : 'board'];
  const spBuild2 = SP[WK.weekNo % 2 ? 'boardMax' : 'boulderMax'];
  const HB = (sp) => C('Hangboard + ' + sp[0], `${FB}\n${sp[1]}\n90 min with warm-up; if running long, drop the last set, not the warm-up. Hard stop at 120`);
  let climb = {
    fall: [C('Gym routes', easeIn ? '6–8 routes 5.9–5.10c, lead if you can. Focus on clipping rhythm and taking a few practice falls.' : '8–10 routes, 5.10a–5.11a. Lead, onsight style; take a couple of practice falls.'),
           C('Outdoor climbing', 'Free Willie: 2–3 burns max, rested. Fill the day with 5.10b–d onsights (to-do list on the Climbing tab). Gym route volume if the weather is bad.')],
    prep1: [C('Hangboard + boulder mileage', `${FB}\nBoulder Mileage, 40–60 min. Nothing near max in prep.`),
            C('Route mileage', `${AB.arcL} to start, then 5.9–5.10c leads outside or in the gym with a few practice falls. Stop with energy to spare.`)],
    base1: [HB(spBase1),
            blk === 3 ? C('Extended boulders', `${AB.arcS} to warm up. Then ${PE.ext} Pump yes, failing every lap no. If you are still under 90 min, finish with ${AB.oneTwo}.`)
              : C('Endurance intervals', `${AB.arcS} to warm up. Then ${blk === 1 ? AB.oneTwo : AB.oneOne}. Every interval should go: a pump you can manage, nowhere near failure. ${blk === 1 ? 'If all 10 felt in control, add 2 more next week.' : 'Same idea as last block with half the rest; if a set slips, take one easier route and keep going.'} Finish with ${AB.arcM} if you have time.`),
            C('Sunny-day redpoint', `Clear Creek or the Golden Cliffs: a 5.11a/b redpoint. If it's cold or snowy, gym instead: ${PE.pyramid}`)],
    base2: [HB(SP.flash),
            C('Outdoor 5.11 redpoints', `Clear Creek 5.11a–c. Two routes worked, one sent is a good day. Bad weather, gym instead: ${WK.weekNo % 2 ? (blk === 1 ? AB.eightFive : AB.tenTen) + ' (route endurance: finish every set)' : PE.doubles}`)],
    build1: [C('Gym routes · hold 5.11', `${FB}\n${PE.doubles} Keeps sport fitness while the mountain days take over.`),
             C('Trad multipitch', 'Eldo, Lumpy Ridge or Boulder Canyon 5.6–5.8 multipitch. Move fast: quick transitions, simul-climb easy ground, approach shoes on easy pitches. Treat it as Exum practice.')],
    taper1: [C('Easy gym session', `${AB.arcM}, then a few quality moves on 5.9–5.10. Nothing that leaves you sore.`),
             C('Short mountain day', 'An easy alpine half-day or a few easy multipitch pitches. Sleep a lot this week.')],
    peak1: [C('Exum Ridge', 'The objective. Everything else this week is rest, travel, and easy walks.')],
    rec1: [C('Open climbing', `${AB.acMileage}, then whatever sounds fun. Short session, stop fresh.`),
           C('Fun climbing day', 'Easy outdoor routes with friends. No projects, no training.')],
    base3: [HB(SP.intervals),
            C('Extended boulders', `${PE.ext} Pick a harder problem once every lap goes.`),
            C('5.11 redpoints + project scouting', 'Clear Creek 5.11s, and a look at two or three 5.12a candidates: hang the draws, work the crux, note the holds and angle.')],
    build2: [HB(spBuild2),
             (WK.weekNo <= 2 ? C('4x4s', `${PE.fourx4} You should only just get through the last set.`) : C('AnCap project', PE.ancap)),
             C('Project day', 'Work the project: rehearse sections, then 1–2 redpoint burns. Stop while still pulling well.')],
    taper2: [C('Short power session', `${FB}\nA few hard boulders, full rest, under an hour. Leave feeling strong.`),
             C('Project burns (light)', 'Warm up, one or two burns on the project, done.')],
    peak2: [C('Gym bouldering · short', `${FB}\nMoves like the project, 45 min max. Quality only.`),
            C('ARC + mobility', `${AB.arcM}, then hips and shoulders. An easy day, not training.`),
            C('Project day', 'Fresh skin, warm up thoroughly, 2–3 good burns on the 5.12a. Stop while still fresh.')],
  };
  climb = climb[phase.key] || climb.fall;
  // Test week: the first hard session becomes the full test session (fresh day, no other hard climbing that day).
  // Test week: testing is split over two fresh days, Tuesday (max hangs) and Thursday (pull-up, repeaters, split).
  if (testWeek) climb[0] = C('Test day 1 · max hangs', ['Fresh day, long warm-up with recruitment hangs', 'Half 4 – Hang – Max Test: 7 s on 20 mm, add weight each go, up to 8 goes, 3 min rest', 'Front-three open: same protocol, 4–6 goes', 'Nothing hard afterwards; easy mileage at most'].join('\n'));
  if (testWeek) climb[0].log = WC.fillLog(['max hang test half 20mm +__lb', 'max hang test f3 20mm +__lb'], ST);
  const TESTB = C('Test day 2 · pull-up, repeaters, split', ['Rested from Tuesday, long warm-up', '2-rep-max pull-up: up to 8 sets of 2, adding weight, 3 min rest', "60% repeaters: 60% of Tuesday's half-crimp max (bodyweight + added), 7 s on / 3 s off to failure; count reps", 'Side split, once warm'].join('\n'));
  TESTB.log = WC.fillLog(['2RM pull-up +__lb', 'repeater test __ reps', 'side split __cm'], ST);
  TESTB.hard = true;
  // Deload week: roughly half volume, nothing to failure.
  climb.forEach((c) => (c.hard = c.title === 'Exum Ridge' || !/ARC|Open climbing|Fun climbing|Easy gym|Endurance intervals/.test(c.title)));
  // Warm-ups (training app Open workouts): hangboard days get FS Warm Up – Hang; other hard gym days get calisthenics + a climbing ramp.
  const CAL = (ramp) => (Math.ceil(WK.weekNo / 2) % 2 ? '10-Minute Calisthenics' : 'Warm Up – Bodyweight') + (ramp ? ', then Warm Up – Climbing Ramp. ' : '. ');
  const FSW = 'FS Warm Up – Hang first (leg swings, split squats, horse stance, scap press ups, band face pulls, then 4 easy 10 s half-crimp hangs). ';
  const FSWL = 'Warm-up: FS Warm Up – Hang';
  const COOL = ' Optional if under 120 min: Warm Up and Cool Down.';
  climb = climb.map((c) => {
    if (!c.hard || /Exum Ridge|Test day|Outdoor|redpoint|multipitch|mountain|Project day|Project burns/i.test(c.title)) return c;
    const hb = !!FB && c.detail.startsWith(FB);
    // Easy hangs are already in FS Warm Up, so recruitment hangs start at moderate; sessions that open with ARC skip the ramp.
    const d = hb ? c.detail.replace('very easy → challenging', 'moderate → challenging') : c.detail;
    const hasArc = /^ARC /.test(d);
    return { ...c, detail: hb ? `${FSWL}\n${d}\nOptional if under 120 min: Warm Up and Cool Down` : CAL(!hasArc) + d + COOL };
  });
  if (deload) climb = climb.map((c) => /^Test day/.test(c.title) ? c : ({ ...c, title: c.title + ' · deload', detail: c.detail.includes('\n') ? `Deload: easy hangs as listed, half the climbing sets, nothing to failure (run down? swap for ${AB.fiveThree})\n` + c.detail : `Deload week: if you're feeling run down, swap this for ${AB.fiveThree}. Otherwise about half the usual sets and nothing to failure; stop feeling fresh. ` + c.detail }));
  // ---------- schedule around work (availability.json from the calendar) ----------
  const LONG_ = LONG, TEST = testDue ? DRIFT : MID;
  let sessionsWanted = climb.length === 3
    ? [['out', climb[2], climb[2].hard], ['test', TEST, false], ['long', LONG_, false], ['c1', climb[0], climb[0].hard], ['c2', climb[1], climb[1].hard], ['kb', KB, false]]
    : climb.length === 2 ? [['out', climb[1], climb[1].hard], ['test', TEST, false], ['long', LONG_, false], ['c1', climb[0], climb[0].hard], ['kb', KB, false]]
    : [['out', climb[0], true], ['test', TEST, false]];
  // Base 2 and Build: the long day is the priority for Exum, so it gets first pick of open days ahead of outdoor climbing.
  if (['base2', 'build1'].includes(phase.key)) sessionsWanted.sort((a, b) => (b[0] === 'long') - (a[0] === 'long'));
  if (['taper', 'peak'].includes(phase.type)) sessionsWanted = sessionsWanted.filter(([k]) => k !== 'kb' && (phase.type !== 'peak' || k !== 'long'));
  if (phase.type === 'recover') sessionsWanted = sessionsWanted.filter(([k]) => k !== 'test');
  // Build phases: strength circuit only every other week (maintenance), so the climbing stays fresh.
  if (buildPhase && WK.weekNo % 2 === 1 && !testWeek) sessionsWanted = sessionsWanted.filter(([k]) => k !== 'kb');
  // how well each session fits each kind of day (0 = not allowed)
  const FIT = {
    out:  { open: 10, afternoon: 4 },
    long: { open: 9, afternoon: 6 },
    test: { open: 8, morning: 9, afternoon: 7, evening: 3 },
    c1:   { evening: 8, afternoon: 8, open: 6, morning: 4 },
    c2:   { evening: 8, afternoon: 8, open: 6, morning: 4 },
    kb:   { evening: 9, afternoon: 7, open: 5, morning: 6 },
  };
  const avail = days.map((d) => (AV && AV.days && AV.days[iso(d)]) || (AV && iso(d) <= AV.through ? 'open' : null));
  const known = avail.every((a) => a);
  let plan, unplaced = [];
  if (known) {
    plan = days.map((d, i) => (avail[i] === 'recover' ? REST('Recovery', 'Sleep first. If you feel good later, a 20–30 min easy walk is plenty; no training.') : avail[i] === 'none' ? REST('No training window', 'Long day at work. Nothing planned.') : null));
    const hardOn = new Set();
    if (testWeek) {
      // Testing goes Tuesday and Thursday unless work rules a day out; then it joins the normal placement.
      const pin = [[1, climb[0]], [3, TESTB]];
      sessionsWanted = sessionsWanted.filter(([, sess]) => sess !== climb[0]);
      pin.forEach(([i, sess]) => { if (!plan[i]) { plan[i] = sess; hardOn.add(i); } else sessionsWanted.unshift(['c1', sess, true]); });
    }
    for (const [key, sess, hard] of sessionsWanted) {
      let best = -1, bestScore = 0;
      days.forEach((d, i) => {
        if (plan[i]) return; // the whole week is planned from Monday, so sessions stay put as days pass
        let sc = FIT[key][avail[i]] || 0;
        if (!sc) return;
        if (hard && (hardOn.has(i - 1) || hardOn.has(i + 1))) return;
        if (key === 'long' && hardOn.has(i - 1)) sc -= 2;
        if (sc > bestScore) { bestScore = sc; best = i; }
      });
      if (best >= 0) { plan[best] = sess; if (hard) hardOn.add(best); }
      else unplaced.push(sess);
    }
    plan = plan.map((p, i) => p || REST(avail[i] === 'evening' ? 'Rest (work day)' : 'Rest / easy'));
  } else {
    // No calendar for this week: a default Tue/Wed/Thu/Fri/Sat/Sun layout of whatever this phase wants.
    const SLOT = { c1: 1, test: 2, kb: 3, c2: 4, out: 5, long: 6 };
    plan = days.map(() => null);
    sessionsWanted.forEach(([k, sess]) => { plan[SLOT[k]] = sess; });
    if (testWeek) {
      const kbAt = plan.findIndex((p) => p === KB);
      plan[1] = climb[0]; plan[3] = TESTB;
      // Friday would be a third hard day in a row after Thursday's testing, so a second gym day waits for an open day.
      if (plan[4] && plan[4].hard) { unplaced.push(plan[4]); plan[4] = null; }
      if (kbAt === 3) { const free = [4, 0].find((i) => !plan[i]); if (free != null) plan[free] = KB; }
    }
    plan = plan.map((p) => p || REST('Rest / easy'));
    plan[0] = plan[0].kind === 'rest' ? REST() : plan[0];
  }
  // ---------- rest week: everything off except easy walking and gentle mobility ----------
  if (restWk) {
    const WALK = (min, t) => ({ kind: 'aerobic', title: t || 'Easy walk', detail: `${min} min on flat ground at an easy, conversational pace, well under ${z2lo} bpm. No hills, pack or poles needed. Stop if anything hurts.`, min });
    const MOB = REST('Gentle mobility', 'About 15 min, all pain-free and slow:\nCat-cow, 10 slow reps\nHalf-kneeling hip flexor stretch, ribs down, 45 s per side\nFigure-4 glute stretch lying down, 45 s per side\nCurl-up, side plank from the knees and bird dog, a few 8–10 s holds each\nSkip anything that pulls on your back; the goal is moving, not stretching hard');
    const OFF = REST('Off', 'Nothing planned. A short walk if you feel like moving.');
    const lay = [WALK(30), MOB, WALK(30), MOB, WALK(30), WALK(45, 'Longer easy walk'), OFF];
    plan = lay.map((p, i) => (known && ['recover', 'none'].includes(avail[i]) ? REST(avail[i] === 'recover' ? 'Recovery' : 'No training window', 'Nothing planned.') : known && avail[i] === 'evening' && p.kind === 'aerobic' ? WALK(Math.min(p.min, 30)) : p));
    unplaced = [];
  }
  const AVLAB = { open: 'Open day', afternoon: 'Afternoon free', evening: 'Evening only', morning: 'Morning only', recover: 'Recovery', none: 'No window' };

  // ---------- Apple Watch readiness (0–10, logged each morning by an iPhone Shortcut) ----------
  const ti = days.findIndex((d) => +d === +today);
  const rToday = isNow && RD && RD.days ? RD.days[iso(today)] : null;
  const BAND = (n) => (n >= 8 ? 'Go for it' : n >= 5 ? 'Ready' : n >= 2 ? 'Pace yourself' : 'Recover');
  let readinessNote = null;
  if (rToday != null && ti >= 0) {
    const p = plan[ti], hard = ['climb', 'drift', 'strength'].includes(p.kind) || (p.kind === 'aerobic' && p.min >= 90);
    if (rToday <= 1 && p.kind !== 'rest') {
      plan[ti] = REST('Recover', `Readiness ${rToday}/10. Rest, or a 20–30 min easy walk at most. ${p.title} moves to the next open day if one comes up.`);
      readinessNote = `Today's readiness is ${rToday}/10 (Recover), so ${p.title.toLowerCase()} came off today.`;
    } else if (rToday <= 4 && hard) {
      plan[ti] = p.kind === 'aerobic'
        ? { ...p, title: 'Shorter long day', detail: `Readiness ${rToday}/10. Cut it to about ${Math.round(p.min / 2 / 15) * 15} min, all easy, under ${z2hi} bpm.`, min: Math.round(p.min / 2 / 15) * 15 }
        : { kind: 'aerobic', title: 'Easy day', detail: `Readiness ${rToday}/10 (Pace yourself). 30–40 min easy walk or spin under ${z2lo} bpm plus 15 min of mobility. ${p.title} waits for a better day.`, min: 35 };
      readinessNote = `Today's readiness is ${rToday}/10 (Pace yourself), so ${p.title.toLowerCase()} was swapped for something easy.`;
    } else readinessNote = `Today's readiness is ${rToday}/10 (${BAND(rToday)}), so the plan stands.`;
  }

  const weekAer = d3.sum(plan, (p) => (p.kind === 'aerobic' || p.kind === 'drift' ? p.min : 0));

  // ---------- what actually happened this week ----------
  const onDay = (d) => {
    const s = iso(d);
    return {
      aerobic: acts.filter((a) => a.date === s),
      drift: acts.filter((a) => a.date === s && /drift/i.test(a.name)),
      climb: [...sessions.filter((x) => x.date === s && x.sport === 'RockClimbing'), ...ticks.filter((t) => t.Date === s).slice(0, 1)],
      strength: sessions.filter((x) => x.date === s && x.sport !== 'RockClimbing'),
    };
  };
  const weekActs = days.map(onDay);
  const doneAer = d3.sum(weekActs, (w) => d3.sum(w.aerobic, (a) => a.moving_min || a.elapsed_min || 0));
  const doneClimb = weekActs.filter((w) => w.climb.length).length;
  const doneStr = weekActs.filter((w) => w.strength.length).length;
  const doneLong = weekActs.some((w) => w.aerobic.some((a) => (a.moving_min || 0) >= longMin * 0.8));

  // ---------- header + tiles ----------
  $('#phase-eyebrow').textContent = `${isFuture ? 'Planned · ' : isPast ? 'Past week · ' : ''}${phase.name} · week ${WK.weekNo} of ${WK.weeks}${restWk ? ' · rest week' : ''}${deload ? ' · deload' : ''}${testWeek ? ' · test week' : ''}`;
  $('#week-title').innerHTML = `Week of <span class="grad">${d3.timeFormat('%b %-d')(monday)}</span>`;
  document.title = `Wheel Climbs — week of ${d3.timeFormat('%b %-d')(monday)}`;

  // ---------- week picker: every week of the selected phase ----------
  const firstMon = (p) => d3.timeMonday.ceil(dt(p.from));
  const wkLink = (m) => (+m === +curMonday ? 'plan.html' : `plan.html?w=${iso(m)}`);
  const pIdx = PHASES.indexOf(phase), prevP = PHASES[pIdx - 1], nextP = PHASES[pIdx + 1];
  const pick = $('#week-pick');
  if (pick) {
    const weeks = [];
    for (let m = firstMon(phase); iso(m) <= phase.to; m = d3.timeWeek.offset(m, 1)) weeks.push(m);
    const nav = el('div', 'wp-head');
    const arrow = (p, txt, cls) => { const a = el(p ? 'a' : 'span', 'wp-arrow ' + cls + (p ? '' : ' off'), txt); if (p) { a.href = wkLink(firstMon(p)); a.title = p.name; } return a; };
    nav.append(arrow(prevP, '‹ ' + (prevP ? prevP.name.split(' · ')[0] : ''), 'prev'), el('div', 'wp-name', phase.name), arrow(nextP, (nextP ? nextP.name.split(' · ')[0] : '') + ' ›', 'next'));
    const row = el('div', 'wp-row');
    weeks.forEach((m) => {
      const wi = WC.weekInfo(iso(m));
      const a = el('a', 'wp-chip' + (+m === +monday ? ' on' : '') + (+m === +curMonday ? ' now' : '') + (m < curMonday ? ' past' : ''));
      a.href = wkLink(m);
      a.append(el('span', 'wp-n', 'Wk ' + wi.weekNo), el('span', 'wp-d', d3.timeFormat('%b %-d')(m)),
        el('span', 'wp-f', +m === +curMonday ? 'now' : wi.rest ? 'rest' : wi.test ? 'test' : wi.deload ? 'deload' : ''));
      row.append(a);
    });
    pick.replaceChildren(nav, row);
    const on = row.querySelector('.on'); if (on) row.scrollLeft = on.offsetLeft - row.clientWidth / 2 + on.clientWidth / 2;
    if (!isNow) { const back = el('a', 'wp-back', '← Back to this week'); back.href = 'plan.html'; pick.append(back); }
  }
  $('#focus').textContent = phase.focus;
  const tile = (l, v, s, ok) => { const t = el('div', 'tile'); t.append(el('div', 'lab', l), el('div', 'num' + (ok ? ' ok' : ''), v), el('div', 'sub', s)); return t; };
  if (restWk) $('#targets').replaceChildren(
    tile('Easy walking', `${Math.round(doneAer)} / ${weekAer} min`, `Flat and easy, under ${z2lo} bpm`, doneAer >= weekAer),
    tile('Climbing', 'Off', 'Rest week', false),
    tile('Hangboard + strength', 'Off', 'Rest week', false),
    tile('Long day', 'Off', 'Back next week', false),
    tile('Readiness', rToday != null ? `${rToday}/10` : '—', rToday != null ? BAND(rToday) : isNow ? 'Not logged today' : 'Shown for the current week', rToday != null && rToday >= 5),
  );
  else $('#targets').replaceChildren(
    tile('Aerobic', `${Math.round(doneAer)} / ${weekAer} min`, `Mostly ${z2lo}–${z2hi} bpm`, doneAer >= weekAer),
    tile('Climbing days', `${doneClimb} / ${climbTarget}`, climb.map((c) => c.title.split(' · ')[0].split(' + ')[0]).join(', ').slice(0, 48), doneClimb >= climbTarget),
    tile('Strength', `${doneStr} / 1`, focus.map((k) => AREAS[k][0]).join(' + '), doneStr >= 1),
    tile('Long day', doneLong ? 'Done' : `${Math.round(longMin / 6) / 10} h`, `~${longVert.toLocaleString()} ft vert${longPack ? ` · ${longPack} lb` : ""} · ${hike.name.replace(/ \(.*\)$/, '')}`, doneLong),
    tile('Readiness', rToday != null ? `${rToday}/10` : '—', rToday != null ? BAND(rToday) : isNow ? 'Not logged today' : 'Shown for the current week', rToday != null && rToday >= 5),
    tile(testDue ? 'Drift test' : 'Next drift test', testDue ? 'Due' : d3.timeFormat('%b %-d')(new Date(new Date(lastTest.date + 'T12:00:00').getTime() + retestDays * DAY)), testDue ? 'Wednesday slot' : `Every ${retestDays / 7} weeks`, false),
  );

  // ---------- planned sessions, matched to what got logged (any day this week) ----------
  // Each logged activity can check off one planned session. A session done on another day still counts, and
  // anything not done yet stays on the list so it can be picked up later in the week.
  const dayOf = (dateStr) => days.findIndex((d) => iso(d) === dateStr);
  const logPool = [];
  weekActs.forEach((w, i) => {
    w.aerobic.forEach((a) => logPool.push({ kind: /drift/i.test(a.name || '') ? 'drift' : 'aerobic', i, a, min: a.moving_min || a.elapsed_min || 0 }));
    if (w.climb.length) logPool.push({ kind: 'climb', i, a: w.climb[0], all: w.climb, min: d3.sum(w.climb, (c) => c.minutes || 0) });
    w.strength.forEach((a) => logPool.push({ kind: 'strength', i, a, min: a.minutes || 0 }));
  });
  const items = [...plan.map((p, i) => ({ p, i })), ...unplaced.map((p) => ({ p, i: -1 }))].filter((x) => x.p.kind !== 'rest');
  const isLong = (p) => /long day/i.test(p.title);
  const want = (x) => (x.p.kind === 'drift' ? (q) => q.kind === 'drift' || (q.kind === 'aerobic' && q.min >= 40)
    : isLong(x.p) ? (q) => q.kind === 'aerobic' && q.min >= x.p.min * 0.8
    : x.p.kind === 'aerobic' ? (q) => (q.kind === 'aerobic' || q.kind === 'drift') && q.min >= x.p.min * 0.5
    : (q) => q.kind === x.p.kind);
  // Most specific first (drift, long day), then the rest; prefer the planned day, then the nearest day.
  [...items].sort((a, b) => (b.p.kind === 'drift') - (a.p.kind === 'drift') || isLong(b.p) - isLong(a.p)).forEach((x) => {
    const ok = want(x), cands = logPool.filter((q) => !q.used && ok(q));
    if (!cands.length) return;
    const same = (q) => q.kind === x.p.kind || (x.p.kind === 'aerobic' && q.kind === 'drift');
    const best = cands.sort((a, b) => same(b) - same(a) || (x.i < 0 ? 0 : Math.abs(a.i - x.i) - Math.abs(b.i - x.i)) || b.min - a.min)[0];
    best.used = x.p.title; x.hit = best;
  });
  const dname = (i) => d3.timeFormat('%a')(days[i]);
  const row = (x, label) => {
    const { p, i, hit } = x, d = i >= 0 ? days[i] : null;
    const status = p.kind === 'rest' ? (d && d < today ? 'rest' : 'up') : hit ? 'done' : d && +d === +today ? 'today' : d && d < today ? 'open' : 'up';
    const r = el('div', 'pl-row ' + status + (p.kind === 'rest' ? ' is-rest' : ''));
    const left = el('div', 'pl-day');
    if (d) { left.append(el('div', 'dn', d3.timeFormat('%a')(d)), el('div', 'dd', d3.timeFormat('%-d')(d))); if (known) left.append(el('div', 'av av-' + avail[i], AVLAB[avail[i]])); }
    else left.append(el('div', 'dn', label));
    const main = el('div', 'pl-main');
    const h = el('div', 'pl-title'); h.append(el('span', 'k k-' + p.kind), document.createTextNode(p.title));
    const det = el('div', 'pl-detail');
    if (p.detail && p.detail.includes('\n')) { const ul = el('ul', 'pl-list'); p.detail.split('\n').filter((x) => x.trim()).forEach((x) => ul.append(el('li', null, x.trim().replace(/\.$/, '')))); det.append(ul); }
    else det.textContent = p.detail;
    main.append(h, det);
    if (p.log && p.log.length) {
      const box = el('div', 'pl-log'), pre = el('pre', null, p.log.join('\n')), btn = el('button', 'pl-copy', 'Copy Strava log');
      btn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        try { await navigator.clipboard.writeText(p.log.join('\n')); btn.textContent = 'Copied ✓'; }
        catch (e) { const r = document.createRange(); r.selectNodeContents(pre); const s = getSelection(); s.removeAllRanges(); s.addRange(r); btn.textContent = 'Selected: tap Copy'; }
        setTimeout(() => (btn.textContent = 'Copy Strava log'), 2000);
      });
      box.append(pre, btn); main.append(box);
    }
    const txt = { done: hit && hit.i !== i ? `✓ done ${dname(hit.i)}` : '✓ done', today: 'today', open: isPast ? 'not done' : 'not done yet', rest: '', up: '' }[status];
    const st = el('div', 'pl-status'); if (txt) st.append(el('span', 'badge ' + (status === 'done' ? 'ok' : status === 'today' ? 'due' : ''), txt));
    r.append(left, main, st); return r;
  };
  const list = $('#day-list');
  list.replaceChildren(...days.map((d, i) => row(items.find((x) => x.i === i) || { p: plan[i], i })));
  const extra = items.filter((x) => x.i < 0);
  if (extra.length) { list.append(el('div', 'pl-sub', 'If a day opens up')); extra.forEach((x) => list.append(row(x, 'Any'))); }

  // ---------- what actually got logged ----------
  const didList = $('#did-list');
  const fmtMin = (m) => (m ? ` · ${Math.round(m)} min` : '');
  const desc = (q) => q.kind === 'climb'
    ? (q.all.find((c) => c.name) ? `${q.all.find((c) => c.name).name}${fmtMin(q.min)}` : `${q.all.length} tick${q.all.length === 1 ? '' : 's'}: ${q.all.map((t) => t.Route).filter(Boolean).slice(0, 3).join(', ')}`)
    : `${q.a.name || q.a.sport}${fmtMin(q.min)}${q.a.vert_ft >= 50 ? ` · ${q.a.vert_ft.toLocaleString()} ft` : ''}${q.a.avg_hr ? ` · avg ${q.a.avg_hr} bpm` : ''}`;
  const did = days.map((d, i) => ({ d, i, qs: logPool.filter((q) => q.i === i) })).filter((x) => x.qs.length);
  didList.replaceChildren(...(did.length ? did.map(({ d, qs }) => {
    const r = el('div', 'did-row');
    const left = el('div', 'pl-day'); left.append(el('div', 'dn', d3.timeFormat('%a')(d)), el('div', 'dd', d3.timeFormat('%-d')(d)));
    const main = el('div', 'did-main');
    qs.forEach((q) => {
      const line = el('div', 'did-item'); line.append(el('span', 'k k-' + (q.kind === 'drift' ? 'drift' : q.kind)), document.createTextNode(desc(q)));
      if (q.used) line.append(el('span', 'did-for', '→ ' + q.used));
      main.append(line);
    });
    r.append(left, main); return r;
  }) : [el('p', 'note', isFuture ? 'This week hasn\'t happened yet.' : isPast ? 'Nothing was logged this week.' : 'Nothing logged yet this week. Strava and Mountain Project sync overnight.')]));

  // ---------- why ----------
  const why = [
    `Aerobic target is ${weekAer} min${testDue ? ' (the drift test adds to the usual ' + aerTarget + ')' : ''}: your last 4 weeks averaged ${Math.round(aerMin4)} min/week. The plan adds about 20% (with a 90-min floor) so the base grows without a jump that leaves you flat for climbing.${longByVert ? ` In Build the long day is sized by its vertical instead (about 1,000 ft an hour up and 2,000 down), so it runs ${Math.round(longMin / 6) / 10} h and lifts the weekly total.` : ''}`,
    `Zone 2 on this site is everything under ${z2hi} bpm, your estimated aerobic threshold (what Training for the New Alpinism calls Zone 1). Your AeT is ${Math.round(adGap * 100)}% below your AnT (${T.ant}); ${baseReady ? 'that is within 10%, so the base can support Zone 3 hill climbs.' : 'until that gap is under about 10%, the base needs more easy volume and the plan holds off on Zone 3 hill work.'}`,
    testDue ? `Wednesday is a drift test, not ordinary zone 2: your last check was ${lastTest ? (lastTest.protocol === 'test' ? `over ${retestDays / 7} weeks ago` : 'an informal run in ' + d3.timeFormat('%B')(new Date(lastTest.date + 'T12:00:00'))) : 'never'}, and a measured threshold makes every zone on this page accurate.` : `No drift test this week; the next one is ${retestDays / 7} weeks after the last.`,
    easeIn ? `Climbing has been light (${climbs4.toFixed(1)} days/week lately), so the gym day is a volume-and-falling session rather than a max effort.` : `You've been climbing about ${climbs4.toFixed(1)} days/week, so the plan holds two quality days with rest between.`,
    (dt(phase.to) - today) / DAY < 10 && nextPhase !== phase ? `This is the last stretch of ${phase.name.split(' · ')[1]}. ${nextPhase.name} starts ${d3.timeFormat('%b %-d')(dt(nextPhase.from))}.` : `Next phase: ${nextPhase.name}, from ${d3.timeFormat('%b %-d')(dt(nextPhase.from))}. Goals: ${WC.goals.exum.short} in July, ${WC.goals.g512.short} by mid-November.`,
  ];
  if (known) why.unshift(`Scheduled around your work calendar: ${avail.filter((a) => a === 'open').length} open day${avail.filter((a) => a === 'open').length === 1 ? '' : 's'} this week, so ${unplaced.length ? 'some sessions didn\'t fit: ' + unplaced.map((u) => u.title).join(', ') + '. They\'re listed under “If a day opens up”; do them or let them go, the week still counts' : 'everything fits'}. Nothing lands on a recovery day, and hard climbing days aren't back to back.`);
  else why.unshift('No work schedule loaded for this week yet, so this is the default layout. Move sessions around shifts as needed.');
  if (deload) why.unshift(`Deload week (week ${WK.weekNo} of ${phase.name.split(' · ')[0]}): the plan runs 3 building weeks then 1 lighter one. Aerobic is about 60% of normal and every session is roughly half volume, so the next block starts fresh.`);
  else if (['base', 'build'].includes(phase.type) && phase.cycle !== 'now') {
    const nextD = Math.ceil(WK.weekNo / 4) * 4;
    why.unshift(nextD > WK.weeks || (WK.weekNo === WK.weeks && ['taper', 'peak'].includes(nextPhase.type))
      ? `Week ${WK.weekNo} of ${WK.weeks} in ${phase.name.split(' · ')[0]}. ${['taper', 'peak'].includes(nextPhase.type) ? 'The taper that follows does the job of a deload.' : 'A new block starts after this one.'}`
      : `Week ${WK.weekNo} of ${WK.weeks} in ${phase.name.split(' · ')[0]}. Blocks run 3 building weeks then a lighter deload week; the next one is week ${nextD}.`);
  }
  if (['base2', 'build1'].includes(phase.key)) why.push('Exum phase: the long day gets first pick of open days. If it is the only open day, make it a long approach with an easy climb at the end. Legs are out of the strength rotation; the carries and hill climbs train them.');
  if (testWeek) why.unshift('Test week: testing is split over two fresh days, Tuesday for the half-crimp and front-three max hangs and Thursday for the 2-rep-max pull-up, 60% repeaters (set from Tuesday\'s max) and side split. The midweek run is a 30-min AnT time trial, and strength day opens with the box step test. Keep the days around the two test days easy; the results set your hangboard loads for the next block and show up on the Strength tab.');
  if (phase.key === 'base1' && blk < 3) why.push('Route endurance first: until the last block of Base 1, the second gym day is endurance intervals you finish every set of, not power endurance. For route goals the base is built with lots of sub-failure volume; extended boulders come back in March.');
  if (buildPhase) why.push(`Build phase: the strength circuit drops to maintenance, every other week at 2 sets${WK.weekNo % 2 === 1 ? ' (none this week)' : ''}, so the energy goes into goal-specific climbing.`);
  why.push("Easy days are training, not recovery, and the usual mistake is letting them drift too hard on hills. Three checks: your heart rate rises for the first few minutes and then settles (if it keeps creeping up, slow down), you can talk in full sentences, and you're hungry as soon as you finish.");
  if (phase.key === 'base2') why.push('Base 2 long days carry only a light day pack. The heavy loading lives in the weekly water-jug carry, where the hill is steep enough for your legs to be the limiter; heavy packs on long aerobic days mostly add wear without the training effect.');
  why.push('Log effort: add a line like "rpe 7" to each Strava activity soon after you finish (1 = very easy, 10 = everything you had), or use Strava\'s own effort slider. The Strength tab charts weekly effort × minutes and flags sudden jumps.');
  why.push('Changing the plan: a niggle, missed sessions or real exhaustion means adjust now (drop or swap the hard session). Feeling under- or over-trained means give it 2–3 weeks before changing anything; one bad session isn\'t a reason to rewrite the plan.');
  if (readinessNote) why.unshift(readinessNote);
  if (isFuture) why.unshift('This is a projection. Volume, the drift-test schedule and the strength rotation assume the weeks in between go as planned, so it firms up as the week gets closer. Work availability only shows once it is on the calendar.');
  if (isPast) why.unshift('A past week, rebuilt from the data as of its Monday, with what got logged matched against it.');
  if (restWk) {
    why.length = 0;
    why.push(`Rest week (week ${WK.weekNo} of ${phase.name.split(' · ')[0]}): no climbing, hangboard, strength or tests. Easy walks and gentle mobility only, so things settle before training picks back up.`,
      'If something is still bothering you by the weekend, give it more days rather than pushing into next week. Back to the plan means pain-free in daily life first.',
      'Coming back, start easy: a session of moderate routes or boulders before anything steep or near your limit, and the strength day before any max efforts.',
      `The block count doesn't move: next week is week ${WK.weekNo + 1}, and the aerobic target eases back up from this lighter week instead of jumping.`);
    if (isPast) why.unshift('A past week, rebuilt from the data as of its Monday, with what got logged matched against it.');
  }
  $('#why-list').replaceChildren(...why.map((t) => el('li', null, t)));

  // ---------- phase strip ----------
  const strip = el('div', 'phases-strip');
  PHASES.filter((p) => p.to >= iso(today)).forEach((p) => {
    const s = el('div', 'ph' + (p === phase ? ' on' : ''));
    s.append(el('div', 'pn', p.name.split(' · ')[1]), el('div', 'pd', p.name.split(' · ')[0]));
    strip.append(s);
  });
  $('#phase-strip').replaceChildren(strip);
})();
