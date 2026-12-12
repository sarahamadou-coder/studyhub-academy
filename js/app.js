import {el, md, fold, highlight, validateData} from './data.js';
import * as S from './storage.js';
import {quizView, poolFor} from './quiz.js';
import {flashView} from './flashcards.js';
import * as A from './accounts.js';

const $ = s => document.querySelector(s);
const view = $('#view');
const E = el;

let data = null;
let p = S.fresh();
let cleanup = () => {};
let activityTimer = null;
let activeCourse = {id: null, title: null};
let lastPingAt = 0;

const tabs = [
  ['summary', 'Résumé'],
  ['must', 'À retenir'],
  ['definitions', 'Définitions'],
  ['formulas', 'Formules'],
  ['pitfalls', 'Pièges'],
  ['examples', 'Exemples'],
  ['quiz', 'Quiz'],
  ['flashcards', 'Flashcards']
];
const base = c => '#/course/' + encodeURIComponent(c.id);
const route = (c, t = 'summary') => base(c) + (t === 'summary' ? '' : '/' + t);

function notice(text, error = false) {
  const n = $('#notice');
  n.hidden = !text;
  n.className = error ? 'error' : '';
  n.textContent = text;
}

function save() {
  if (!S.save(p)) notice('Le stockage local est indisponible. Exporte ta progression pour la conserver.', true);
}

function settings() {
  document.documentElement.dataset.theme = p.theme;
  document.documentElement.dataset.font = p.font;
  $('#font').value = p.font;
}

function toggleTheme() {
  p.theme = p.theme === 'light' ? 'dark' : 'light';
  settings();
  save();
}

$('#theme').onclick = toggleTheme;
$('#quick-theme').onclick = toggleTheme;
$('#font').onchange = e => {
  p.font = e.target.value;
  settings();
  save();
};
settings();

$('.skip').addEventListener('click', e => {
  e.preventDefault();
  $('#main').focus();
  $('#main').scrollIntoView();
});

$('#menu').onclick = () => {
  const open = $('#sidebar').classList.toggle('open');
  $('#menu').setAttribute('aria-expanded', String(open));
};

function closeMenu() {
  $('#sidebar').classList.remove('open');
  $('#menu').setAttribute('aria-expanded', 'false');
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeMenu();
});

$('#search-form').onsubmit = e => {
  e.preventDefault();
  const q = $('#search').value.trim();
  if (q) location.hash = '#/search/' + encodeURIComponent(q);
};

// Import JSON local réservé exclusivement au mode développement local
if (A.isLocalDev) {
  $('#import-data').hidden = false;
  $('#import-data').onclick = () => $('#data-file').click();
  $('#data-file').onchange = async e => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const d = validateData(JSON.parse(await f.text()));
      data = d;
      const saved = S.storeDataset(d);
      $('#reset-data').hidden = false;
      notice(saved ? 'Cours locaux importés sur cet appareil.' : 'Cours importés pour cette session seulement.', !saved);
      location.hash = '#/';
      render();
      closeMenu();
    } catch (err) {
      notice('Import impossible : ' + err.message, true);
    } finally {
      e.target.value = '';
    }
  };
  $('#reset-data').onclick = async () => {
    try {
      S.clearDataset();
      data = await fetchLocalDevData();
      $('#reset-data').hidden = true;
      notice('Cours locaux de développement restaurés.');
      location.hash = '#/';
      render();
    } catch (e) {
      notice(e.message, true);
    }
  };
}

async function fetchLocalDevData() {
  if (!A.isLocalDev) throw Error('Source locale désactivée en mode public.');
  const r = await fetch('/__local_dev__/courses.json', {cache: 'no-store'});
  if (!r.ok) throw Error('Serveur local : lance LANCER_STUDYHUB.bat ou importe private/courses.json via « Importer JSON ».');
  return validateData(await r.json());
}

const heading = (title, sub) => E('header', {}, E('h1', {}, title), sub ? E('p', {class: 'muted'}, sub) : null);
const link = (href, t, cls = 'secondary') => E('a', {href, class: cls}, t);
const panel = (title, content) => E('section', {class: 'panel'}, title ? E('h3', {}, title) : null, content);
const stack = items => E('div', {class: 'stack'}, items);
const empty = t => E('p', {class: 'empty'}, t);
const metric = (n, label) => E('div', {class: 'metric'}, E('strong', {}, n), E('span', {}, label));
const bar = n => E('div', {class: 'progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': n, 'aria-label': 'Progression'}, E('span', {style: `width:${n}%`}));

