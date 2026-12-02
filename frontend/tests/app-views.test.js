// View switching in js/app.js: going back to the home view must write the home
// HTML into the #leftBody that is on screen. renderShell() replaces all of #app,
// so an element captured before it is detached (the old blank main panel bug).
//
// Node only: it runs the real js/app.js (with utils.js, data.js and profile.js)
// in a vm context with a tiny fake DOM, so scripts/run-data-tests.js loads it
// with require() and tests/test.html does not include it.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const APP_SOURCES = ['js/utils.js', 'js/data.js', 'js/profile.js', 'js/app.js'];

function fakeElement(id) {
  return {
    id,
    innerHTML: '',
    textContent: '',
    value: '',
    scrollTop: 0,
    style: { setProperty() {}, removeProperty() {} },
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute() {},
    getAttribute() { return null; },
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
}

// #app rebuilds its child elements from the id="..." attributes of whatever
// HTML is assigned to it, so every renderShell() detaches the old #leftBody
// and creates a new one, as a browser does.
function fakeDocument() {
  const live = new Map();
  const app = fakeElement('app');
  let appHtml = '';
  Object.defineProperty(app, 'innerHTML', {
    get() { return appHtml; },
    set(html) {
      appHtml = String(html);
      for (const id of Array.from(live.keys())) if (id !== 'app') live.delete(id);
      for (const m of appHtml.matchAll(/\sid="([^"]+)"/g)) live.set(m[1], fakeElement(m[1]));
    },
  });
  live.set('app', app);
  return {
    live,
    documentElement: fakeElement('html'),
    body: fakeElement('body'),
    readyState: 'complete',
    getElementById(id) { return live.get(id) || null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    createElement(tag) { return fakeElement(tag); },
    addEventListener() {},
    removeEventListener() {},
  };
}

class MemoryStorage {
  constructor() { this._data = new Map(); }
  getItem(k) { return this._data.has(String(k)) ? this._data.get(String(k)) : null; }
  setItem(k, v) { this._data.set(String(k), String(v)); }
  removeItem(k) { this._data.delete(String(k)); }
  clear() { this._data.clear(); }
}

const HOME_MARKER = '<div class="home-test-marker">home</div>';

// Fresh App in its own context. The network and heavy renderers are stubbed;
// renderShell(), renderLeftEmpty() and reset() are the real code.
// With { realTree: true } the requirement map (renderTree) is the real code too,
// with { realCard: true } the course card (renderCourseCard), and with
// { realEvents: true } bindGlobalEvents (the test calls it).
function loadApp(opts = {}) {
  const document = fakeDocument();
  const ctx = {
    console,
    document,
    window: { innerWidth: 1280, matchMedia: () => ({ matches: false }), addEventListener() {} },
    location: { href: 'app.html', search: '', pathname: '/app.html' },
    localStorage: new MemoryStorage(),
    sessionStorage: new MemoryStorage(),
    setTimeout: () => 0,
    clearTimeout() {},
  };
  vm.createContext(ctx);
  for (const file of APP_SOURCES) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), ctx, { filename: file });
  }
  ctx.showToast = () => {};
  // loadData() also reads the admin minor settings; none unless a test sets its own.
  ctx.apiGetMinorOverrides = async () => ({ ok: true, data: { items: [] } });
  const App = vm.runInContext('App', ctx);
  App._renderHome = () => HOME_MARKER;
  App._loadPopularCourses = () => {};
  App._loadMyFlagsSummary = () => {};
  App._loadStudentFlagsSummary = () => {};
  if (!opts.realEvents) App.bindGlobalEvents = () => {};
  if (!opts.realTree) App.renderTree = () => {};
  if (!opts.realCard) {
    App.renderCourseCard = (course) => {
      const el = document.getElementById('leftBody');
      if (el) el.innerHTML = '<div class="course-card">' + course.course_code + '</div>';
    };
  }
  let shellRenders = 0;
  const realRenderShell = App.renderShell;
  App.renderShell = function () { shellRenders++; return realRenderShell.call(this); };
  App.profile = { role: 'student', primary: 'CS', secondary: null, scope: null };
  App.renderShell();
  shellRenders = 0;
  return { App, document, ctx, shellRenders: () => shellRenders };
}

function leftBodyHtml(document) {
  const el = document.getElementById('leftBody');
  return el ? el.innerHTML : null;
}

const COURSE = { course_code: '15-112', course_name: 'Fundamentals of Programming' };

test('app views: renderLeftEmpty with a course open writes home into the live #leftBody', () => {
  const { App, document, shellRenders } = loadApp();
  App._selectCourse(COURSE);
  assertTrue(leftBodyHtml(document).includes('15-112'), 'course card should be on screen first');
  App.renderLeftEmpty();
  assertEqual(shellRenders(), 2, 'one shell render to open the course, one to drop its search header');
  assertEqual(App.selectedCourse, null);
  assertEqual(leftBodyHtml(document), HOME_MARKER);
});

test('app views: renderLeftEmpty from the schedule view writes home into the live #leftBody', () => {
  const { App, document } = loadApp();
  App._homeView = 'plan';
  App._planDetailId = 'p1';
  App.renderLeftEmpty();
  assertEqual(App._homeView, 'home');
  assertEqual(App._planDetailId, null);
  assertEqual(leftBodyHtml(document), HOME_MARKER);
});

test('app views: renderLeftEmpty on the home view does not re-render the shell', () => {
  const { App, document, shellRenders } = loadApp();
  const before = document.getElementById('leftBody');
  App.renderLeftEmpty();
  assertEqual(shellRenders(), 0);
  assertTrue(document.getElementById('leftBody') === before, 'same #leftBody element');
  assertEqual(leftBodyHtml(document), HOME_MARKER);
});

test('app views: renderLeftEmpty without the main shell (onboarding) changes nothing', () => {
  const { App, document, shellRenders } = loadApp();
  App.selectedCourse = COURSE;
  document.getElementById('app').innerHTML = '<div id="onboarding"></div>';
  App.renderLeftEmpty();
  assertEqual(shellRenders(), 0, 'must not replace the onboarding screen');
  assertEqual(App.selectedCourse, COURSE);
  assertEqual(document.getElementById('app').innerHTML, '<div id="onboarding"></div>');
});

test('app views: reset() from the schedule view shows home', () => {
  const { App, document } = loadApp();
  App._homeView = 'plan';
  App.reset();
  assertEqual(leftBodyHtml(document), HOME_MARKER);
});

// Navigation history (Back everywhere): the tests have no History API, so the
// steps are kept in App._navEntries and Back walks them directly.
function loadNavApp() {
  // The real course card (it records its step), on the small catalog of the minors tests.
  const env = loadApp({ realTree: true, realCard: true });
  const { App } = env;
  App.profile = STUDENT('CS', []);
  App._buildCatalog(minorsCatalog(), [], MINORS_JSON);
  App.activeSemester = 'F26';
  App.renderShell();
  App._refreshSemesterOptions = () => {};
  App.renderLeftEmpty();
  return env;
}
const backButton = document => {
  const m = /<button type="button" class="dc-back-link" onclick="App.navBack\(\)">([^<]+)<\/button>/.exec(document.getElementById('leftBody').innerHTML);
  return m ? m[1] : null;
};

test('navigation: course to course, Back returns to the course before, then home', () => {
  const { App, document } = loadNavApp();
  App.selectCourseFromTree('15-112');
  assertEqual(backButton(document), 'Back to home');
  App.selectCourseFromTree('15-122');
  assertEqual(backButton(document), 'Back to 15-112', 'a course opened from a course');
  App.navBack();
  assertEqual(App.selectedCourse.course_code, '15-112');
  assertEqual(backButton(document), 'Back to home');
  App.navBack();
  assertTrue(!App.selectedCourse && App._homeView === 'home', 'home again');
});

test('navigation: the planner and a schedule return to where they were opened from', async () => {
  const { App, document } = loadNavApp();
  App.selectCourseFromTree('15-150');
  await App.showPlanView();
  assertEqual(backButton(document), 'Back to 15-150', 'schedules opened from a course');
  App.createNewPlan('Fall plan');
  assertEqual(backButton(document), 'Back to schedules', 'a schedule opened from the list');
  assertFalse(document.getElementById('leftBody').innerHTML.includes('>All schedules</button>'), 'no second button to the same place');
  App.selectCourseFromTree('15-112');
  assertEqual(backButton(document), 'Back to Fall plan', 'a course opened from a schedule');
  App.navBack();
  assertEqual([App._homeView, App.selectedCourse], ['plan', null]);
  assertTrue(document.getElementById('leftBody').innerHTML.includes('Fall plan'));
  App.navBack();
  App.navBack();
  assertEqual(App.selectedCourse && App.selectedCourse.course_code, '15-150', 'back to the course the planner was opened from');
});

test('the schedules list is drawn at once; plans shared from the server are added when they arrive', async () => {
  const { App, ctx, document } = loadNavApp();
  let answer;
  ctx.apiGetPlans = () => new Promise(r => { answer = r; });
  App.selectCourseFromTree('15-150');
  App.authMode = 'authed';
  const opened = App.showPlanView();
  const html = () => document.getElementById('leftBody').innerHTML;
  assertEqual(backButton(document), 'Back to 15-150', 'drawn before the server answers');
  assertTrue(html().includes('Your schedules'));
  answer({ ok: true, data: { plans: [{ id: 7, name: 'Shared plan', shared_from: { name: 'Sara' }, items: [] }] } });
  await opened;
  assertTrue(html().includes('Shared plan') && html().includes('From Sara'), 'the shared plan is added');
  assertEqual(backButton(document), 'Back to 15-150', 'still one step');
});

test('navigation: drawing the same view again adds no step; going home from anywhere is a step', async () => {
  const { App, document } = loadNavApp();
  App.selectCourseFromTree('15-112');
  const steps = App._navIdx;
  App.renderCourseCard(App.selectedCourse);
  App.renderCourseCard(App.selectedCourse);
  assertEqual(App._navIdx, steps, 'a redraw is not a step');
  await App.showPlanView();
  App.renderLeftEmpty();
  assertEqual(App._navIdx, steps + 2);
  App.navBack();
  assertEqual(App._homeView, 'plan', 'Back from home returns to the schedules');
});

test('navigation: with the History API every step is a browser entry, and Back is the browser\'s Back', async () => {
  const { App, ctx } = loadNavApp();
  const calls = [];
  ctx.history = { state: null, pushState(st) { calls.push(['push', st.cfNav, st.d.v]); this.state = st; },
    replaceState(st) { calls.push(['replace', st.cfNav, st.d.v]); this.state = st; }, back() { calls.push(['back']); } };
  App._navEntries = []; App._navIdx = -1;
  App.renderLeftEmpty();
  App.selectCourseFromTree('15-122');
  await App.showPlanView();
  App.navBack();
  assertEqual(calls, [['replace', 0, 'home'], ['push', 1, 'course'], ['push', 2, 'plans'], ['back']]);
});

test('no arrows on buttons: the onboarding Continue and the landing buttons', () => {
  const app = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const landing = fs.readFileSync(path.join(ROOT, 'js/landing.js'), 'utf8');
  for (const [name, src] of [['js/app.js', app], ['js/landing.js', landing]]) {
    assertFalse(/[→←⬇]\s*(<\/|'|`)/.test(src) || /(>|')\s*[→←⬇]/.test(src), name + ' has an arrow in a label');
  }
  assertTrue(app.includes('onclick="App._finishOnboarding()">Continue</button>'));
});

