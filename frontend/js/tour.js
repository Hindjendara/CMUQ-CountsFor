// CountsFor — the tour of the home page.
//
// A pointer moves to each main control and a short card says what it is for.
// js/app.js loads this file when it is first needed (App.startTour): once,
// right after a new student's profile step, and from "Take the tour" at the
// foot of the home page. A step whose control is not on screen (another role,
// a narrow window) is left out. Nothing is stored.
(function () {
  'use strict';

  // find:  the area to highlight (the first selector with a visible match)
  // tall:  what to highlight instead when the area is too tall for the window
  //        (the category buttons on a phone)
  // point: where the pointer goes inside it (default: the area itself)
  // start: the pointer goes near the left edge instead of the middle
  // type:  an example typed into the pointed input, never searched
  const STEPS = [
    {
      find: ['.home-hero-search'], point: '#homeSearch', start: true, type: '15-122',
      title: 'Search any course',
      text: 'Type a course number, title or requirement, then open the course to see everything it counts for.',
    },
    {
      find: ['.home-primary-btn'],
      title: 'Your requirement tree',
      text: 'Every requirement of your programs, with the courses that count for each one.',
    },
    {
      find: ['.home-gened-band'], tall: '.home-qs-chip', point: '.home-qs-chip',
      title: 'Start from a requirement',
      text: 'Pick a General Education category to list the courses that fill it.',
    },
    {
      find: ['.nav-wish'],
      title: 'Saved courses',
      text: 'Keep a list of the courses you are considering, with private notes.',
    },
    {
      find: ['.nav-plan'],
      title: 'Schedules',
      text: 'Build a weekly schedule from course sections and share it by link.',
    },
    {
      find: ['#semesterSelect', '#filtersToggle'],
      title: 'Filters',
      text: 'Show only the courses offered in a semester, on a campus or in a format.',
    },
    {
      find: ['.role-badge'], students: true,
      title: 'Your programs',
      text: 'Change your major and minors here at any time.',
    },
  ];

  const MOVE_MS = 750;   // the pointer's glide (css: .cf-tour-pointer)
  const FADE_MS = 160;   // the card fading out (css: .cf-tour-card)
  const SCROLL_MS = 450; // a smooth scroll to a control below the fold

  const POINTER_SVG =
    '<svg viewBox="0 0 26 30" width="26" height="30" focusable="false">' +
    '<path d="M2 1 L2 23 L8 17.5 L12.2 27 L16 25.3 L11.9 16 L19.5 16 Z" ' +
    'fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>';

  let ui = null;          // the tour's elements while it runs
  let steps = [];         // the steps whose controls were on screen at the start
  let index = 0;
  let gen = 0;            // bumps on every step change, so older timers stop
  let typed = null;       // { el, value } while an input shows the example
  let returnFocus = null;
  let frame = 0;

  function isStudentProfile() {
    try { return typeof isStudent === 'function' && typeof App !== 'undefined' && isStudent(App.profile); }
    catch (e) { return false; }
  }

  function shown(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  }

  function locate(step) {
    for (const sel of step.find) {
      const el = Array.prototype.find.call(document.querySelectorAll(sel), shown);
      if (!el) continue;
      if (step.tall && el.getBoundingClientRect().height > innerHeight * 0.35) {
        const part = Array.prototype.find.call(el.querySelectorAll(step.tall), shown);
        if (part) return part;
      }
      return el;
    }
    return null;
  }

  function start() {
    if (ui) return;
    steps = STEPS.filter(s => (!s.students || isStudentProfile()) && locate(s));
    if (!steps.length) return;
    returnFocus = document.activeElement;
    build();
    index = 0;
    show();
  }

  function build() {
    const still = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
    const root = document.createElement('div');
    root.className = 'cf-tour' + (still ? ' cf-tour--still' : '');
    root.innerHTML =
      '<div class="cf-tour-shield"></div>' +
      '<div class="cf-tour-spot" aria-hidden="true"></div>' +
      '<div class="cf-tour-pointer" aria-hidden="true">' + POINTER_SVG + '<span class="cf-tour-tap"></span></div>' +
      '<div class="cf-tour-card is-moving" role="dialog" aria-modal="true" aria-labelledby="cfTourTitle" aria-describedby="cfTourText">' +
        '<p class="cf-tour-count"></p>' +
        '<h2 class="cf-tour-title" id="cfTourTitle"></h2>' +
        '<p class="cf-tour-text" id="cfTourText" aria-live="polite"></p>' +
        '<div class="cf-tour-actions">' +
          '<button type="button" class="cf-tour-skip" data-tour="skip">Skip tour</button>' +
          '<span class="cf-tour-nav">' +
            '<button type="button" class="cf-tour-back" data-tour="back">Back</button>' +
            '<button type="button" class="cf-tour-next" data-tour="next">Next</button>' +
          '</span>' +
        '</div>' +
      '</div>';
    document.body.appendChild(root);
    const q = sel => root.querySelector(sel);
    ui = {
      root, still, el: null, scrolling: false,
      spot: q('.cf-tour-spot'), pointer: q('.cf-tour-pointer'), tap: q('.cf-tour-tap'),
      card: q('.cf-tour-card'), count: q('.cf-tour-count'), title: q('.cf-tour-title'),
      text: q('.cf-tour-text'), back: q('.cf-tour-back'), next: q('.cf-tour-next'),
    };
    root.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    // The spotlight opens from the middle and the pointer comes in from below.
    jump(() => {
      Object.assign(ui.spot.style, { left: innerWidth / 2 + 'px', top: innerHeight / 2 + 'px', width: '0px', height: '0px' });
      setPointer(innerWidth / 2, innerHeight + 40);
    });
  }

  // Runs fn with the transitions off, so things move at once.
  function jump(fn) {
    ui.root.classList.add('is-jump');
    fn();
    void ui.root.offsetWidth;
    ui.root.classList.remove('is-jump');
  }

  function later(my, ms, fn) {
    setTimeout(() => { if (ui && my === gen) fn(); }, ms);
  }

  function show() {
    const my = ++gen;
    untype();
    const step = steps[index];
    const el = locate(step);
    if (!el) {
      // Gone since the start (the page changed): leave the step out.
      steps.splice(index, 1);
      if (!steps.length) { end(); return; }
      index = Math.min(index, steps.length - 1);
      show();
      return;
    }
    ui.el = el;
    ui.card.classList.add('is-moving');
    const r = el.getBoundingClientRect();
    const offscreen = r.top < 0 || r.bottom > innerHeight;
    if (offscreen) {
      ui.scrolling = true;
      el.scrollIntoView({ block: 'center', behavior: ui.still ? 'auto' : 'smooth' });
    }
    const wait = ui.still ? 0 : Math.max(FADE_MS, offscreen ? SCROLL_MS : 0);
    later(my, wait, () => {
      ui.scrolling = false;
      ui.count.textContent = (index + 1) + ' of ' + steps.length;
      ui.title.textContent = step.title;
      ui.text.textContent = step.text;
      ui.back.hidden = index === 0;
      ui.next.textContent = index === steps.length - 1 ? 'Done' : 'Next';
      place(false);
      later(my, ui.still ? 0 : Math.round(MOVE_MS * 0.55), () => {
        ui.card.classList.remove('is-moving');
        ui.next.focus({ preventScroll: true });
      });
      later(my, ui.still ? 0 : MOVE_MS, () => {
        tap();
        const target = pointTarget(step);
        if (step.type && target && target.tagName === 'INPUT') typeInto(my, target, step.type);
      });
    });
  }

  function pointTarget(step) {
    if (!ui.el) return null;
    if (!step.point) return ui.el;
    const sub = ui.el.querySelector(step.point);
    return sub && shown(sub) ? sub : ui.el;
  }

  function place(now) {
    if (!ui) return;
    const step = steps[index];
    if (!ui.el || !ui.el.isConnected) ui.el = locate(step);
    if (!ui.el) return;
    const apply = () => {
      const r = ui.el.getBoundingClientRect();
      const pad = 6;
      const radius = Math.min(parseFloat(getComputedStyle(ui.el).borderTopLeftRadius) || 8, r.height / 2) + pad;
      Object.assign(ui.spot.style, {
        left: (r.left - pad) + 'px', top: (r.top - pad) + 'px',
        width: (r.width + 2 * pad) + 'px', height: (r.height + 2 * pad) + 'px',
        borderRadius: radius + 'px',
      });
      const p = pointTarget(step).getBoundingClientRect();
      const tx = step.start ? p.left + Math.min(36, p.width / 2) : p.left + p.width / 2;
      const ty = p.top + p.height / 2;
      setPointer(tx, ty);
      // The card: below the area, or above it when there is no room below.
      const card = ui.card;
      const w = card.offsetWidth, h = card.offsetHeight, gap = 22, edge = 16;
      let top = r.bottom + pad + gap;
      if (top + h > innerHeight - edge) {
        const above = r.top - pad - gap - h;
        top = above >= edge ? above : Math.max(edge, innerHeight - h - edge);
      }
      const left = Math.min(Math.max(tx - w / 2, edge), innerWidth - w - edge);
      card.style.left = Math.round(left) + 'px';
      card.style.top = Math.round(top) + 'px';
    };
    if (now) jump(apply); else apply();
  }

  function setPointer(x, y) {
    ui.pointer.style.transform = 'translate3d(' + Math.round(x) + 'px,' + Math.round(y) + 'px,0)';
  }

  function tap() {
    if (ui.still) return;
    const t = ui.tap, p = ui.pointer;
    t.classList.remove('is-on'); p.classList.remove('is-press');
    void t.offsetWidth;
    t.classList.add('is-on'); p.classList.add('is-press');
  }

  // The example appears in the input one letter at a time. The value is set
  // directly (no input event, so nothing is searched) and put back when the
  // step ends.
  function typeInto(my, el, text) {
    typed = { el, value: el.value };
    if (ui.still) { el.value = text; return; }
    let i = 0;
    const tick = () => {
      if (!ui || my !== gen || !typed) return;
      el.value = text.slice(0, ++i);
      if (i < text.length) setTimeout(tick, 110);
    };
    setTimeout(tick, 120);
  }

  function untype() {
    if (typed) { typed.el.value = typed.value; typed = null; }
  }

  function go(step) {
    const to = index + step;
    if (to < 0) return;
    if (to >= steps.length) { end(); return; }
    index = to;
    show();
  }

  function end() {
    if (!ui) return;
    gen++;
    untype();
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onMove);
    window.removeEventListener('scroll', onMove, true);
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    ui.root.remove();
    ui = null;
    const back = returnFocus;
    returnFocus = null;
    if (back && back.isConnected && typeof back.focus === 'function' && back !== document.body) {
      try { back.focus({ preventScroll: true }); } catch (e) { /* nothing to return to */ }
    }
  }

  function onClick(e) {
    const b = e.target.closest('[data-tour]');
    if (!b) return;
    const what = b.getAttribute('data-tour');
    if (what === 'skip') end();
    else if (what === 'back') go(-1);
    else if (what === 'next') go(1);
  }

  // While the tour is open the page's own shortcuts wait; Enter and Space
  // still press the focused button.
  function onKey(e) {
    if (!ui) return;
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); end(); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); go(1); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); return; }
    if (e.key === 'Tab') {
      e.preventDefault();
      const items = Array.prototype.filter.call(ui.card.querySelectorAll('button'), b => !b.hidden);
      const i = items.indexOf(document.activeElement);
      const n = items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length];
      if (n) n.focus();
    }
  }

  function onMove() {
    if (!ui || ui.scrolling || frame) return;
    frame = requestAnimationFrame(() => { frame = 0; place(true); });
  }

  window.CFTour = { start, end, isOpen: () => !!ui };
})();