const allPoints = () => data.courses.flatMap(c => c.must_learn.map(m => ({c, m})));
const allCards = () => data.courses.flatMap(c => c.flashcards.map(f => ({c, f})));
const allQuestions = () => poolFor(data.courses);
const avg = () => data.courses.length ? Math.round(data.courses.reduce((a, c) => a + S.progress(c, p), 0) / data.courses.length) : 0;

function home() {
  const points = allPoints(), qs = allQuestions(), fs = allCards();
  view.append(
    E('section', {class: 'hero'},
      E('p', {class: 'eyebrow'}, 'STUDYHUB / ACADEMY · MASTER 2'),
      E('h1', {}, 'Construis ton savoir.'),
      E('p', {}, 'Projet et contexte urbain. Une méthode de révision claire, des connaissances solides et un objectif : réussir ton examen.'),
      E('div', {class: 'actions'},
        link('#/quiz', 'Commencer une révision', 'primary'),
        link('#/global', 'Explorer les synthèses')
      )
    ),
    E('div', {class: 'metric-grid'},
      metric(data.courses.length, 'Cours disponibles'),
      metric(qs.length, 'Questions'),
      metric(fs.length, 'Flashcards'),
      metric(avg() + ' %', 'Progression moyenne')
    ),
    E('div', {class: 'row-between'},
      E('h2', {}, 'Mes cours'),
      E('span', {class: 'small'}, `${points.filter(({c, m}) => p.learned[S.pointKey(c, m)]).length}/${points.length} points appris`)
    ),
    E('div', {class: 'course-grid'}, data.courses.map((c, i) => {
      const n = S.progress(c, p);
      return E('a', {href: base(c), class: 'card'},
        E('span', {class: 'kicker'}, `COURS ${String(i + 1).padStart(2, '0')}`),
        E('h3', {}, c.title),
        E('p', {}, c.summary_short),
        E('div', {class: 'row-between'}, E('span', {class: 'small'}, 'Progression'), E('strong', {}, n + ' %')),
        bar(n),
        E('span', {class: 'small'}, `${c.quiz.length} questions · ${c.flashcards.length} cartes`)
      );
    }))
  );
}

const priority = m => E('span', {class: 'priority p' + m.priority}, '★'.repeat(m.priority) + ' · ' + ['', 'Utile', 'Important', 'Indispensable'][m.priority]);

function point(c, m, interactive = true, showCourse = false) {
  const k = S.pointKey(c, m), checked = !!p.learned[k], title = E('strong', {}, m.point);
  const card = E('article', {class: 'card' + (checked ? ' learned' : '')},
    E('div', {class: 'row-between'}, priority(m), showCourse ? link(base(c), c.title, 'back') : null),
    interactive ? E('label', {class: 'checkrow'}, E('input', {
      type: 'checkbox',
      checked,
      onchange: e => {
        p.learned[k] = e.target.checked;
        card.classList.toggle('learned', e.target.checked);
        save();
      }
    }), E('span', {}, title, E('span', {class: 'small'}, ' — Appris'))) : title,
    E('p', {class: 'muted'}, m.why)
  );
  return card;
}

function courseSection(c, t, interactive = true) {
  const maps = {
    summary: () => stack([panel('En bref', md(c.summary_short)), ...c.summary_detailed.map(x => panel(x.heading, md(x.content)))]),
    must: () => stack(c.must_learn.map(m => point(c, m, interactive))),
    definitions: () => stack(c.definitions.map(x => panel(x.term, md(x.definition)))),
    formulas: () => stack(c.formulas.map(x => panel(x.name, E('div', {}, E('p', {class: 'formula'}, x.expression), md(x.meaning))))),
    pitfalls: () => panel(null, E('ul', {}, c.pitfalls.map(x => E('li', {}, md(x))))),
    examples: () => stack(c.examples.map(x => panel(x.statement, E('div', {}, E('strong', {}, 'Solution'), md(x.solution)))))
  };
  const prop = {summary: 'summary_detailed', must: 'must_learn', definitions: 'definitions', formulas: 'formulas', pitfalls: 'pitfalls', examples: 'examples'}[t];
  return (t === 'summary' || c[prop]?.length) ? maps[t]() : empty('Aucun contenu pour cette rubrique.');
}