test('the sign-in page prefetches the app scripts, styles and data at the URLs app.html uses', () => {
  const app = fs.readFileSync(path.join(ROOT, 'app.html'), 'utf8');
  const landing = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  // In a template that js/landing.js adds once the card is drawn, never in the head itself.
  const template = /<template id="cfPrefetch">([\s\S]*?)<\/template>/.exec(landing);
  assertTrue(!!template, 'the prefetch links are in <template id="cfPrefetch">');
  assertFalse(/<link rel="prefetch"/.test(landing.replace(template[0], '')), 'no prefetch link outside the template');
  const prefetch = [...template[1].matchAll(/<link rel="prefetch" href="([^"]+)"/g)].map(m => m[1]).sort();
  const used = [...app.matchAll(/<script src="(js\/[^"]+)"/g), ...app.matchAll(/<link rel="stylesheet" href="(css\/[^"]+)"/g),
    ...app.matchAll(/<link rel="preload" href="([^"]+)"/g)].map(m => m[1]);
  const tag = /<meta name="cf-build" content="([^"]+)"/.exec(app)[1];
  used.push(`data/course_descriptions.json?v=${tag}`);  // fetched by the app once it is up
  assertEqual(prefetch, used.sort());
  assertFalse(app.includes('accounts.google.com/gsi/client'), 'the app page does not load Google sign-in');
  assertFalse(landing.includes('accounts.google.com/gsi/client'), 'nor the sign-in page on every visit (js/landing.js loads it for its button)');
});

test('descriptions: they arrive after the catalog, fill every course, keep an admin edit, and show on an open card', () => {
  const { App, ctx } = loadApp({ realCard: true });
  const base = [
    { course_code: '15-112', course_name: 'Fundamentals', units: 12, requirements: {}, offered: ['F26'] },
    { course_code: '15-122', course_name: 'Imperative', units: 12, requirements: {}, offered: ['F26'] },
  ];
  App.profile = STUDENT('CS', []);
  App._catalogHasDescriptions = false;
  App._buildCatalog(base, [{ course_code: '15-122', fields: { description: 'Edited by an admin.' } }], null, []);
  App.renderShell();
  App.selectCourseFromTree('15-112');
  assertFalse(App._descriptionsReady());
  let rendered = 0;
  const real = App.renderCourseCard.bind(App);
  App.renderCourseCard = c => { rendered++; return real(c); };
  App._descriptionsMap = { '15-112': 'Python and problem solving.', '15-122': 'C0 and C.' };
  App._attachDescriptions(App._descriptionsMap);
  assertTrue(App._descriptionsReady());
  const byCode = code => App.courses.find(c => c.course_code === code);
  assertEqual(byCode('15-112').description, 'Python and problem solving.');
  assertEqual(byCode('15-122').description, 'Edited by an admin.', 'the edit stays');
  assertEqual(byCode('15-122')._catalog.description, 'C0 and C.', 'the catalog text goes in _catalog');
  assertEqual(App._scrapedCourses.find(c => c.course_code === '15-112').description, 'Python and problem solving.', 'a rebuild keeps it');
  assertEqual(rendered, 1, 'the open card is drawn again with its description');
});

test('app.html preloads the catalog and the minors at the exact URLs js/api.js fetches', () => {
  const html = fs.readFileSync(path.join(ROOT, 'app.html'), 'utf8');
  const tag = /<meta name="cf-build" content="([^"]+)"/.exec(html)[1];
  const preloads = [...html.matchAll(/<link rel="preload" href="([^"]+)" as="fetch" crossorigin="anonymous"(?: fetchpriority="low")? \/>/g)].map(m => m[1]);
  // js/api.js on its own, with a page whose cf-build meta is the one in app.html.
  const ctx = { document: { querySelector: sel => (sel === 'meta[name="cf-build"]' ? { getAttribute: () => tag } : null) },
    localStorage: new MemoryStorage(), sessionStorage: new MemoryStorage(), console, setTimeout, clearTimeout };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/api.js'), 'utf8'), ctx, { filename: 'js/api.js' });
  const expected = vm.runInContext('[_bundledDataUrl(CATALOG_DATA), _bundledDataUrl(MINORS_DATA)]', ctx);
  assertEqual(preloads, expected);
  assertTrue(!/\?v=/.test(html.replace(/(href|src)="[^"]*"/g, '')), 'no version query text outside href and src (the bump script would rewrite it)');
});

test('app views: there is no guest mode; a stale guest flag is cleared and the app asks for a session', async () => {
  const { App, ctx } = loadApp();
  for (const name of ['setGuestRole', 'exitGuest', '_readGuestFlag', '_guestBannerHtml', 'isGuest']) {
    assertTrue(typeof App[name] === 'undefined', name);
  }
  ctx.URLSearchParams = URLSearchParams;
  ctx.sessionStorage.setItem('cf_guest', '1');
  let redirected = false;
  App._redirectToLogin = () => { redirected = true; };
  ctx.apiGetMe = async () => ({ ok: false, status: 401 });
  App.applyTheme = () => {};
  await App.init();
  assertEqual(ctx.sessionStorage.getItem('cf_guest'), null, 'the old flag is removed');
  assertTrue(redirected, 'no session: back to the sign-in page');
});

// Admin course editor.
function loadCourseAdmin() {
  const env = loadApp();
  const { App, document, ctx } = env;
  const reqs = () => ({ CS: [], IS: [], BA: [], BS: [] });
  App.courses = [
    { course_code: '85-110', course_name: 'Cognitive Psychology', requirements: reqs(), offered: ['F26'] },
    { course_code: '15-112', course_name: 'Fundamentals of Programming', requirements: reqs(), offered: ['F26'] },
  ];
  App.courseIndex = vm.runInContext('buildCourseIndex', ctx)(App.courses);
  App._archivedCourses = [];
  const content = document.createElement('div');
  content.scrollIntoView = () => {};
  document.live.set('admContent', content);
  App._syncCourseDraft = () => {};
  App._collectPendingCourseReqs = () => {};
  App._setCourseSaving = () => {};
  const notices = [];
  App._courseFormNotice = (msg) => { if (msg) notices.push(msg); };
  const calls = [];
  ctx.apiEditCourse = (key, body) => { calls.push({ key, body }); return new Promise(() => {}); };
  ctx.apiArchiveCourse = (key) => { calls.push({ archive: key }); return new Promise(() => {}); };
  ctx.confirm = () => true;
  return { ...env, notices, calls };
}

test('course editor: a row saves under its own code', () => {
  const { App, notices, calls } = loadCourseAdmin();
  App._openCourseEditor('85-110', false);
  App._courseAdmin.draft.course_name = 'Cognitive Psychology (edited)';
  App._saveCourse();
  assertEqual(notices, []);
  assertEqual(calls.length, 1);
  assertEqual(calls[0].key, '85-110');
});

test('course editor: renumbering onto a code already in the catalog is a clash', () => {
  const { App, notices, calls } = loadCourseAdmin();
  App._openCourseEditor('15-112', false);
  App._courseAdmin.draft.course_code = '85-110';
  App._saveCourse();
  assertTrue(notices.some(n => n.includes('85-110 is already in the catalog')), notices.join(' | '));
  assertEqual(calls, []);
});

// ── Minors in the requirement map ────────────────────────────
// The real renderTree() with a small catalog and the real data/minors.json.
const MINORS_JSON = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'minors.json'), 'utf8'));

function minorsCatalog() {
  const course = (code, name, units, reqs) => {
    const requirements = { CS: [], IS: [], BA: [], BS: [] };
    for (const [major, requirement, type] of reqs || []) requirements[major].push({ requirement, type: !!type, major });
    return { course_code: code, course_name: name, units, requirements, offered: ['F26'] };
  };
  return [
    course('15-112', 'Fundamentals of Programming and Computer Science', 12,
      [['CS', 'Computer Science---Intro Programming'], ['IS', 'Information Systems Core---Programming']]),
    course('15-122', 'Principles of Imperative Computation', 12,
      [['CS', 'Computer Science---Imperative'], ['IS', 'Information Systems Core---Data Structures']]),
    course('15-150', 'Principles of Functional Programming', 12,
      [['CS', 'Computer Science---Functional'], ['IS', 'Information Systems Breadth---Functional']]),
    course('15-210', 'Parallel and Sequential Data Structures and Algorithms', 12,
      [['CS', 'Computer Science---Algorithms'], ['IS', 'Information Systems Breadth---Algorithms']]),
    course('21-127', 'Concepts of Mathematics', 12, [['CS', 'Mathematics and Probability---Mathematical Foundations for CS']]),
    course('21-241', 'Matrices and Linear Transformations', 11, [['CS', 'Mathematics and Probability---Matrix/Linear Algebra']]),
    course('21-228', 'Discrete Mathematics', 9, []),
    course('21-301', 'Combinatorics', 9, []),
    course('36-200', 'Reasoning with Data', 9, []),
    course('85-110', 'Cognitive Psychology', 9,
      [['CS', 'GenEd---Category 1: Cognition---Cognition, Choice, and Behavior (CS, CB, & HCI)', true]]),
    course('85-130', 'Social Psychology', 9, []),
    course('85-310', 'Research Methods in Cognitive Psychology', 9, []),
    course('85-352', 'Evolutionary Psychology', 9, []),
    course('03-121', 'Modern Biology', 9, []),
    course('03-362', 'Cellular Neuroscience', 9, []),
    course('70-381', 'Marketing I', 9, []),
    course('70-452', 'Introduction to Product Management', 9, []),
    course('73-102', 'Principles of Microeconomics', 9, []),
    course('70-389', 'Design Thinking with AI', 9, []),
    course('70-385', 'Consumer Behavior', 9, []),
  ];
}

function loadMinorsApp(profile, extra = {}) {
  const env = loadApp({ realTree: true });
  const { App } = env;
  Object.assign(App, extra);
  App.profile = profile;
  App._buildCatalog(minorsCatalog(), [], MINORS_JSON);
  App.activeSemester = 'F26';
  App.layoutMode = 'split';
  if (profile.primary && profile.primary !== 'AS') App.activeMajor = profile.primary;
  App.autoExpandFirstLevel(App.activeMajor);  // as loadData() does
  App.renderShell();
  return env;
}

const treeHtml = document => document.getElementById('rightBody').innerHTML;
const STUDENT = (primary, minors) => ({ role: 'student', primary, secondary: minors[0] || null, secondaries: minors, scope: null });
// The Minors tab dropdown, and the minor codes it offers in order.
const minorsPickerHtml = html => {
  const start = html.indexOf('id="mnBrowsePick"');
  return start < 0 ? '' : html.slice(start, html.indexOf('</select>', start));
};
const pickerValues = picker => [...picker.matchAll(/<option value="([^"]+)"/g)].map(m => m[1]);

test('minors: a student sees each chosen minor after the major, with its limit and the double counting tags', () => {
  const { App, document } = loadMinorsApp(STUDENT('CS', ['psychology', 'math']));
  App.renderTree();
  const html = treeHtml(document);
  assertFalse(html.includes('mn-programs') || html.includes('mnMinorAdd') || html.includes('mnMajorPick'), 'no Major/Minors bar above the tree (the navbar badge edits the programs)');
  const iMajor = html.indexOf('data-tree-major="CS"');
  const iPsych = html.indexOf('id="mn-section-psychology"');
  const iMath = html.indexOf('id="mn-section-math"');
  assertTrue(iMajor >= 0 && iPsych > iMajor && iMath > iPsych, 'the major first, then the minors in the chosen order');
  assertTrue(html.includes('Psychology minor') && html.includes('Mathematical Sciences minor'));
  assertTrue(html.includes('Courses may also count toward your major or another minor without a limit.'), 'Psychology limit');
  assertTrue(html.includes('without a limit, except courses used for Mathematical Sciences Electives.'), 'Math limit');
  assertTrue(html.includes('Audit rule: Courses may double count without any limit with other programs unless specified otherwise.'));
  assertTrue(html.includes('data-tree-major="minor:psychology"'), 'minor categories render as tree cards');
  assertTrue(html.includes('Also counts for Psychology minor'), 'the major tree names the minor');
  assertTrue(html.includes('Also counts for CS Gen Ed'), 'the minor tree names the major');
});