function course(c, t) {
  if (!tabs.some(x => x[0] === t)) t = 'summary';
  trackCourseOpen(c.id, c.title);

  const screen = E('div', {class: 'screen-only'},
    link('#/', '← Tous les cours', 'back'),
    heading(c.title),
    E('div', {class: 'row-between'},
      E('span', {class: 'small'}, `Progression : ${S.progress(c, p)} %`),
      E('button', {onclick: () => window.print()}, 'Imprimer / PDF')
    ),
    bar(S.progress(c, p)),
    E('nav', {class: 'tabs', 'aria-label': 'Rubriques du cours'},
      tabs.map(([id, n]) => E('a', {href: route(c, id), class: id === t ? 'active' : '', 'aria-current': id === t ? 'page' : undefined}, n))
    ),
    E('div', {id: 'course-content'})
  );
  view.append(screen);
  const root = screen.querySelector('#course-content');
  if (t === 'quiz') cleanup = quizView(root, [c], p, save, {label: c.title});
  else if (t === 'flashcards') cleanup = flashView(root, c, p, save);
  else root.append(courseSection(c, t));

  view.append(E('div', {class: 'print-only print-course'},
    E('h1', {}, c.title),
    tabs.slice(0, 6).map(([id, n]) => E('section', {}, E('h2', {}, n), courseSection(c, id, false)))
  ));
}

function globalView() {
  const g = data.global, gloss = E('div', {class: 'stack'}), input = E('input', {type: 'search', placeholder: 'Rechercher un terme…', 'aria-label': 'Rechercher dans le glossaire'});
  function filter() {
    const q = input.value.trim();
    const arr = g.glossary.filter(x => fold(x.term + ' ' + x.definition).includes(fold(q)));
    gloss.replaceChildren(...(arr.length ? arr.map(x => panel(highlight(x.term, q), E('p', {}, highlight(x.definition, q)))) : [empty('Aucun terme correspondant.')]));
  }
  input.addEventListener('input', filter);
  filter();
  view.append(
    heading('Résumé global', 'Une vue d’ensemble et les liens entre les enseignements.'),
    panel('Vue d’ensemble', md(g.overview)),
    E('h2', {}, 'Liens entre les cours'),
    panel(null, E('ul', {}, g.links.map(x => E('li', {}, md(x))))),
    E('h2', {}, `Top ${g.top_20.length} des notions essentielles`),
    panel(null, E('ol', {}, g.top_20.map(x => E('li', {}, md(x))))),
    E('h2', {}, 'Glossaire'),
    E('div', {class: 'actions'}, input),
    gloss,
    E('h2', {}, 'Plan de révision'),
    stack(g.revision_plan.map(d => panel('Jour ' + d.day, d.tasks.map(t => {
      const k = S.planKey(d, t);
      return E('label', {class: 'checkrow'}, E('input', {
        type: 'checkbox',
        checked: !!p.plan[k],
        onchange: e => { p.plan[k] = e.target.checked; save(); }
      }), E('span', {}, t));
    }))))
  );
}

function must() {
  const priorityFilter = E('select', {'aria-label': 'Filtrer par priorité'}, ...[['all', 'Toutes'], ['3', '★★★ Indispensable'], ['2', '★★ Important'], ['1', '★ Utile']].map(([v, t]) => E('option', {value: v}, t)));
  const courseFilter = E('select', {'aria-label': 'Filtrer par cours'}, E('option', {value: ''}, 'Tous les cours'), data.courses.map(c => E('option', {value: c.id}, c.title)));
  const only = E('input', {type: 'checkbox'});
  const results = E('div', {class: 'stack'});
  const count = E('p', {class: 'muted', role: 'status'});

  function update() {
    const a = allPoints().filter(({c, m}) => (priorityFilter.value === 'all' || Number(priorityFilter.value) === m.priority) && (!courseFilter.value || courseFilter.value === c.id) && (!only.checked || !p.learned[S.pointKey(c, m)])).sort((x, y) => y.m.priority - x.m.priority);
    count.textContent = `${a.length} point(s) · ${a.filter(({c, m}) => p.learned[S.pointKey(c, m)]).length} appris`;
    results.replaceChildren(...(a.length ? a.map(({c, m}) => point(c, m, true, true)) : [empty('Aucun point ne correspond aux filtres.')]));
  }
  for (const x of [priorityFilter, courseFilter, only]) x.addEventListener('change', update);
  results.addEventListener('change', update);
  view.append(
    heading('À apprendre par cœur', 'Les points indispensables, importants et utiles, classés par priorité.'),
    E('div', {class: 'panel'},
      E('div', {class: 'filters'}, E('label', {}, 'Priorité', priorityFilter), E('label', {}, 'Cours', courseFilter)),
      E('label', {class: 'checkrow'}, only, 'Seulement les points non appris'),
      count
    ),
    results
  );
  update();
}

function search(q) {
  $('#search').value = q;
  const results = [];
  const add = (title, text, href) => {
    if (fold(title + ' ' + text).includes(fold(q))) results.push({title, text, href});
  };
  for (const c of data.courses) {
    add(c.title, c.summary_short, base(c));
    for (const x of c.summary_detailed) add(x.heading, x.content, base(c));
    for (const x of c.definitions) add(x.term, x.definition, route(c, 'definitions'));
  }
  for (const x of data.global.glossary) add(x.term, x.definition, '#/global');
  view.append(
    heading('Recherche globale', `${results.length} résultat(s) pour « ${q} »`),
    results.length
      ? stack(results.map(x => panel(highlight(x.title, q), E('div', {}, E('p', {class: 'result-snippet'}, highlight(x.text, q)), link(x.href, 'Ouvrir la rubrique')))))
      : empty('Aucun résultat. Essaie un autre mot-clé.')
  );
}

function stats() {
  const qs = allQuestions(), fs = allCards(), ms = allPoints(), errors = qs.filter(x => p.questions[x.k]?.lastCorrect === false), sessions = p.sessions, done = data.courses.filter(c => S.progress(c, p) === 100), total = sessions.reduce((a, x) => a + x.total, 0), correct = sessions.reduce((a, x) => a + x.score, 0);
  const importInput = E('input', {type: 'file', accept: '.json,application/json', hidden: true});
  importInput.addEventListener('change', async () => {
    try {
      const f = importInput.files[0];
      if (!f) return;
      const next = S.validateProgress(JSON.parse(await f.text()));
      if (!confirm('Remplacer la progression actuelle par ce fichier ?')) return;
      p = next;
      settings();
      save();
      render();
      notice('Progression importée.');
    } catch (e) {
      notice('Import impossible : ' + e.message, true);
    } finally {
      importInput.value = '';
    }
  });
  view.append(
    heading('Ma progression', 'Les résultats restent enregistrés uniquement sur cet appareil.'),
    E('div', {class: 'metric-grid'},
      metric(avg() + ' %', 'Progression moyenne'),
      metric(total ? Math.round(correct / total * 100) + ' %' : '—', 'Score moyen (pondéré)'),
      metric(`${done.length}/${data.courses.length}`, 'Cours terminés'),
      metric(errors.length, 'Questions à revoir')
    ),
    E('h2', {}, 'Mémorisation'),
    E('div', {class: 'metric-grid'},
      metric(`${ms.filter(x => p.learned[S.pointKey(x.c, x.m)]).length}/${ms.length}`, 'Points appris'),
      metric(`${fs.filter(x => p.cards[S.cardKey(x.c, x.f)]?.box === 3).length}/${fs.length}`, 'Cartes en boîte 3'),
      metric(`${qs.filter(x => p.questions[x.k]?.lastCorrect).length}/${qs.length}`, 'Questions réussies'),
      metric(sessions.length, 'Sessions terminées')
    ),
    E('h2', {}, 'Progression par cours'),
    stack(data.courses.map(c => {
      const n = S.progress(c, p);
      return panel(c.title, E('div', {}, E('div', {class: 'row-between'}, E('strong', {}, n + ' %'), link(base(c), 'Ouvrir', 'back')), bar(n)));
    })),
    E('h2', {}, 'Historique des scores'),
    sessions.length
      ? panel(null, E('ul', {class: 'list-clean'}, [...sessions].reverse().map(x => E('li', {}, E('strong', {}, `${x.score}/${x.total} — ${x.label}`), E('div', {class: 'small'}, new Date(x.date).toLocaleString('fr-FR'))))))
      : empty('Aucune session terminée.'),
    E('h2', {}, 'Questions à revoir'),
    errors.length
      ? E('div', {}, link('#/quiz/errors', 'Refaire les erreurs', 'primary'), stack(errors.map(x => panel(x.q.question, E('p', {class: 'muted'}, x.c.title)))))
      : empty('Aucune dernière réponse incorrecte.'),
    E('h2', {}, 'Sauvegarde et préférences'),
    panel(null, E('div', {},
      E('p', {}, 'Transfère ta progression sur un autre appareil avec un fichier JSON.'),
      E('div', {class: 'actions'},
        E('button', {class: 'primary', onclick: () => S.download('studyhub-progression.json', p)}, 'Exporter la progression'),
        E('button', {onclick: () => importInput.click()}, 'Importer la progression'),
        importInput,
        E('button', {onclick: () => { if (confirm('Effacer toute la progression ? Cette action est définitive.')) { const {theme, font} = p; p = {...S.fresh(), theme, font}; save(); render(); } }}, 'Réinitialiser')
      )
    ))
  );
}