// The course status feature (round controls on tree rows, status buttons on the
// course card, progress bars, "N of M requirements done" and warnings built
// from marked courses) is gone; a value an older version saved in
// cf_course_status is left in the browser and changes nothing.
test('minors: no status controls, progress, version line or marks based warnings; an old cf_course_status is ignored and kept', () => {
  const saved = JSON.stringify({ '15-112': 'completed', '15-122': 'completed', '15-150': 'completed', '15-210': 'completed', '85-110': 'in_progress' });
  const env = loadApp({ realTree: true, realCard: true });
  const { App, document, ctx } = env;
  ctx.localStorage.setItem('cf_course_status', saved);
  App.profile = STUDENT('IS', ['cs', 'psychology']);
  App._buildCatalog(minorsCatalog(), [], MINORS_JSON);
  App.activeSemester = 'F26';
  App.layoutMode = 'split';
  App.activeMajor = 'IS';
  App.autoExpandFirstLevel('IS');
  App.renderShell();
  App.renderTree();
  let html = treeHtml(document);
  const gone = ['cs-btn', 'data-action="course-status', 'data-status-key', 'tr-leaf-completed', 'tr-leaf-in_progress', 'mn-st',
    'mn-progress', 'mn-bar', 'mn-warn', 'mn-prog-hint', 'mn-version', 'Click the circle', 'requirements done', 'Mark the courses',
    'you marked', 'Counted in', 'Version:', 'Pittsburgh version'];
  assertEqual(gone.filter(t => html.includes(t)), [], 'nothing of the status feature in the tree');
  assertTrue(html.includes('id="mn-section-cs"') && html.includes('id="mn-section-psychology"'));
  assertTrue(html.includes('At most 2 courses may also count toward your major or another minor. Courses used for Prerequisites do not count toward this limit.'),
    'the limit line stays');
  assertTrue(html.includes('Also counts for IS'), 'the minor tree still names the major');
  App.switchMajor('MINORS');
  App.browseMinor('sociology');
  html = treeHtml(document);
  assertEqual(gone.filter(t => html.includes(t)), [], 'nothing of it in the Minors tab');
  assertFalse(/EY2023|Version|Pittsburgh/.test(html), 'no version line, no campus');
  App._selectCourse(App.courses.find(c => c.course_code === '15-122'));
  const card = leftBodyHtml(document);
  assertTrue(card.includes('15-122'));
  assertFalse(/cc-status|Your status|Not taken|course-status/.test(card), 'no status buttons on the course card');
  assertEqual(ctx.localStorage.getItem('cf_course_status'), saved, 'the old value is left alone');
});

test('minors: the tree filters hide a course even when an old cf_course_status marked it', () => {
  const { App, document, ctx } = loadMinorsApp(STUDENT('CS', ['psychology']));
  ctx.localStorage.setItem('cf_course_status', JSON.stringify({ '85-110': 'completed' }));
  App.renderTree();
  assertTrue(treeHtml(document).includes('data-course-code="85-110"'), 'offered in Fall 2026');
  App.activeSemester = 'S27';  // no course of this catalog runs in Spring 2027
  App.renderTree();
  const html = treeHtml(document);
  assertFalse(html.includes('data-course-code="85-110"'), 'a marked course no longer always shows');
  assertTrue(html.includes('id="mn-section-psychology"'), "the minor's requirements still show");
});

test('minors: a course code in a minor note is never split at its hyphen', () => {
  const { App } = loadMinorsApp(STUDENT('CS', []));
  assertEqual(App._minorTextHtml('Take 15-122 first.'), 'Take <span class="mn-code">15-122</span> first.');
});

test('minors: the Minors tab lists every minor and shows the chosen one in full (faculty view)', () => {
  const { App, document } = loadMinorsApp({ role: 'professor', primary: 'AS', secondary: null, scope: null });
  const tabs = App._renderMajorTabs();
  assertTrue(tabs.includes('data-major="MINORS"') && tabs.includes('All 17 minors'));
  App.switchMajor('MINORS');
  let html = treeHtml(document);
  let picker = minorsPickerHtml(html);
  assertEqual(pickerValues(picker).length, 17, 'every minor in the dropdown');
  assertTrue(picker.includes('<option value="" selected disabled>Choose a minor</option>'), 'the placeholder');
  assertFalse(picker.includes('<optgroup'), 'no groups without minors of your own');
  assertTrue(html.includes('Choose a minor to see its full requirements.'));
  App.browseMinor('neuroscience');
  html = treeHtml(document);
  assertTrue(minorsPickerHtml(html).includes('<option value="neuroscience" selected>'), 'the dropdown shows the chosen minor');
  assertFalse(minorsPickerHtml(html).includes('Choose a minor'), 'no placeholder once a minor is chosen');
  assertTrue(html.includes('id="mn-section-neuroscience"'));
  for (const name of ['Required Courses', 'Modern Biology', 'Neuroscience Core', 'Neurobiology Electives']) {
    assertTrue(html.includes(name), name);
  }
  assertTrue(html.includes('data-course-code="03-121"') && html.includes('data-course-code="03-362"'));
  assertTrue(html.includes('At most 2 courses may also count toward a student&#039;s major or another minor.'));
  assertFalse(html.includes('mn-programs'), 'no programs bar for faculty');
});

test('minors: Product Management shows its catalog requirements and the catalog double counting rule', () => {
  const { App, document } = loadMinorsApp(STUDENT('CS', ['product']));
  App.renderTree();
  const html = treeHtml(document);
  assertTrue(html.includes('id="mn-section-product"') && html.includes('Product Management minor'));
  assertFalse(html.includes('Minor in Product Management'), 'the official name only repeats the title');
  assertFalse(html.includes('Version:') || html.includes('2026-2027 Catalog'), 'the version stays in minors.json, unseen');
  for (const name of ['Required', 'Marketing I', 'Introduction to Product Management', 'Principles of Microeconomics',
    'Course in Design Thinking', 'Marketing Course']) {
    assertTrue(html.includes(name), name);
  }
  assertTrue(html.includes('data-course-code="70-452"') && html.includes('data-course-code="70-389"'));
  assertTrue(html.includes('At most 1 course may also count toward your major or another minor.'));
  assertTrue(html.includes('Catalog rule: While there are no double counting restrictions between the minor and'));
  assertFalse(html.includes('Audit rule:'), 'the rule comes from the catalog page, not an audit file');
});

test('minors: no minor shows a campus note; Product Management is not open to BA majors', () => {
  const { App, document } = loadMinorsApp({ role: 'professor', primary: 'AS', secondary: null, scope: null });
  App.switchMajor('MINORS');
  for (const code of ['business_analytics', 'finance', 'sociology', 'history', 'tech_entre', 'product']) {
    App.browseMinor(code);
    const html = treeHtml(document);
    assertTrue(html.includes(`id="mn-section-${code}"`), code);
    assertFalse(/Pittsburgh version|Campus not stated|mn-pill-campus|mn-campus/i.test(html), code);
  }
  const ba = loadMinorsApp(STUDENT('BA', []), {});
  ba.App._refreshSemesterOptions = () => {};
  ba.App.addStudentMinor('product');
  assertEqual(ba.App.profile.secondaries, [], 'product is not open to BA majors');
  ba.App.switchMajor('MINORS');
  ba.App.browseMinor('product');
  assertTrue(treeHtml(ba.document).includes('Not open to BA majors'));
});

test('minors: the Minors tab dropdown lists a student\'s own minors first; the header has the add button or says it is theirs', () => {
  const { App, document } = loadMinorsApp(STUDENT('CS', ['psychology', 'math']));
  App.switchMajor('MINORS');
  App.browseMinor('finance');
  let html = treeHtml(document);
  const picker = minorsPickerHtml(html);
  const values = pickerValues(picker);
  assertEqual(values.length, 17, 'every minor once');
  assertEqual(values.slice(0, 2), ['math', 'psychology'], 'your minors first, by name');
  assertTrue(picker.indexOf('<optgroup label="Your minors">') >= 0
    && picker.indexOf('<optgroup label="Your minors">') < picker.indexOf('<optgroup label="Other minors">'));
  assertTrue(html.includes('data-action="minor-add" data-minor="finance"'), 'Add to my minors');
  assertFalse(/Pittsburgh version|mn-campus/.test(html), 'no campus note');
  App.browseMinor('psychology');
  html = treeHtml(document);
  assertTrue(html.includes('Your minor</span>'));
  assertFalse(html.includes('data-action="minor-add"'), 'no add button on your own minor');
  assertTrue(html.includes('72 units'));
  assertFalse(html.includes('Minor in Psychology'), 'the official name only repeats the title');
});

test('minors: a student adds and removes minors in the tree', () => {
  const { App, document, ctx } = loadMinorsApp(STUDENT('CS', []), {});
  App._refreshSemesterOptions = () => {};
  App.addStudentMinor('psychology');
  App.addStudentMinor('math');
  App.addStudentMinor('cs');  // not open to CS majors
  assertEqual(App.profile.secondaries, ['psychology', 'math']);
  assertEqual(JSON.parse(ctx.localStorage.getItem('cf_minors')), ['psychology', 'math'], 'saved on this device');
  App.removeStudentMinor('math');
  assertEqual(App.profile.secondaries, ['psychology']);
  App.addStudentMinor('business');
  App.setStudentMajor('BA');
  assertEqual([App.profile.primary, App.profile.secondaries], ['BA', ['psychology']], 'business is not open to BA majors');
  App.switchMajor('MINORS');
  App.browseMinor('finance');
  assertTrue(treeHtml(document).includes('Not open to BA majors'));
});

test('minors: picking in the Minors tab dropdown draws only the minor under it', () => {
  const { App, document } = loadMinorsApp(STUDENT('CS', ['psychology']));
  App.browseMinorCode = null;
  App.switchMajor('MINORS');
  assertTrue(treeHtml(document).includes('id="mnBrowseBody"'));
  // The fake document makes elements only for #app's children: add the body the browser would have.
  const body = { id: 'mnBrowseBody', innerHTML: '' };
  document.live.set('mnBrowseBody', body);
  const tree = treeHtml(document);
  App._onBrowseMinorPick('math');
  assertEqual(App.browseMinorCode, 'math');
  assertEqual(treeHtml(document), tree, 'the dropdown is not drawn again');
  assertTrue(body.innerHTML.includes('id="mn-section-math"') && body.innerHTML.includes('Filtered by'));
  document.live.delete('mnBrowseBody');
  App._onBrowseMinorPick('economics');  // without the body (another tab drawn), the whole tab is drawn
  assertTrue(treeHtml(document).includes('id="mn-section-economics"'));
});

test('minors: a signed-in student saves to the account one request at a time, the latest list last', async () => {
  const { App, ctx } = loadMinorsApp(STUDENT('CS', []), { authMode: 'authed' });
  const calls = [];
  const pending = [];
  ctx.apiPatchMe = body => {
    calls.push(JSON.parse(JSON.stringify(body)));
    return new Promise(resolve => pending.push(() => resolve({ ok: true, data: { minor_codes: body.minor_codes } })));
  };
  const ticks = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
  const first = App.addStudentMinor('psychology');
  const second = App.addStudentMinor('math');
  const third = App.removeStudentMinor('psychology');
  assertEqual(calls, [{ primary_program: 'CS', minor_codes: ['psychology'] }], 'one request in flight');
  pending.shift()();
  await ticks();
  assertEqual(calls.length, 2, 'the changes made meanwhile go in one more request');
  assertEqual(calls[1], { primary_program: 'CS', minor_codes: ['math'] });
  pending.shift()();
  await Promise.all([first, second, third]);
  assertEqual(calls.length, 2);
  assertEqual(App.authedUser.minor_codes, ['math']);
});

test('minors: without minors.json the tree still renders and the minor says why', () => {
  const { App, document } = loadApp({ realTree: true });
  App.profile = STUDENT('CS', ['psychology']);
  App._minorsLoadError = 'HTTP 404';
  App._buildCatalog(minorsCatalog(), [], null);
  App.layoutMode = 'split';
  App.renderShell();
  App.renderTree();
  assertTrue(treeHtml(document).includes('data-tree-major="CS"'));
  assertTrue(treeHtml(document).includes('The minor requirements could not be loaded.'));
  App.switchMajor('MINORS');
  assertTrue(treeHtml(document).includes('The minor requirements could not be loaded.'));
});