function trackCourseOpen(courseId, courseTitle) {
  if (A.runtimeMode !== 'supabase' || !A.canAccessCourses()) return;
  if (activeCourse.id === courseId) return;
  activeCourse = {id: courseId, title: courseTitle};
  lastPingAt = Date.now();
  A.pingActivity(courseId, courseTitle).catch(() => {});
}

function stopActivityLoop() {
  if (activityTimer) {
    clearInterval(activityTimer);
    activityTimer = null;
  }
}

function startActivityLoop() {
  stopActivityLoop();
  if (A.runtimeMode !== 'supabase' || !A.canAccessCourses()) return;
  const ping = () => {
    if (document.visibilityState !== 'visible') return;
    if (Date.now() - lastPingAt < 55000) return;
    lastPingAt = Date.now();
    A.pingActivity(activeCourse.id, activeCourse.title).catch(() => {});
  };
  activityTimer = setInterval(ping, 60000);
}

function render() {
  cleanup();
  cleanup = () => {};
  view.replaceChildren();

  if (A.runtimeMode === 'unconfigured-public') {
    document.body.classList.add('auth-only');
    A.unconfiguredView(view);
    return;
  }

  if (A.recoveryMode() || location.hash === '#/recovery') {
    document.body.classList.add('auth-only');
    if (A.recoveryMode()) A.recoveryView(view, bootAndRender);
    else A.loginView(view, bootAndRender);
    return;
  }

  if (location.hash === '#/privacy') {
    const unlocked = A.isLocalDev || A.canAccessCourses();
    document.body.classList.toggle('auth-only', !unlocked);
    A.privacyView(view);
    return;
  }

  if (A.runtimeMode === 'supabase') {
    if (!A.accountId()) {
      data = null;
      document.body.classList.add('auth-only');
      A.loginView(view, bootAndRender);
      return;
    }
    if (!A.canAccessCourses()) {
      data = null;
      document.body.classList.add('auth-only');
      A.pendingOrBlockedView(view, bootAndRender);
      return;
    }
  }

  document.body.classList.remove('auth-only');

  if (location.hash === '#/admin') {
    A.adminView(view);
    return;
  }

  if (!data) {
    if (A.isLocalDev) {
      view.append(heading('Mode développement local'), panel('Cours locaux non chargés', E('div', {},
        E('p', {}, 'Lance le serveur local (LANCER_STUDYHUB.bat) ou importe manuellement private/courses.json pour tester les cours en local.'),
        E('button', {class: 'primary', onclick: () => $('#data-file').click()}, 'Importer JSON')
      )));
    } else {
      view.append(heading('Chargement des cours'), panel('Contenus protégés', E('div', {},
        E('p', {}, 'Impossible de récupérer les cours protégés depuis Supabase.'),
        E('button', {class: 'primary', onclick: () => bootAndRender()}, 'Réessayer')
      )));
    }
    return;
  }

  let path;
  try {
    path = (location.hash.slice(2) || '').split('/').map(decodeURIComponent);
  } catch {
    path = [''];
  }
  const first = path[0];
  if (first !== 'course') activeCourse = {id: null, title: null};

  for (const a of document.querySelectorAll('[data-nav]')) {
    const active = a.dataset.nav === '/' + first;
    a.classList.toggle('active', active);
    if (active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }

  if (first === '') home();
  else if (first === 'course') {
    const c = data.courses.find(x => x.id === path[1]);
    if (c) course(c, path[2] || 'summary');
    else view.append(heading('Cours introuvable'), link('#/', 'Retour à l’accueil'));
  } else if (first === 'global') globalView();
  else if (first === 'must-learn') must();
  else if (first === 'quiz' || first === 'exam') {
    const exam = first === 'exam', root = E('div');
    view.append(heading(exam ? 'Mode examen' : 'Quiz global', exam ? '20 questions aléatoires · 20 minutes' : 'Mélange de tous les cours.'), root);
    cleanup = quizView(root, data.courses, p, save, {exam, initialErrors: path[1] === 'errors', label: 'Quiz global'});
  } else if (first === 'stats') stats();
  else if (first === 'search') search(path.slice(1).join('/').trim());
  else view.append(heading('Page introuvable'), link('#/', 'Retour à l’accueil'));
}

async function bootAndRender() {
  notice('');
  await A.verifyQueryTokenIfPresent();

  if (A.runtimeMode === 'supabase') {
    S.setAccount(A.accountId());
    p = S.load();
    settings();

    const memberLabel = $('#member-label');
    const memberRole = $('#member-role');
    const avatar = $('#member-avatar');
    const logoutBtn = $('#logout');
    const adminNav = $('#admin-nav');

    if (A.accountId()) {
      try {
        const st = await A.refreshAccountState();
        const name = A.accountName() || 'Membre';
        memberLabel.textContent = name;
        avatar.textContent = name.slice(0, 1).toUpperCase();
        memberRole.textContent = st?.is_admin ? 'ADMINISTRATRICE' : 'ÉTUDIANT(E)';
        logoutBtn.hidden = false;
        logoutBtn.onclick = () => A.signOut();
        adminNav.hidden = !st?.is_admin;

        if (A.canAccessCourses()) {
          if (!data) {
            data = validateData(await A.fetchCourses());
          }
          await A.startSession(false).catch(() => {});
          startActivityLoop();
        } else {
          data = null;
          stopActivityLoop();
        }
      } catch (e) {
        data = null;
        stopActivityLoop();
        adminNav.hidden = true;
        if (A.accountId()) notice('Vérification du compte : ' + e.message, true);
      }
    } else {
      memberLabel.textContent = 'Non connecté';
      memberRole.textContent = 'ACCÈS PRIVÉ';
      logoutBtn.hidden = true;
      adminNav.hidden = true;
      data = null;
      stopActivityLoop();
    }
    $('#offline').textContent = navigator.onLine ? 'En ligne · privé' : 'Hors ligne';
  } else if (A.isLocalDev) {
    S.setAccount('local-dev');
    p = S.load();
    settings();
    $('#member-label').textContent = 'Développement local';
    $('#member-role').textContent = 'HORS PRODUCTION';
    $('#member-avatar').textContent = 'D';
    $('#offline').textContent = 'Mode local · dev';
    try {
      const local = S.readDataset();
      if (local) {
        data = validateData(JSON.parse(local));
        $('#reset-data').hidden = false;
      } else {
        data = await fetchLocalDevData();
      }
    } catch (e) {
      notice(e.message, true);
    }
  } else {
    $('#offline').textContent = 'Configuration requise';
  }

  render();
}

A.setAccessLostHandler(() => {
  data = null;
  stopActivityLoop();
  $('#admin-nav').hidden = true;
  render();
});

window.addEventListener('hashchange', () => {
  closeMenu();
  render();
  window.scrollTo(0, 0);
  $('#main').focus({preventScroll: true});
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && A.runtimeMode === 'supabase' && A.accountId()) {
    A.refreshAccountState().then(() => {
      if (!A.canAccessCourses()) {
        data = null;
        stopActivityLoop();
        render();
      } else if (Date.now() - lastPingAt >= 55000) {
        lastPingAt = Date.now();
        A.pingActivity(activeCourse.id, activeCourse.title).catch(() => {});
      }
    }).catch(() => {});
  }
});

window.addEventListener('online', () => {
  $('#offline').textContent = A.configured ? 'En ligne · privé' : 'Mode local · dev';
});
window.addEventListener('offline', () => {
  $('#offline').textContent = 'Hors ligne';
});

(async () => {
  await bootAndRender();
  if (location.protocol !== 'file:' && 'serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('sw.js');
      await navigator.serviceWorker.ready;
    } catch {
      // Service worker facultatif
    }
  }
})();