// ── Semester picker ──────────────────────────────────────────
// The real loadData() with the network stubbed: the picker lists the SOC's
// semesters (courses.json "soc_semesters") and opens on the newest fall or
// spring with Qatar sections; the semester picked last is kept on this device
// (cf_semester).
const SOC_SEMESTERS = ['S27', 'F26', 'M26', 'S26', 'F25'];

function semesterCatalog(...extra) {
  const off = (semester_code, campus) => ({ semester_code, campus, modality: 'In Person', section: 'A', days_times: 'MW 10:00AM-11:20AM' });
  const course = (code, name, path, offerings) => {
    const requirements = { CS: [{ requirement: path, type: false, major: 'CS' }], IS: [], BA: [], BS: [] };
    return { course_code: code, course_name: name, units: 12, requirements, offerings, offered: [...new Set(offerings.map(o => o.semester_code))] };
  };
  return [
    course('15-112', 'Fundamentals of Programming', 'Computer Science---Intro Programming',
      [off('F25', 'Qatar'), off('S26', 'Qatar'), off('M26', 'Pittsburgh'), off('F26', 'Qatar'), off('S27', 'Qatar')]),
    course('15-122', 'Principles of Imperative Computation', 'Computer Science---Imperative', [off('F26', 'Qatar')]),
    ...extra,
  ];
}

// Faculty and admins open one student's major and minors together in the
// same tree, read only (the original request's Step 3; README 8.10).
const ALICE = { id: 7, role: 'student', name: 'Alice Student', email: 'alice@andrew.cmu.edu', primary_program: 'CS', minor_codes: ['psychology', 'math'] };
const STAFF = role => ({ role, primary: 'AS', secondary: null, secondaries: [], scope: null });

test('staff view: faculty and admins see a student\'s major with the minors below it, read only, and go back', () => {
  for (const role of ['professor', 'admin']) {
    const { App, document } = loadMinorsApp(STAFF(role));
    App.viewStudentPrograms(ALICE);
    assertEqual(App.activeMajor, 'CS', role + ': the tree opens on the student\'s major');
    const html = treeHtml(document);
    assertTrue(html.includes('class="mn-viewing"') && html.includes('Viewing Alice Student'), role + ': the banner names the student');
    assertTrue(html.includes('Computer Science major; Psychology and Mathematical Sciences minors. Read only.'), role + ': the banner lists the programs');
    const iMajor = html.indexOf('data-tree-major="CS"');
    const iPsych = html.indexOf('id="mn-section-psychology"');
    const iMath = html.indexOf('id="mn-section-math"');
    assertTrue(iMajor >= 0 && iPsych > iMajor && iMath > iPsych, role + ': the major first, then the minors in the student\'s order');
    assertTrue(html.includes('Courses may also count toward this student&#039;s major or another minor without a limit.'), role + ': the limit names this student');
    assertTrue(html.includes('Also counts for Psychology minor') && html.includes('Also counts for CS Gen Ed'), role + ': the double counting tags follow the student');
    assertFalse(html.includes('class="mn-programs"') || html.includes('data-action="minor-remove"') || html.includes('id="mnMinorAdd"'), role + ': nothing to edit');
    assertFalse(html.includes('Add to my minors'), role + ': no add buttons');
    // Another major tab keeps the banner but shows no minors.
    App.switchMajor('IS');
    const other = treeHtml(document);
    assertTrue(other.includes('Viewing Alice Student') && !other.includes('id="mn-section-psychology"'), role + ': other majors show only their tree');
    App.exitStudentView();
    App.switchMajor('CS');
    const back = treeHtml(document);
    assertFalse(back.includes('mn-viewing') || back.includes('id="mn-section-psychology"'), role + ': back to the plain major tree');
    assertEqual(App.viewingStudent, null);
  }
});

test('staff view: a student without a major is not opened; students cannot use it', () => {
  const toasts = [];
  const { App, ctx } = loadMinorsApp(STAFF('professor'));
  ctx.showToast = msg => toasts.push(msg);
  App.viewStudentPrograms({ name: 'New Student', email: 'new@andrew.cmu.edu', primary_program: null, minor_codes: [] });
  assertEqual(App.viewingStudent, null);
  assertEqual(toasts.pop(), 'New Student has not chosen a major yet.');
  // Unknown minor codes are left out of the view.
  App.viewStudentPrograms(Object.assign({}, ALICE, { minor_codes: ['psychology', 'not_a_minor'] }));
  assertEqual(JSON.stringify(App.viewingStudent.minors), '["psychology"]');
  const student = loadMinorsApp(STUDENT('CS', ['psychology']));
  student.App.viewStudentPrograms(ALICE);
  assertEqual(student.App.viewingStudent, null, 'a student viewer is ignored');
});

test('staff view: Admin, Users has View programs on student rows only', () => {
  const { App, document } = loadMinorsApp(STAFF('admin'));
  const prof = { id: 8, role: 'professor', name: 'Prof', email: 'prof@andrew.cmu.edu', primary_program: 'CS', minor_codes: [] };
  assertTrue(App._renderUserAdminRow(ALICE).includes('App._viewUserPrograms(7)'));
  assertFalse(App._renderUserAdminRow(prof).includes('View programs'));
  App._userAdminState.items = [ALICE, prof];
  App._viewUserPrograms(7);
  assertTrue(treeHtml(document).includes('Viewing Alice Student'));
});

test('staff view: the Students view finds any student and opens one; favorites stay private', async () => {
  const { App, document, ctx } = loadMinorsApp(STAFF('professor'));
  App.authMode = 'authed';
  const searches = [];
  ctx.apiGetWishlistInterest = async () => ({ ok: true, data: { courses: [
    { course_code: '85-110', students: 3 }, { course_code: '15-122', students: 1 },
  ], total_courses: 5, students: 4 } });
  ctx.apiListStudents = async q => { searches.push(q); return { ok: true, data: { total: 1, items: [
    { id: 9, name: 'Bob Builder', email: 'bob@andrew.cmu.edu', primary_program: 'BA', minor_codes: ['economics'] },
  ] } }; };
  assertTrue(typeof App.showStudentFavorites === 'undefined', 'the per student favorites roster is gone');
  // The fake DOM makes elements only for ids under #app; give the view's parts one.
  document.live.set('sfInterestBody', { innerHTML: '' });
  await App.showStudentsView();
  const left = document.getElementById('leftBody').innerHTML;
  assertTrue(left.includes('Find a student') && left.includes('id="sfFindResults"'));
  assertTrue(left.includes('Course interest') && left.includes('Names and notes are not shown.'));
  const interest = document.getElementById('sfInterestBody').innerHTML;
  assertTrue(interest.includes('85-110') && interest.includes('3 students') && interest.includes('1 student<'), 'counts per course');
  assertTrue(interest.includes('Top 2 of 5 saved courses.'));
  document.live.set('sfFindResults', { innerHTML: '' });
  await App._findStudents(' bob ');
  assertEqual(searches.pop(), 'bob');
  const found = document.getElementById('sfFindResults').innerHTML;
  assertTrue(found.includes('Bob Builder') && found.includes(' · Economics minor') && found.includes("App._viewListedStudent('found', 0)"));
  App._viewListedStudent('found', 0);
  assertEqual(App.activeMajor, 'BA');
  const html = treeHtml(document);
  assertTrue(html.includes('Viewing Bob Builder') && html.includes('id="mn-section-economics"'));
});

test('minors: no renumbering note or old number is shown; the quoted rule is under About', () => {
  const { App, document } = loadMinorsApp(STUDENT('CS', ['psychology']));
  App.renderTree();
  const html = treeHtml(document);
  assertFalse(html.includes('Old numbers in the official file'), 'the long note is not shown');
  assertFalse(html.includes('Any 2 survey courses.'), 'no note that only repeats the badge');
  assertTrue(html.includes('data-course-code="85-110"'), 'the course is listed under its current number');
  assertFalse(/was 85-\d{3}|85-211/.test(html), 'no old number beside it');
  const header = html.slice(html.indexOf('id="mn-section-psychology"'), html.indexOf('mn-about'));
  assertFalse(header.includes('Audit rule:'), 'the quoted rule is under About this minor, not in the header');
});

async function loadSemesterApp(catalog, saved, socSemesters = SOC_SEMESTERS) {
  const env = loadApp();
  const { App, ctx } = env;
  if (saved !== undefined && saved !== null) ctx.localStorage.setItem('cf_semester', JSON.stringify(saved));
  ctx.fetchCatalog = async () => ({ courses: JSON.parse(JSON.stringify(catalog)), socSemesters });
  ctx.fetchMinors = async () => MINORS_JSON;
  ctx.apiGetCourseOverrides = async () => ({ ok: true, data: { items: [] } });
  await App.loadData();
  return env;
}

// Counts the catalog and admin edit requests; the account check waits until the test answers it.
function stubCatalogRequests(ctx) {
  const calls = [];
  ctx.fetchCatalog = async () => { calls.push('catalog'); return { courses: semesterCatalog(), socSemesters: SOC_SEMESTERS, hasDescriptions: true }; };
  ctx.fetchMinors = async () => { calls.push('minors'); return MINORS_JSON; };
  ctx.apiGetCourseOverrides = async () => { calls.push('edits'); return { ok: true, data: { items: [] } }; };
  ctx.apiGetMinorOverrides = async () => { calls.push('minor settings'); return { ok: true, data: { items: [] } }; };
  return calls;
}

test('loading: the catalog, the minors and the admin edits are requested with the account check, not after it', async () => {
  const { App, ctx } = loadApp();
  ctx.URLSearchParams = URLSearchParams;
  const calls = stubCatalogRequests(ctx);
  let answerMe;
  ctx.apiGetMe = () => { calls.push('me'); return new Promise(r => { answerMe = r; }); };
  App.applyTheme = () => {};
  let redirected = false;
  App._redirectToLogin = () => { redirected = true; };
  const started = App.init();
  assertEqual([...calls].sort(), ['catalog', 'edits', 'me', 'minor settings', 'minors'], 'all asked before /api/me answers');
  answerMe({ ok: false, status: 401 });
  await started;
  assertTrue(redirected, 'no session: the sign-in page, and nothing left unhandled');
});

test('loading: the app uses the requests already on their way, and an admin save asks again', async () => {
  const { App, ctx } = loadApp();
  const calls = stubCatalogRequests(ctx);
  App._startCatalogLoad();
  await App.loadData();
  assertEqual(calls, ['catalog', 'minors', 'edits', 'minor settings'], 'one request each');
  assertTrue(App.courses.length > 0 && !!App.minorIndex);
  await App._prepareCatalog();
  assertEqual(calls.length, 8, 'after a save the edits are asked for again');
  // A request older than a minute (a first sign-in that went through onboarding) is not used.
  App._startCatalogLoad();
  App._catalogLoadAt -= 61000;
  await App.loadData();
  assertEqual(calls.length, 16, 'asked again');
});

test('loading: the descriptions file failing never stops the app', async () => {
  const { App, ctx, document } = loadApp();
  stubCatalogRequests(ctx);
  ctx.fetchCatalog = async () => ({ courses: semesterCatalog(), socSemesters: SOC_SEMESTERS, hasDescriptions: false });
  ctx.fetchDescriptions = () => { throw new Error('HTTP 404'); };
  ctx.console = Object.assign({}, console, { warn() {} });
  await App.loadData();
  assertTrue(App.courses.length > 0 && !document.getElementById('leftBody').innerHTML.includes('Failed to load data'));
  assertEqual(await App._loadDescriptions(), false, 'a later course editor may try again');
});

test('loading: a minors file that fails still lets the app run', async () => {
  const { App, ctx, document } = loadApp();
  stubCatalogRequests(ctx);
  ctx.fetchMinors = async () => { throw new Error('HTTP 404'); };
  await App.loadData();
  assertEqual(App._minorsLoadError, 'HTTP 404');
  assertTrue(App.courses.length > 0 && !document.getElementById('leftBody').innerHTML.includes('Failed to load data'));
});

test('the fonts never hold up the pages: one non-blocking link, the same on both pages, no @import', () => {
  const css = fs.readFileSync(path.join(ROOT, 'css/styles.css'), 'utf8');
  assertFalse(/@import/.test(css), 'an @import makes every script wait for Google');
  const links = ['app.html', 'index.html'].map(f => {
    const html = fs.readFileSync(path.join(ROOT, f), 'utf8');
    const found = [...html.matchAll(/<link[^>]+href="(https:\/\/fonts\.googleapis\.com\/css2[^"]+)"[^>]*>/g)];
    assertEqual(found.length, 1, f + ': one font link');
    assertTrue(found[0][0].includes('media="print" onload="this.media=\'all\'"'), f + ': not render blocking');
    return found[0][1];
  });
  assertEqual(links[0], links[1], 'the same address, so the sign-in page caches it for the app');
});

const lookupCourseIn = (App, code) => App.courses.find(c => c.course_code === code);

const semesterOptionsShown = document => {
  const html = document.getElementById('semesterSelect').innerHTML;
  return [...html.matchAll(/<option value="([^"]*)"\s*(selected)?\s*>([^<]*)</g)].map(m => (m[2] ? '*' : '') + m[3]);
};

test('semesters: the picker lists the SOC semesters and opens on Spring 2027', async () => {
  const env = loadApp();
  assertTrue(env.document.getElementById('app').innerHTML.includes('Loading semesters'), 'a placeholder until the catalog loads');
  const { App, document } = await loadSemesterApp(semesterCatalog());
  assertEqual(App.activeSemester, 'S27');
  assertEqual(semesterOptionsShown(document),
    ['All semesters', '*Spring 2027', 'Fall 2026', 'Summer 2026', 'Spring 2026', 'Fall 2025']);
  const course = code => lookupCourseIn(App, code);
  assertTrue(App.coursePassesTreeFilter(course('15-112')));
  assertFalse(App.coursePassesTreeFilter(course('15-122')), 'only offered in Fall 2026');
  assertEqual(App._normalizePlanItem({ course_code: '15-112' }).semester_code, 'S27', 'a plan row without a semester');
  assertEqual(App._popularSemester(), 'S27');
});

test('semesters: a picked semester is kept on this device while the catalog has it', async () => {
  const first = await loadSemesterApp(semesterCatalog());
  first.App.setSemester('F26');
  const saved = JSON.parse(first.ctx.localStorage.getItem('cf_semester'));
  assertEqual(saved, { code: 'F26', defaultCode: 'S27' });
  assertTrue(first.App.coursePassesTreeFilter(lookupCourseIn(first.App, '15-122')));

  const again = await loadSemesterApp(semesterCatalog(), saved);
  assertEqual(again.App.activeSemester, 'F26');
  assertEqual(semesterOptionsShown(again.document)[2], '*Fall 2026');

  const all = await loadSemesterApp(semesterCatalog(), { code: 'all', defaultCode: 'S27' });
  assertEqual(all.App.activeSemester, 'all');
  assertEqual(all.App._popularSemester(), 'S27', 'lookups under "All semesters" count for the default');
  assertEqual(all.App._normalizePlanItem({ course_code: '15-112' }).semester_code, '');

  const gone = await loadSemesterApp(semesterCatalog(), { code: 'F24', defaultCode: 'F24' });
  assertEqual(gone.App.activeSemester, 'S27', 'a semester the catalog no longer has');
});

test('semesters: a new SOC semester (F27) is listed with no code change and opens once Qatar has sections', async () => {
  const off = campus => ({ semester_code: 'F27', campus, modality: 'In Person', section: 'A' });
  const pitt = { course_code: '15-213', course_name: 'Introduction to Computer Systems', units: 12, requirements: {}, offerings: [off('Pittsburgh')] };
  const saved = { code: 'F26', defaultCode: 'S27' };
  const withF27 = ['F27', ...SOC_SEMESTERS];

  const pittOnly = await loadSemesterApp(semesterCatalog(pitt), undefined, withF27);
  assertEqual(pittOnly.App.activeSemester, 'S27', 'Pittsburgh sections alone do not move the default');
  assertEqual(semesterOptionsShown(pittOnly.document).slice(0, 3), ['All semesters', 'Fall 2027', '*Spring 2027']);

  const qatar = { ...pitt, course_code: '15-214', offerings: [off('Qatar')] };
  const fresh = await loadSemesterApp(semesterCatalog(pitt, qatar), undefined, withF27);
  assertEqual(fresh.App.activeSemester, 'F27');
  assertEqual(semesterOptionsShown(fresh.document)[1], '*Fall 2027');
  const returning = await loadSemesterApp(semesterCatalog(pitt, qatar), saved, withF27);
  assertEqual(returning.App.activeSemester, 'F27', 'a choice made before Fall 2027 came out gives way to it');
});

test('semesters: a semester that left the SOC is history: not in the picker or under All semesters, still on the card', async () => {
  const off = (semester_code, campus) => ({ semester_code, campus, modality: 'In Person', section: 'W', days_times: 'UT 10:00AM-11:15AM' });
  // soc.json still holds Fall 2024 and Summer 2025, so their sections stay in the catalog.
  const old = { course_code: '85-213', course_name: 'Human Memory', units: 9, offered: ['F22'], offered_qatar: true, offered_pitts: false,
    requirements: { CS: [{ requirement: 'Computer Science---Intro Programming', type: false, major: 'CS' }], IS: [], BA: [], BS: [] },
    offerings: [off('M25', 'Qatar'), off('F24', 'Qatar')] };
  const { App, document } = await loadSemesterApp(semesterCatalog(old), { code: 'F24', defaultCode: 'F24' });
  assertEqual(App.activeSemester, 'S27', 'a saved semester that left the SOC gives way to the default');
  assertEqual(semesterOptionsShown(document), ['All semesters', '*Spring 2027', 'Fall 2026', 'Summer 2026', 'Spring 2026', 'Fall 2025']);
  App.setSemester('all');
  assertEqual(App._visibleOfferingGroups(lookupCourseIn(App, '85-213')), [], 'no section of a semester that left the SOC');
  App.locationFilter = 'qatar';
  assertTrue(App.coursePassesTreeFilter(lookupCourseIn(App, '85-213')), 'judged like a course without sections');
  App.locationFilter = 'all';

  const card = loadApp({ realCard: true });
  card.ctx.fetchCatalog = async () => ({ courses: semesterCatalog(old), socSemesters: SOC_SEMESTERS });
  card.ctx.fetchMinors = async () => MINORS_JSON;
  card.ctx.apiGetCourseOverrides = async () => ({ ok: true, data: { items: [] } });
  await card.App.loadData();
  card.App.setSemester('all');
  card.App._selectCourse(lookupCourseIn(card.App, '85-213'));
  const html = leftBodyHtml(card.document);
  assertTrue(html.includes('<span class="cc-offered-campus">Qatar</span><span>Summer 2025 · Fall 2024</span>'), 'the offering history lists them, by campus');
  assertFalse(html.includes('Fall 2022'), 'not the older semester of the catalog, which has no campus');
  assertFalse(html.includes('cc-sched-block'), 'no section block under All semesters');
  assertTrue(html.includes('No matching sections for All semesters'));
});

test('semesters: a catalog without the SOC list falls back to the semesters with sections', async () => {
  const { App, document } = await loadSemesterApp(semesterCatalog(), undefined, null);
  assertEqual(App.activeSemester, 'S27');
  assertEqual(semesterOptionsShown(document), ['All semesters', '*Spring 2027', 'Fall 2026', 'Summer 2026', 'Spring 2026', 'Fall 2025']);
});

test('semesters: when the catalog cannot be loaded the picker stops saying it is loading', async () => {
  const { App, ctx, document } = loadApp();
  ctx.console = { log() {}, warn() {}, error() {} };
  ctx.fetchCatalog = async () => { throw new Error('offline'); };
  ctx.fetchMinors = async () => MINORS_JSON;
  ctx.apiGetCourseOverrides = async () => ({ ok: true, data: { items: [] } });
  await App.loadData();
  assertEqual(App.activeSemester, 'all');
  assertEqual(semesterOptionsShown(document), ['*All semesters']);
  assertTrue(document.getElementById('leftBody').innerHTML.includes('Failed to load data: offline'));
});

// ── Schedule planner: a lecture with its sections ────────────
// The real togglePlanSection(), course card and plan views, with a small
// catalog whose offerings are in Schedule of Classes order.
function planRow(semester_code, campus, section, days_times) {
  return { semester_code, campus, section, modality: 'In Person', days_times, instructor: '', location: '' };
}

function planCatalog() {
  const reqs = () => ({ CS: [], IS: [], BA: [], BS: [] });
  const course = (course_code, course_name, units, offerings) =>
    ({ course_code, course_name, units, requirements: reqs(), offered: ['F25', 'F26'], offerings });
  return [
    course('09-207', 'Techniques in Quantitative Analysis', 9, [
      planRow('F26', 'Pittsburgh', 'Lec 1', 'T 03:30PM-04:50PM'),
      planRow('F26', 'Pittsburgh', 'A', 'MW 02:00PM-04:20PM'),
      planRow('F26', 'Pittsburgh', 'A', 'MW 02:00PM-02:50PM'),
      planRow('F26', 'Qatar', 'Lec 2', 'U 04:00PM-04:50PM'),
      planRow('F26', 'Qatar', 'W', 'MW 02:30PM-05:30PM'),
      planRow('F25', 'Qatar', 'Lec 2', 'U 10:00AM-10:50AM'),
      planRow('F25', 'Qatar', 'W', 'MW 02:30PM-05:30PM'),
    ]),
    course('15-112', 'Fundamentals of Programming and Computer Science', 12, [
      planRow('F26', 'Pittsburgh', 'Lec 1', 'TR 09:30AM-10:50AM'),
      planRow('F26', 'Pittsburgh', 'A', 'W 09:00AM-09:50AM'),
      planRow('F26', 'Pittsburgh', 'B', 'W 10:00AM-10:50AM'),
      planRow('F26', 'Pittsburgh', 'C', 'W 11:00AM-11:50AM'),
      planRow('F26', 'Pittsburgh', 'Lec 2', 'TR 02:00PM-03:20PM'),
      planRow('F26', 'Pittsburgh', 'M', 'W 09:00AM-09:50AM'),
      planRow('F26', 'Qatar', 'Lec 3', 'UTR 11:30AM-12:45PM'),
      planRow('F26', 'Qatar', 'W', 'W 11:30AM-12:45PM'),
    ]),
    course('03-151', 'Honors Modern Biology', 10, [
      planRow('F26', 'Qatar', 'Lec 2', 'UTR 11:30AM-12:20PM'),
      planRow('F26', 'Qatar', 'W', 'M 02:30PM-04:20PM'),
    ]),
    course('21-120', 'Differential and Integral Calculus', 10, [
      planRow('F26', 'Pittsburgh', 'Lec 1', 'MWF 10:00AM-10:50AM'),
    ]),
  ];
}

function loadPlanApp() {
  const env = loadApp({ realCard: true });
  const { App, ctx } = env;
  App.courses = planCatalog();
  App.courseIndex = vm.runInContext('buildCourseIndex', ctx)(App.courses);
  App.activeSemester = 'F26';
  App.locationFilter = 'all';
  App.modalityFilter = 'all';
  const toasts = [];
  ctx.showToast = msg => toasts.push(msg);
  const course = code => App.courses.find(c => c.course_code === code);
  return { ...env, toasts, course };
}

// [course, section, days_times] of every planned meeting, in plan order.
const plannedRows = App => App._getPlanItems().map(i => [i.course_code, i.section, i.days_times]);
const entryParts = (App, items) => App._groupPlanItems(items || App._getPlanItems()).map(e => e.parts.map(p => p.section));
const blocksOf = html => html.split('class="cc-sched-block"').slice(1);
const planBtnCount = html => (html.match(/class="cc-plan-btn/g) || []).length;

test('planner: + Plan on Sec W plans Lec 2 and W at their own times; a second click removes both', () => {
  const { App, toasts } = loadPlanApp();
  App.togglePlanSection('09-207', 'F26', 'W', 'Qatar');
  assertEqual(plannedRows(App), [
    ['09-207', 'Lec 2', 'U 04:00PM-04:50PM'],
    ['09-207', 'W', 'MW 02:30PM-05:30PM'],
  ]);
  assertEqual(toasts.pop(), 'Added to your schedule plan');
  App.togglePlanSection('09-207', 'F26', 'W', 'Qatar');
  assertEqual(plannedRows(App), []);
  assertEqual(toasts.pop(), 'Removed from schedule plan');
});

test('planner: another section of the same lecture replaces the planned one; other lectures stay', () => {
  const { App, toasts } = loadPlanApp();
  App.togglePlanSection('15-112', 'F26', 'W', 'Qatar');
  App.togglePlanSection('15-112', 'F26', 'A', 'Pittsburgh');
  App.togglePlanSection('15-112', 'F26', 'B', 'Pittsburgh');
  assertEqual(toasts.pop(), 'Switched to Sec B in your schedule plan');
  assertEqual(plannedRows(App), [
    ['15-112', 'Lec 3', 'UTR 11:30AM-12:45PM'],
    ['15-112', 'W', 'W 11:30AM-12:45PM'],
    ['15-112', 'Lec 1', 'TR 09:30AM-10:50AM'],
    ['15-112', 'B', 'W 10:00AM-10:50AM'],
  ]);
  App.removePlanSection('15-112', 'F26', 'Lec 1', 'Pittsburgh');
  assertEqual(plannedRows(App), [['15-112', 'Lec 3', 'UTR 11:30AM-12:45PM'], ['15-112', 'W', 'W 11:30AM-12:45PM']],
    'Remove in the plan list takes the lecture and its section');
});

test('planner: a plan saved with only part of a group loads, and + Plan adds the missing part', () => {
  const { App, ctx, document, course } = loadPlanApp();
  ctx.localStorage.setItem('cf_plans_v2', JSON.stringify({ activePlanId: 'old', plans: [{ id: 'old', name: 'Old plan', items: [
    { course_code: '09-207', semester_code: 'F26', section: 'W', campus: 'Qatar', days_times: 'MW 02:30PM-05:30PM', modality: 'In Person' },
  ] }] }));
  assertEqual(entryParts(App), [['W']]);
  App._selectCourse(course('09-207'));
  assertTrue(leftBodyHtml(document).includes('title="Add the missing meeting times of Lec 2 and Sec W to your schedule plan"'));
  App.togglePlanSection('09-207', 'F26', 'W', 'Qatar');
  assertEqual(plannedRows(App), [
    ['09-207', 'W', 'MW 02:30PM-05:30PM'],
    ['09-207', 'Lec 2', 'U 04:00PM-04:50PM'],
  ]);
  assertEqual(entryParts(App), [['Lec 2', 'W']]);
  assertTrue(/data-section="W"[^>]*>✓ Planned</.test(leftBodyHtml(document)));
});

test('course card: a lecture and its section are one block with one + Plan; All semesters names each block', () => {
  const { App, document, course } = loadPlanApp();
  App.activeSemester = 'all';
  App.locationFilter = 'qatar';
  App._selectCourse(course('09-207'));
  const blocks = blocksOf(leftBodyHtml(document));
  assertEqual(blocks.length, 2);
  assertTrue(blocks[0].startsWith('><div class="cc-sched-term">Fall 2026</div>'), blocks[0].slice(0, 80));
  assertTrue(blocks[1].startsWith('><div class="cc-sched-term">Fall 2025</div>'));
  const b = blocks[0];
  assertTrue(b.indexOf('>Lec 2<') >= 0 && b.indexOf('>Lec 2<') < b.indexOf('>Sec W<'), 'lecture line, then section line');
  assertTrue(b.includes('U 4:00 PM to 4:50 PM') && b.includes('MW 2:30 PM to 5:30 PM'));
  assertEqual(planBtnCount(b), 1);
  assertTrue(b.includes('data-section="W"') && b.includes('title="Add Lec 2 and Sec W (all meeting times) to your schedule plan"'));
  App.activeSemester = 'F26';
  App.renderCourseCard(course('09-207'));
  assertFalse(leftBodyHtml(document).includes('cc-sched-term'), 'one semester: no semester labels');
});

test('course card: each section of a lecture has its own + Plan, and planning B replaces A', () => {
  const { App, document, course } = loadPlanApp();
  App.locationFilter = 'pittsburgh';
  App._selectCourse(course('15-112'));
  let html = leftBodyHtml(document);
  const lec1 = blocksOf(html)[0];
  assertEqual(planBtnCount(lec1), 3, 'on A, B and C, none on the lecture line');
  assertTrue(lec1.includes('cc-sched-sub'));
  assertTrue(html.includes('+2 more sections'), 'Lec 2 and its section M wait behind more');
  App.togglePlanSection('15-112', 'F26', 'A', 'Pittsburgh');
  html = leftBodyHtml(document);
  assertTrue(/data-section="A"[^>]*>✓ Planned</.test(html));
  assertTrue(html.includes('title="Plan Lec 1 and Sec B instead of Sec A"'));
  App.togglePlanSection('15-112', 'F26', 'B', 'Pittsburgh');
  html = leftBodyHtml(document);
  assertTrue(/data-section="B"[^>]*>✓ Planned</.test(html));
  assertFalse(/data-section="A"[^>]*>✓ Planned</.test(html));
  assertEqual(plannedRows(App), [['15-112', 'Lec 1', 'TR 09:30AM-10:50AM'], ['15-112', 'B', 'W 10:00AM-10:50AM']]);
});

test('course card: the forecast pill is only for a semester with no sections of the course', () => {
  const { App } = loadApp();
  const c = { course_code: '85-370', offered: ['F20', 'F21', 'F22', 'F23', 'F24'],
    offerings: [{ semester_code: 'S27', section: 'A', campus: 'Pittsburgh' }] };
  assertEqual(App._renderOfferingPredictionHtml(c, 'S27'), '', 'the card lists the Spring 2027 sections: no forecast');
  // Spring 2026 lists none: the forecast reads the history, the S27 sections included (1 spring of 6).
  const pill = App._renderOfferingPredictionHtml(c, 'S26');
  assertTrue(pill.includes('Rarely offered in Spring.'), pill);
  assertFalse(pill.includes('Not offered in Spring'));
  assertEqual(App._renderOfferingPredictionHtml(c, 'all'), '');
});

test('course card: a lecture with no sections keeps its own + Plan', () => {
  const { App, document, course } = loadPlanApp();
  App._selectCourse(course('21-120'));
  const block = blocksOf(leftBodyHtml(document))[0];
  assertEqual(planBtnCount(block), 1);
  assertTrue(block.includes('data-section="Lec 1"'));
  App.togglePlanSection('21-120', 'F26', 'Lec 1', 'Pittsburgh');
  assertEqual(plannedRows(App), [['21-120', 'Lec 1', 'MWF 10:00AM-10:50AM']]);
});

test('typeahead + Plan with both campuses shown adds the Qatar offering, though the SOC lists Pittsburgh first', () => {
  const { App } = loadPlanApp();
  App.addFirstSectionToPlan('15-112');
  assertEqual(plannedRows(App), [
    ['15-112', 'Lec 3', 'UTR 11:30AM-12:45PM'],
    ['15-112', 'W', 'W 11:30AM-12:45PM'],
  ]);
  App.addFirstSectionToPlan('21-120');  // Pittsburgh only
  assertEqual(plannedRows(App)[2], ['21-120', 'Lec 1', 'MWF 10:00AM-10:50AM']);
});

test('plan view: meetings on different campuses are no time conflict (local times)', () => {
  const { App, document } = loadPlanApp();
  App.togglePlanSection('09-207', 'F26', 'A', 'Pittsburgh');  // MW 2:00 PM to 4:20 PM in Pittsburgh
  App.togglePlanSection('03-151', 'F26', 'W', 'Qatar');       // M 2:30 PM to 4:20 PM in Doha
  const plan = App._ensureActivePlan(false);
  App.openPlanDetail(plan.id);
  const html = leftBodyHtml(document);
  assertFalse(html.includes('time conflict'), 'no conflict across campuses');
  assertFalse(html.includes('is-conflict'));
  assertEqual(App._planSummary(App._getPlanRecord(plan.id), 'F26').conflicts, 0);
});

test('typeahead + Plan adds the first matching lecture with its first section', () => {
  const { App, toasts } = loadPlanApp();
  App.locationFilter = 'qatar';
  App.addFirstSectionToPlan('09-207');
  App.locationFilter = 'pittsburgh';
  App.addFirstSectionToPlan('15-112');
  assertEqual(plannedRows(App), [
    ['09-207', 'Lec 2', 'U 04:00PM-04:50PM'],
    ['09-207', 'W', 'MW 02:30PM-05:30PM'],
    ['15-112', 'Lec 1', 'TR 09:30AM-10:50AM'],
    ['15-112', 'A', 'W 09:00AM-09:50AM'],
  ]);
  App.addFirstSectionToPlan('15-112');
  assertEqual(toasts.pop(), 'Already in your schedule plan');
  assertEqual(plannedRows(App).length, 4);
});

test('plan view: one entry per course with its lecture and section, courses counted, units once', async () => {
  const { App, document } = loadPlanApp();
  App.togglePlanSection('09-207', 'F26', 'W', 'Qatar');
  App.togglePlanSection('15-112', 'F26', 'A', 'Pittsburgh');
  assertEqual(App._planUnitsTotal(App._getPlanItems()), 21, '9 + 12: a lecture and its section count once');
  assertEqual(App._countPlannedCourses('F26'), 2);
  const plan = App._ensureActivePlan(false);
  App.openPlanDetail(plan.id);
  const html = leftBodyHtml(document);
  assertTrue(html.includes('<span class="plan-stat">2 courses</span>') && html.includes('<span class="plan-stat">21 units</span>'));
  assertFalse(html.includes('time conflict'));
  assertEqual((html.match(/class="plan-list-row /g) || []).length, 2);
  assertTrue(html.includes('Lec 2 + Sec W · Qatar · 9u'));
  assertTrue(html.includes('Lec 2: U 4:00 PM to 4:50 PM') && html.includes('Sec W: MW 2:30 PM to 5:30 PM'));
  assertTrue(html.includes('Lec 1 + Sec A · Pittsburgh · 12u'));
  assertEqual((html.match(/class="plan-block"/g) || []).length, 6, 'every meeting on each of its days: U, M, W, T, R, W');
  assertTrue(html.includes('<span class="plan-block-sec">Lec 2</span>') && html.includes('<span class="plan-block-sec">Sec W</span>'));
  await App.showPlanView();
  assertTrue(leftBodyHtml(document).includes('2 courses · 21 units'));
});

test('plan view: a lecture is not in conflict with its own section; a real overlap with another course is', () => {
  const { App, document } = loadPlanApp();
  App.togglePlanSection('09-207', 'F26', 'W', 'Qatar');
  const plan = App._ensureActivePlan(false);
  App.openPlanDetail(plan.id);
  assertFalse(leftBodyHtml(document).includes('time conflict'));
  App.togglePlanSection('03-151', 'F26', 'W', 'Qatar');  // M 2:30 PM to 4:20 PM, inside 09-207 Sec W
  App.openPlanDetail(plan.id);
  const html = leftBodyHtml(document);
  assertTrue(html.includes('1 time conflict'));
  assertEqual((html.match(/class="plan-list-row is-conflict"/g) || []).length, 2);
});

test('plan view: an offering whose own times overlap in the SOC is no conflict; another course at that time is', async () => {
  const { App, ctx, document } = loadPlanApp();
  // 03-117 as the Schedule of Classes lists it: Lec 1 meets inside the time of its lab A.
  App.courses.push({ course_code: '03-117', course_name: 'Frontiers, Analysis, and Discovery in Biological Sciences', units: 6,
    requirements: { CS: [], IS: [], BA: [], BS: [] }, offered: ['F26'], offerings: [
      planRow('F26', 'Pittsburgh', 'Lec 1', 'TR 01:00PM-01:50PM'),
      planRow('F26', 'Pittsburgh', 'A', 'TR 01:00PM-04:00PM'),
    ] });
  App.courseIndex = vm.runInContext('buildCourseIndex', ctx)(App.courses);
  const plan = App._ensureActivePlan(true);
  const view = () => {
    App.openPlanDetail(plan.id);
    const html = leftBodyHtml(document);
    return { html, warn: (html.match(/<span class="plan-stat plan-stat-warn">([^<]*)</) || [])[1] || '',
      rows: (html.match(/class="plan-list-row is-conflict"/g) || []).length };
  };
  App.togglePlanSection('03-117', 'F26', 'A', 'Pittsburgh');
  let v = view();
  assertEqual([v.warn, v.rows], ['', 0], 'Lec 1 inside lab A is one offering');
  assertFalse(v.html.includes('Time conflict'));
  assertEqual(App._planSummary(App._getPlanRecord(plan.id), 'F26').conflicts, 0);
  await App.showPlanView();
  assertTrue(leftBodyHtml(document).includes('<span class="plan-card-meta">1 course · 6 units</span>'), 'no conflict on the library card');

  // 09-207 Pittsburgh A meets MW 2:00 PM to 4:20 PM and MW 2:00 PM to 2:50 PM, and its Lec 1 meets
  // T 3:30 PM to 4:50 PM, inside the time of 03-117 lab A: one real conflict, between the two courses.
  App.togglePlanSection('09-207', 'F26', 'A', 'Pittsburgh');
  v = view();
  assertEqual([v.warn, v.rows], ['1 time conflict', 2]);
  await App.showPlanView();
  assertTrue(leftBodyHtml(document).includes('2 courses · 15 units · 1 conflict'));
  App.togglePlanSection('03-117', 'F26', 'A', 'Pittsburgh');
  v = view();
  assertEqual([v.warn, v.rows], ['', 0], 'the overlapping rows of 09-207 A are not a conflict');
});

test('planner: a shared snapshot and the imported plan keep the lecture and section together', () => {
  const { App } = loadPlanApp();
  App.togglePlanSection('09-207', 'F26', 'W', 'Qatar');
  const snapshot = App._planSnapshot(App._ensureActivePlan(false).id);
  assertEqual(snapshot.items.map(i => i.id), [
    '09-207::F26::Lec 2::Qatar::U 04:00PM-04:50PM',
    '09-207::F26::W::Qatar::MW 02:30PM-05:30PM',
  ]);
  // What /api/plans/accept-share returns for that snapshot (SchedulePlanItem.to_dict).
  const imported = App._mergeServerPlan({ id: 'srv-1', name: 'From Hind: Fall', items: snapshot.items.map(i => ({ ...i })) });
  const items = App._getPlanItems(imported.id);
  assertEqual(entryParts(App, items), [['Lec 2', 'W']]);
  assertEqual(App._planUnitsTotal(items), 9);
});

// "No time listed": Remove takes the whole offering out, as Remove in the course list does,
// and its label names the whole offering.
test('plan view: Remove under "No time listed" removes the lecture and the section planned with it', () => {
  const { App, ctx, document } = loadPlanApp();
  // 15-210 as the SOC lists it in Pittsburgh: Lec 2 has no time, its section M has one.
  App.courses.push({ course_code: '15-210', course_name: 'Parallel and Sequential Data Structures and Algorithms', units: 12,
    requirements: { CS: [], IS: [], BA: [], BS: [] }, offered: ['F26'], offerings: [
      planRow('F26', 'Pittsburgh', 'Lec 2', 'TBA'),
      planRow('F26', 'Pittsburgh', 'M', 'T 04:00PM-04:50PM'),
    ] });
  App.courseIndex = vm.runInContext('buildCourseIndex', ctx)(App.courses);
  App.togglePlanSection('15-210', 'F26', 'M', 'Pittsburgh');
  App.togglePlanSection('21-120', 'F26', 'Lec 1', 'Pittsburgh');
  assertEqual(plannedRows(App).filter(r => r[0] === '15-210'), [['15-210', 'Lec 2', 'TBA'], ['15-210', 'M', 'T 04:00PM-04:50PM']]);
  App.openPlanDetail(App._ensureActivePlan(false).id);
  const html = leftBodyHtml(document);
  const tba = html.slice(html.indexOf('class="plan-tba"'));
  const btn = tba.match(/<button type="button" class="plan-tba-remove"([^>]*)>/);
  assertTrue(!!btn, 'a Remove under No time listed');
  const attr = name => (btn[1].match(new RegExp(`data-${name}="([^"]*)"`)) || [])[1];
  assertEqual([attr('action'), attr('course-code'), attr('semester-code'), attr('section'), attr('campus')],
    ['plan-remove-section', '15-210', 'F26', 'Lec 2', 'Pittsburgh']);
  assertFalse(html.includes('data-action="plan-remove"'), 'no Remove of a single meeting');
  // Its label names everything it removes, as the course list's Remove does, so a screen
  // reader does not announce one meeting when two sections go.
  const ariaLabel = tag => (tag.match(/aria-label="([^"]*)"/) || [])[1];
  assertEqual(ariaLabel(btn[1]), 'Remove 15-210 Lec 2 + Sec M from plan');
  const listLabels = (html.match(/<button type="button" class="plan-list-remove"[^>]*>/g) || []).map(ariaLabel);
  assertEqual(listLabels, ['Remove 15-210 Lec 2 + Sec M from plan', 'Remove 21-120 Lec 1 from plan']);
  // What the click does (the delegated handler calls removePlanSection with these attributes).
  App.removePlanSection(attr('course-code'), attr('semester-code'), attr('section'), attr('campus'));
  assertEqual(plannedRows(App), [['21-120', 'Lec 1', 'MWF 10:00AM-10:50AM']], 'Lec 2 and Sec M both gone, 21-120 stays');
});

// A schedule saved for another semester (Fall 2026) opened on the Spring 2027 default.
test('plan view: a schedule with no courses in the semester on screen names the semesters that have them', () => {
  const { App, ctx, document } = loadPlanApp();
  App._semesters = { codes: ['S27', 'F26', 'M26', 'S26', 'F25'], defaultCode: 'S27' };
  App.togglePlanSection('09-207', 'F26', 'W', 'Qatar');
  App.togglePlanSection('15-112', 'F26', 'W', 'Qatar');
  const plan = App._ensureActivePlan(false);
  App.activeSemester = 'S27';
  App.openPlanDetail(plan.id);
  let html = leftBodyHtml(document);
  assertTrue(html.includes('No courses in Spring 2027'), html.slice(0, 200));
  assertTrue(html.includes('This schedule has 2 courses in Fall 2026.'));
  assertTrue(html.includes('data-action="plan-show-semester" data-semester-code="F26">Show Fall 2026</button>'));
  assertFalse(html.includes('Your schedule is empty'));
  assertFalse(html.includes('Show all semesters'), 'Fall 2026 is in the picker');

  // An item of a semester the SOC no longer lists: named, and reachable under All semesters.
  const items = App._getPlanItems(plan.id).concat([{ course_code: '21-120', semester_code: 'F24', section: 'Lec 1', campus: 'Pittsburgh', days_times: 'MWF 10:00AM-10:50AM' }]);
  App._savePlanItems(items, plan.id);
  App.openPlanDetail(plan.id);
  html = leftBodyHtml(document);
  assertTrue(html.includes('This schedule has 2 courses in Fall 2026 and 1 course in Fall 2024.'));
  assertTrue(html.includes('data-semester-code="all">Show all semesters</button>'));

  // The button switches the semester (setSemester), and the schedule shows its Fall 2026 courses.
  App.setSemester('F26');
  html = leftBodyHtml(document);
  assertEqual(App.activeSemester, 'F26');
  assertFalse(html.includes('No courses in'));
  assertTrue(html.includes('<span class="plan-stat">2 courses</span>'));

  // A schedule with no courses at all keeps the plain empty state.
  const store = JSON.parse(ctx.localStorage.getItem('cf_plans_v2'));
  store.plans.push({ id: 'empty', name: 'Empty', items: [] });
  ctx.localStorage.setItem('cf_plans_v2', JSON.stringify(store));
  App.openPlanDetail('empty');
  html = leftBodyHtml(document);
  assertTrue(html.includes('Your schedule is empty'));
  assertFalse(html.includes('No courses in'));
});

// The Filters popover on the fake DOM: whatever renderShell() drew last gets a
// working classList, attributes, focus() and contains() when the app looks it
// up, and the semester select is inside the popover.
function filtersPopoverDom(document) {
  const getById = document.getElementById.bind(document);
  const done = new WeakSet();
  document.activeElement = document.body;
  document.getElementById = id => {
    const el = getById(id);
    if (!el || done.has(el)) return el;
    done.add(el);
    const classes = new Set();
    const attrs = new Map();
    el.classList = {
      add: c => { classes.add(c); },
      remove: c => { classes.delete(c); },
      contains: c => classes.has(c),
      toggle: (c, force) => {
        const on = force === undefined ? !classes.has(c) : !!force;
        if (on) classes.add(c); else classes.delete(c);
        return on;
      },
    };
    el.setAttribute = (k, v) => { attrs.set(k, String(v)); };
    el.getAttribute = k => (attrs.has(k) ? attrs.get(k) : null);
    el.focus = () => { document.activeElement = el; };
    el.contains = other => other === el
      || (id === 'navbarFiltersPanel' && !!other && other.id === 'semesterSelect' && other === getById('semesterSelect'));
    return el;
  };
}

test('navbar: Escape closes the Filters popover and gives the focus back to the Filters button', () => {
  const { App, document } = loadApp({ realEvents: true });
  filtersPopoverDom(document);
  const keydown = [];
  document.addEventListener = (type, fn) => { if (type === 'keydown') keydown.push(fn); };
  App.bindGlobalEvents();
  const escape = () => keydown.forEach(fn => fn({ key: 'Escape', target: document.activeElement }));
  const panel = () => document.getElementById('navbarFiltersPanel');
  const toggle = () => document.getElementById('filtersToggle');

  App.toggleFiltersPopover();
  assertTrue(panel().classList.contains('open'), 'the Filters button opens it');
  assertEqual(toggle().getAttribute('aria-expanded'), 'true');
  document.getElementById('semesterSelect').focus();
  escape();
  assertFalse(panel().classList.contains('open'), 'Escape closes it');
  assertEqual(toggle().getAttribute('aria-expanded'), 'false');
  assertTrue(document.activeElement === toggle(), 'the focus was in the popover: back to the Filters button');

  // Opened with the mouse, the focus elsewhere: Escape closes it and leaves the focus alone.
  App.toggleFiltersPopover();
  document.activeElement = document.body;
  escape();
  assertFalse(panel().classList.contains('open'));
  assertEqual(toggle().getAttribute('aria-expanded'), 'false');
  assertTrue(document.activeElement === document.body);
});

// The plan views draw the whole shell again on a semester change.
test('plan view: a semester change from the Filters popover keeps it open and the focus on the semester select', () => {
  const { App, document } = loadPlanApp();
  filtersPopoverDom(document);
  App._semesters = { codes: ['F26', 'F25'], defaultCode: 'F26' };
  App.togglePlanSection('15-112', 'F26', 'W', 'Qatar');
  const views = { 'the schedules list': () => App.showPlanView(), 'a schedule': () => App.openPlanDetail(App._ensureActivePlan(false).id) };
  for (const [view, open] of Object.entries(views)) {
    open();
    App.toggleFiltersPopover();
    const before = document.getElementById('semesterSelect');
    before.focus();
    const next = App.activeSemester === 'F26' ? 'F25' : 'F26';
    App.setSemester(next);
    assertEqual(App.activeSemester, next, view);
    const select = document.getElementById('semesterSelect');
    assertTrue(select !== before, view + ': the shell was drawn again');
    assertTrue(document.getElementById('navbarFiltersPanel').classList.contains('open'), view + ': the popover stays open');
    assertEqual(document.getElementById('filtersToggle').getAttribute('aria-expanded'), 'true', view);
    assertTrue(document.activeElement === select, view + ': the focus is on the semester select');
  }

  // A change from elsewhere (the Show Fall 2026 button) leaves the popover closed and the focus alone.
  App.toggleFiltersPopover(false);
  document.activeElement = document.body;
  App.setSemester('F25');
  assertFalse(document.getElementById('navbarFiltersPanel').classList.contains('open'));
  assertTrue(document.activeElement === document.body);
});

// The navbar plan label is drawn before the catalog loads; it must follow the catalog and the semester.
test('navbar: the plan label shows the units once the catalog loads and follows a semester switch on home', async () => {
  const env = loadApp();
  const { App, ctx, document } = env;
  ctx.localStorage.setItem('cf_plans_v2', JSON.stringify({ activePlanId: 'p1', plans: [{ id: 'p1', name: 'My plan', items: [
    { course_code: '15-112', semester_code: 'S27', section: 'A', campus: 'Qatar', days_times: 'MW 10:00AM-11:20AM', modality: 'In Person' },
  ] }] }));
  const label = { textContent: '' };
  const button = { querySelector: sel => (sel === '.nav-plan-label' ? label : sel === '.nav-plan-count' ? { textContent: '1' } : null), insertAdjacentHTML() {} };
  document.querySelector = sel => (sel === '.nav-plan' ? button : null);
  App.renderShell();
  const shell = document.getElementById('app').innerHTML;
  assertTrue(shell.includes('<span class="nav-plan-label">Plan schedule</span>'), 'no "?u" before the catalog has loaded');
  ctx.fetchCatalog = async () => ({ courses: semesterCatalog(), socSemesters: SOC_SEMESTERS });
  ctx.fetchMinors = async () => MINORS_JSON;
  ctx.apiGetCourseOverrides = async () => ({ ok: true, data: { items: [] } });
  await App.loadData();
  assertEqual(App.activeSemester, 'S27');
  assertEqual(label.textContent, 'Plan · 12u', 'drawn again once the catalog has loaded');
  App._homeView = 'home';
  App.setSemester('F26');
  assertEqual(label.textContent, 'Plan schedule', 'nothing planned for Fall 2026');
  App.setSemester('S27');
  assertEqual(label.textContent, 'Plan · 12u');
});

// ── Tour of the home page (js/tour.js) ───────────────────────
function tourApp() {
  const { App, ctx, document } = loadApp();
  stubCatalogRequests(ctx);
  ctx.setTimeout = fn => { fn(); return 0; };
  let onHome = true;
  document.querySelector = sel => (sel === '.home-foot' && onHome ? {} : null);
  let tours = 0;
  App.startTour = () => { tours++; };
  const realLoad = App.loadData;
  let loading = null;
  App.loadData = function () { loading = realLoad.call(this); return loading; };
  return { App, tours: () => tours, loaded: () => loading, leaveHome() { onHome = false; } };
}

const FIRST_RUN = { isEdit: false, role: 'student', roleGroup: 'student', primary: 'CS', secondaries: [], scope: null };

test('tour: it starts once a new student finishes the profile step and the home page is drawn, and only that once', async () => {
  const t = tourApp();
  t.App._onboardingState = Object.assign({}, FIRST_RUN);
  await t.App._finishOnboarding();
  await t.loaded();
  assertEqual(t.tours(), 1, 'the tour after the first profile step');
  await t.App.loadData();
  assertEqual(t.tours(), 1, 'not again when the catalog loads again');
});

test('tour: editing the profile later does not start it', async () => {
  const t = tourApp();
  await t.App.loadData();
  t.App._onboardingState = Object.assign({}, FIRST_RUN, { isEdit: true });
  await t.App._finishOnboarding();
  assertEqual(t.tours(), 0);
});

test('tour: a new account opened on a shared schedule link does not get it over the schedule', async () => {
  const t = tourApp();
  t.leaveHome();
  t.App._onboardingState = Object.assign({}, FIRST_RUN);
  await t.App._finishOnboarding();
  await t.loaded();
  assertEqual(t.tours(), 0);
  assertFalse(t.App._tourAfterLoad, 'and it does not wait for a later page');
});

test('tour: js/tour.js is loaded when first needed, with the build tag, once', () => {
  const { App, ctx, document } = loadApp();
  const added = [];
  document.head = { appendChild(el) { added.push(el); } };
  document.querySelector = sel => (sel === 'meta[name="cf-build"]' ? { getAttribute: () => 'release-x' } : null);
  App.startTour();
  App.startTour();
  assertEqual(added.length, 1, 'one script while it loads');
  assertEqual(added[0].src, 'js/tour.js?v=release-x');
  let started = 0;
  ctx.window.CFTour = { start() { started++; } };
  added[0].onload();
  App.startTour();
  assertEqual(started, 2, 'started when it arrives, then at once');
  assertEqual(added.length, 1);
  const app = fs.readFileSync(path.join(ROOT, 'app.html'), 'utf8');
  assertFalse(app.includes('js/tour.js'), 'not on the app page: most visits never need it');
});

test('tour: the home page offers it again, and every control it points at is still in the app', () => {
  const src = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  assertTrue(src.includes('<button type="button" class="home-foot-tour" onclick="App.startTour()">Take the tour</button>'));
  const tour = fs.readFileSync(path.join(ROOT, 'js/tour.js'), 'utf8');
  const sels = new Set();
  for (const m of tour.matchAll(/(?:find|point): (\[[^\]]*\]|'[^']*')/g)) {
    for (const q of m[1].matchAll(/'([^']+)'/g)) sels.add(q[1]);
  }
  assertTrue(sels.size >= 8, 'read the steps: ' + [...sels].join(' '));
  for (const sel of sels) {
    const found = sel.startsWith('#') ? src.includes(`id="${sel.slice(1)}"`)
      : new RegExp('class="[^"]*\\b' + sel.slice(1) + '\\b').test(src);
    assertTrue(found, sel + ' is in js/app.js');
  }
});

// ── Course search: the filters play no part ──────────────────
const TEAM_COURSE = { course_code: '70-341', course_name: 'Team Dynamics and Leadership', units: 9,
  requirements: { CS: [], IS: [], BA: [], BS: [] }, offered: ['F26', 'F25'],
  offerings: [{ semester_code: 'F26', campus: 'Qatar', modality: 'In Person', section: 'A', days_times: 'TR 10:00AM-11:20AM' }] };

test('search: a course is found by number or by the words of its title, whatever the semester, campus and format', async () => {
  const { App } = await loadSemesterApp(semesterCatalog(TEAM_COURSE));
  assertEqual(App.activeSemester, 'S27', 'Spring 2027 shown; 70-341 is taught in Fall 2026');
  const codes = q => App._findCourses(q).map(c => c.course_code);
  for (const q of ['Team Dynamics and Leadership', 'team dynamics', 'team leadership', 'leadership team', '70-341', '70341', '70-3']) {
    assertEqual(codes(q), ['70-341'], q);
  }
  assertEqual(codes('Imperative'), ['15-122'], 'only in Fall 2026, found under Spring 2027');
  const before = ['Programming', 'Computation', '15-1', 'team leadership'].map(codes);
  for (const [semester, campus, format] of [['F25', 'pittsburgh', 'remote'], ['all', 'qatar', 'hybrid'], ['M26', 'all', 'all']]) {
    App.activeSemester = semester; App.locationFilter = campus; App.modalityFilter = format;
    assertEqual(['Programming', 'Computation', '15-1', 'team leadership'].map(codes), before, `the same under ${semester}, ${campus}, ${format}`);
  }
  assertEqual(codes('15-1'), ['15-112', '15-122'], 'every course of the number, not just those taught then');
});

test('search: Find a course lists it under any semester; the navbar search keeps the filters; the card shows the sections of the semester shown', async () => {
  const { App, ctx, document } = await loadSemesterApp(semesterCatalog(TEAM_COURSE));
  ctx.setTimeout = fn => { fn(); return 0; };
  document.live.set('homeTypeahead', fakeElement('homeTypeahead'));
  App.handleUnifiedSearch('team leadership');
  assertTrue(document.getElementById('homeTypeahead').innerHTML.includes('70-341'), 'Find a course, under Spring 2027');
  if (!document.getElementById('typeahead')) document.live.set('typeahead', fakeElement('typeahead'));
  const navbar = q => { App.handleSearch(q); return document.getElementById('typeahead').innerHTML; };
  assertFalse(navbar('team leadership').includes('70-341'), 'the navbar search, under Spring 2027: taught in Fall 2026');
  assertTrue(navbar('70-341').includes('70-341'), 'its exact number shows anyway');
  App.activeSemester = 'F26';
  assertTrue(navbar('leadership team').includes('70-341'), 'the navbar search under Fall 2026, by the words of the title');
  App.activeSemester = 'S27';
  const course = lookupCourseIn(App, '70-341');
  assertEqual(App._visibleOfferingGroups(course).length, 0, 'no section in Spring 2027: the filters still decide the sections');
  App.activeSemester = 'F26';
  assertEqual(App._visibleOfferingGroups(course).length, 1, 'its Fall 2026 section');
});

test('course card: "Offered" has a line for Qatar, Pittsburgh and Remote, nothing else', async () => {
  const team = Object.assign({}, TEAM_COURSE, { offered: ['S25', 'F25', 'F26'], offerings: [
    { semester_code: 'F26', campus: 'Qatar', modality: 'In Person', section: 'W' },
    { semester_code: 'F26', campus: 'Pittsburgh', modality: 'In Person', section: 'A' },
    { semester_code: 'F25', campus: 'Pittsburgh', modality: 'In Person', section: 'A' },
    { semester_code: 'M26', campus: 'Pittsburgh', modality: 'Remote', section: 'R' }] });
  const { App } = await loadSemesterApp(semesterCatalog(team));
  const html = App._offeredByCampusHtml(lookupCourseIn(App, '70-341'));
  const rowsOf = h => [...h.matchAll(/<span class="cc-offered-campus">([^<]+)<\/span><span>(.*?)<\/span><\/span>/g)].map(m => m[1] + ': ' + m[2].replace(/<[^>]+>/g, ''));
  assertEqual(rowsOf(html), ['Qatar: Fall 2026', 'Pittsburgh: Fall 2026 · Fall 2025', 'Remote: Summer 2026']);
  assertFalse(/Spring 2025|Earlier|not recorded/.test(html), 'the older catalog semester, with no campus, is not shown');
  const pittsOnly = { course_code: '15-122', offerings: [{ semester_code: 'F26', campus: 'Pittsburgh', modality: 'In Person', section: 'A' }] };
  assertEqual(rowsOf(App._offeredByCampusHtml(pittsOnly)), ['Qatar: Not offered', 'Pittsburgh: Fall 2026', 'Remote: Not offered'],
    'all three rows always, so a student also sees where it is not taught');
  assertEqual(App._offeredByCampusHtml({ course_code: '15-100', offered: ['S19'], offerings: [] }), 'Not on the current schedule');
});

test('the VPN line: in the footer of the home page and under the CMU sign-in button', () => {
  const app = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const landing = fs.readFileSync(path.join(ROOT, 'js/landing.js'), 'utf8');
  assertTrue(/<p class="home-foot-vpn">[\s\S]*?Off campus\? Connect to the <strong>CMU-Q VPN<\/strong> to use CountsFor\.<\/span><\/p>\s*<button type="button" class="home-foot-tour"/.test(app), 'home page footer');
  assertTrue(/id="cfSsoBtn"[\s\S]{0,400}<p class="landing-vpn-note">[\s\S]*?Off campus\? Connect to the <strong>CMU-Q VPN<\/strong> first\./.test(landing), 'sign-in page, under the button');
});
