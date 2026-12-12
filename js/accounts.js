import {config} from './config.js';
import {el} from './data.js';

const E = el;
const AUTH_KEY = 'studyhub.auth.v2';
const INVITE_KEY = 'studyhub.pending_invite';
const CLIENT_SESS_KEY = 'studyhub.client_session_id';

export function validConfig(c) {
  if (!c || typeof c !== 'object') return false;
  const urlOk = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(String(c.url || '').trim());
  const key = String(c.publicKey || '').trim();
  const keyOk = /^sb_publishable_[\w-]+$/.test(key) || isAnonJwt(key);
  return urlOk && keyOk;
}

function isAnonJwt(k) {
  try {
    const parts = k.split('.');
    if (parts.length !== 3) return false;
    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
    return payload.role === 'anon';
  } catch {
    return false;
  }
}

export function isLoopbackLocation(loc) {
  if (!loc) return false;
  const host = String(loc.hostname || '').toLowerCase();
  return loc.protocol === 'file:' || host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

export function resolveRuntimeMode(cfg, loc) {
  if (validConfig(cfg)) return 'supabase';
  if (cfg?.mode === 'local' && isLoopbackLocation(loc)) return 'local-dev';
  return 'unconfigured-public';
}

export const runtimeMode = resolveRuntimeMode(config, typeof location !== 'undefined' ? location : null);
export const configured = runtimeMode === 'supabase';
export const isLocalDev = runtimeMode === 'local-dev';

const storeGet = (k) => {
  try { return typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(k) : null; } catch { return null; }
};
const storeSet = (k, v) => {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (v === null || v === undefined) sessionStorage.removeItem(k);
    else sessionStorage.setItem(k, v);
  } catch {}
};

function readSession() {
  try {
    const raw = storeGet(AUTH_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

let session = configured ? readSession() : null;
let accountState = null;
let refreshing = null;
let recoveryToken = null;
let authBanner = '';
let authBannerError = false;
let sessionStarted = false;
let onAccessLost = () => {};

export function setAccessLostHandler(fn) {
  onAccessLost = typeof fn === 'function' ? fn : () => {};
}

function getClientSessionId() {
  let id = storeGet(CLIENT_SESS_KEY);
  if (!id) {
    id = (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? crypto.randomUUID()
      : '00000000-0000-4000-8000-' + Math.random().toString(16).slice(2, 14).padEnd(12, '0');
    storeSet(CLIENT_SESS_KEY, id);
  }
  return id;
}

function resetClientSessionId() {
  storeSet(CLIENT_SESS_KEY, null);
  sessionStarted = false;
}

export function parseAuthCallback(hashStr = '', searchStr = '') {
  const cleanHash = String(hashStr || '').replace(/^#/, '');
  const cleanSearch = String(searchStr || '').replace(/^\?/, '');
  const searchParams = new URLSearchParams(cleanSearch);
  const hashQuery = cleanHash.includes('?') ? cleanHash.split('?')[1] : cleanHash;
  const isHashKv = /(?:^|&)(?:access_token|error|error_description|type|refresh_token|invite)=/.test(hashQuery);
  const hashParams = isHashKv ? new URLSearchParams(hashQuery) : new URLSearchParams();

  const invite = searchParams.get('invite') || hashParams.get('invite') || '';
  const accessToken = hashParams.get('access_token') || '';
  const type = hashParams.get('type') || searchParams.get('type') || '';
  const tokenHash = searchParams.get('token_hash') || '';
  const errorDesc = hashParams.get('error_description') || searchParams.get('error_description') || hashParams.get('error') || searchParams.get('error') || '';

  return {invite, accessToken, type, tokenHash, errorDesc};
}

if (typeof location !== 'undefined') {
  const cb = parseAuthCallback(location.hash, location.search);
  if (cb.invite) storeSet(INVITE_KEY, cb.invite.trim());
  if (cb.errorDesc) {
    authBanner = cb.errorDesc;
    authBannerError = true;
    history.replaceState(null, '', location.pathname + '#/');
  } else if (cb.accessToken && cb.type === 'recovery') {
    recoveryToken = cb.accessToken;
    history.replaceState(null, '', location.pathname + '#/recovery');
  } else if (cb.accessToken && (cb.type === 'signup' || cb.type === 'email_change' || cb.type === 'magiclink')) {
    authBanner = 'Ton adresse e-mail est confirmée. Connecte-toi avec ton mot de passe pour accéder à ton espace.';
    authBannerError = false;
    history.replaceState(null, '', location.pathname + '#/');
  } else if (cb.accessToken) {
    history.replaceState(null, '', location.pathname + '#/');
  } else if (cb.invite && location.search.includes('invite=')) {
    history.replaceState(null, '', location.pathname + '#/');
  }
}

export function getPendingInvite() { return storeGet(INVITE_KEY) || ''; }
export function setPendingInvite(v) { storeSet(INVITE_KEY, v ? String(v).trim() : null); }

export function recoveryMode() { return Boolean(recoveryToken); }
export function accountId() { return configured ? (session?.user?.id || '') : ''; }
export function currentState() { return accountState; }
export function accountName() {
  if (accountState) {
    const full = `${accountState.first_name || ''} ${accountState.last_name || ''}`.trim();
    return full || accountState.email || '';
  }
  const meta = session?.user?.user_metadata || {};
  const full = `${meta.first_name || ''} ${meta.last_name || ''}`.trim() || meta.full_name || '';
  return full || session?.user?.email || '';
}

export function canAccessWithState(mode, userId, state) {
  if (mode === 'local-dev') return true;
  if (mode !== 'supabase' || !userId || !state) return false;
  if (!state.email_confirmed) return false;
  return state.status === 'approved' || state.is_admin === true;
}

export function canAccessCourses() {
  return canAccessWithState(runtimeMode, accountId(), accountState);
}

function remember(v) {
  session = v;
  storeSet(AUTH_KEY, v ? JSON.stringify(v) : null);
  if (!v) accountState = null;
}

function storeSession(s) {
  if (!s?.access_token || !s?.refresh_token || !s?.user?.id) {
    throw Error('Session d’authentification incomplète.');
  }
  remember({
    ...s,
    expires_at: s.expires_at || Math.floor(Date.now() / 1000) + (s.expires_in || 3600)
  });
}

async function request(path, {method = 'GET', body, token} = {}) {
  if (!configured) throw Error('Plateforme Supabase non configurée.');
  const headers = {apikey: config.publicKey};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(config.url.replace(/\/$/, '') + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store'
  });
  const raw = await r.text();
  let result;
  try { result = raw ? JSON.parse(raw) : null; } catch { throw Error('Réponse du serveur non reconnue.'); }
  if (!r.ok) {
    const msg = result?.msg || result?.message || result?.error_description || ('Erreur serveur (' + r.status + ').');
    const e = Error(msg);
    e.status = r.status;
    e.code = result?.code;
    throw e;
  }
  return result;
}

async function accessToken() {
  if (!session?.access_token) throw Error('Connecte-toi d’abord.');
  if (session.expires_at > Date.now() / 1000 + 60) return session.access_token;
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const s = await request('/auth/v1/token?grant_type=refresh_token', {
          method: 'POST',
          body: {refresh_token: session.refresh_token}
        });
        storeSession(s);
        return session.access_token;
      } catch (e) {
        if (e.status === 400 || e.status === 401) {
          remember(null);
          resetClientSessionId();
          onAccessLost();
        }
        throw e;
      } finally {
        refreshing = null;
      }
    })();
  }
  return refreshing;
}

async function rpc(name, body = {}) {
  try {
    return await request('/rest/v1/rpc/' + name, {method: 'POST', body, token: await accessToken()});
  } catch (e) {
    const msg = String(e.message || '');
    const isRevocation = msg.includes('ACCOUNT_REVOKED') || msg.includes('ACCOUNT_NOT_APPROVED');
    if (e.status === 401 || isRevocation || (e.status === 403 && !name.startsWith('studyhub_admin_'))) {
      if (name !== 'studyhub_account_state') {
        await refreshAccountState().catch(() => {});
        if (!canAccessCourses()) onAccessLost();
      }
    }
    throw e;
  }
}

export async function verifyQueryTokenIfPresent() {
  if (!configured || typeof location === 'undefined') return;
  const cb = parseAuthCallback(location.hash, location.search);
  if (cb.tokenHash && cb.type) {
    try {
      const res = await request('/auth/v1/verify', {
        method: 'POST',
        body: {token_hash: cb.tokenHash, type: cb.type}
      });
      history.replaceState(null, '', location.pathname + '#/');
      if (cb.type === 'recovery' && res?.access_token) {
        recoveryToken = res.access_token;
        location.hash = '#/recovery';
      } else {
        authBanner = 'Adresse e-mail vérifiée. Tu peux maintenant te connecter.';
        authBannerError = false;
      }
    } catch (e) {
      history.replaceState(null, '', location.pathname + '#/');
      authBanner = 'Lien de vérification invalide ou expiré : ' + e.message;
      authBannerError = true;
    }
  }
}

export async function refreshAccountState() {
  if (!configured || !accountId()) {
    accountState = null;
    return null;
  }
  try {
    accountState = await rpc('studyhub_account_state');
    return accountState;
  } catch (e) {
    if (e.status === 401 || e.status === 403) {
      remember(null);
      resetClientSessionId();
    }
    throw e;
  }
}

export async function claimInvitation(token) {
  const clean = String(token || '').trim();
  if (!clean || !accountId()) return {claimed: false};
  const res = await rpc('studyhub_claim_invitation', {p_token: clean});
  if (res?.claimed) {
    setPendingInvite(null);
    await refreshAccountState();
  }
  return res;
}

export async function fetchCourses() {
  return rpc('studyhub_get_courses');
}

export async function startSession(isNewLogin = false) {
  if (!canAccessCourses() || sessionStarted) return;
  sessionStarted = true;
  try {
    await rpc('studyhub_start_session', {
      p_session_id: getClientSessionId(),
      p_is_new_login: Boolean(isNewLogin)
    });
  } catch (e) {
    sessionStarted = false;
    throw e;
  }
}

export async function pingActivity(courseId = null, courseTitle = null) {
  if (!canAccessCourses()) return;
  if (!sessionStarted) {
    await startSession(false);
  }
  return rpc('studyhub_ping_activity', {
    p_session_id: getClientSessionId(),
    p_course_id: courseId || null,
    p_course_title: courseTitle || null
  });
}

export async function isAdmin() {
  if (!configured || !accountId()) return false;
  if (accountState && typeof accountState.is_admin === 'boolean') return accountState.is_admin;
  return Boolean(await rpc('studyhub_is_admin'));
}

export async function signOut() {
  try {
    if (session?.access_token) {
      await request('/auth/v1/logout?scope=local', {method: 'POST', token: session.access_token});
    }
  } catch {
    // Nettoyage local garanti même si le jeton a déjà expiré
  } finally {
    remember(null);
    resetClientSessionId();
    if (typeof location !== 'undefined') {
      location.hash = '#/';
      location.reload();
    }
  }
}

export function statusLabel(status) {
  return {
    pending: 'En attente',
    approved: 'Autorisé',
    rejected: 'Refusé',
    blocked: 'Bloqué'
  }[status] || 'Inconnu';
}

export function formatDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (!s) return '0 min';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h} h ${String(m).padStart(2, '0')} min`;
  if (m > 0) return `${m} min`;
  return '< 1 min';
}

export function sanitizeCsvCell(value) {
  const str = String(value ?? '').replace(/\r?\n/g, ' ');
  const safe = /^[=+\-@\t\r]/.test(str) ? "'" + str : str;
  return '"' + safe.replace(/"/g, '""') + '"';
}

export function buildAdminCsv(users) {
  const headers = [
    'Nom', 'Prénom', 'E-mail', 'E-mail vérifié', 'Statut', 'Rôle',
    'Date inscription', 'Première connexion', 'Dernière connexion',
    'Nombre connexions', 'Dernière activité', 'Durée totale sessions (sec)',
    'Durée totale formatée', 'Cours consultés'
  ];
  const lines = [headers.map(sanitizeCsvCell).join(',')];
  for (const u of (users || [])) {
    const courses = Array.isArray(u.courses_viewed)
      ? u.courses_viewed.map(c => `${c.course_title} (${c.view_count})`).join(' ; ')
      : '';
    const row = [
      u.last_name || '',
      u.first_name || '',
      u.email || '',
      u.email_confirmed ? 'Oui' : 'Non',
      statusLabel(u.status),
      u.is_admin ? 'Administratrice' : 'Étudiant',
      u.created_at || '',
      u.first_login_at || '',
      u.last_login_at || '',
      u.login_count ?? 0,
      u.last_seen_at || '',
      u.total_session_seconds ?? 0,
      formatDuration(u.total_session_seconds ?? 0),
      courses
    ];
    lines.push(row.map(sanitizeCsvCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

function redirectUrl() {
  if (typeof location === 'undefined') return '';
  return location.origin + location.pathname;
}

function authShell(cardContent) {
  return E('div', {class: 'auth-layout'},
    E('section', {class: 'auth-art'},
      E('div', {class: 'auth-brand-wrap'},
        E('span', {class: 'auth-brand'}, 'StudyHub / ACADEMY'),
        E('span', {class: 'auth-badge'}, 'PLATEFORME PRIVÉE')
      ),
      E('div', {},
        E('p', {class: 'eyebrow'}, 'ESPACE DE RÉVISION SÉCURISÉ'),
        E('h1', {}, 'Le savoir prend une nouvelle dimension.'),
        E('p', {}, 'Accède aux 8 cours de Master 2, aux synthèses, aux quiz corrigés, aux flashcards Leitner et au mode examen dans un cadre privé.')
      ),
      E('div', {class: 'auth-art-bottom'},
        E('p', {class: 'auth-footer'}, 'PROJET & CONTEXTE URBAIN · MASTER 2'),
        E('p', {class: 'auth-signature'}, 'Conçu et développé par Sara Hammadou')
      )
    ),
    E('section', {class: 'auth-card'}, cardContent)
  );
}

export function unconfiguredView(root) {
  root.append(authShell(E('div', {class: 'stack'},
    E('p', {class: 'eyebrow'}, 'ACCÈS RESTREINT'),
    E('h2', {}, 'Plateforme en attente de configuration'),
    E('p', {class: 'muted'}, 'Cette version publique de StudyHub Academy ne contient aucun cours embarqué et requiert la connexion Supabase configurée dans js/config.js.'),
    E('p', {class: 'small'}, 'En développement local uniquement, lance le serveur local sur 127.0.0.1 avec mode: \'local\'.')
  )));
}

export function recoveryView(root, onDone) {
  const pass1 = E('input', {type: 'password', required: true, minlength: 8, autocomplete: 'new-password', placeholder: 'Au moins 8 caractères'});
  const pass2 = E('input', {type: 'password', required: true, minlength: 8, autocomplete: 'new-password', placeholder: 'Confirmer le mot de passe'});
  const msg = E('p', {class: 'auth-message', role: 'status'});
  const btn = E('button', {type: 'submit', class: 'primary'}, 'Enregistrer le nouveau mot de passe');
  const form = E('form', {class: 'auth-form'},
    E('label', {}, 'Nouveau mot de passe', pass1),
    E('label', {}, 'Confirmer le mot de passe', pass2),
    btn,
    msg
  );
  form.onsubmit = async (e) => {
    e.preventDefault();
    msg.textContent = '';
    if (pass1.value.length < 8) { msg.textContent = 'Minimum 8 caractères.'; return; }
    if (pass1.value !== pass2.value) { msg.textContent = 'Les deux mots de passe ne correspondent pas.'; return; }
    btn.disabled = true;
    msg.textContent = 'Mise à jour en cours…';
    try {
      await request('/auth/v1/user', {
        method: 'PUT',
        token: recoveryToken,
        body: {password: pass1.value}
      });
      recoveryToken = null;
      authBanner = 'Mot de passe mis à jour. Connecte-toi avec ton nouveau mot de passe.';
      authBannerError = false;
      location.hash = '#/';
      if (onDone) onDone();
    } catch (err) {
      msg.textContent = 'Impossible de mettre à jour : ' + err.message;
    } finally {
      pass1.value = '';
      pass2.value = '';
      btn.disabled = false;
    }
  };

  root.append(authShell(E('div', {},
    E('p', {class: 'eyebrow'}, 'SÉCURITÉ DU COMPTE'),
    E('h2', {}, 'Nouveau mot de passe'),
    E('p', {class: 'muted'}, 'Définis un nouveau mot de passe d’au moins 8 caractères.'),
    form,
    E('button', {type: 'button', class: 'auth-switch', onclick: () => { recoveryToken = null; location.hash = '#/'; if (onDone) onDone(); }}, 'Retour à la connexion')
  )));
}

export function loginView(root, onAuthenticated) {
  let mode = 'login'; // 'login' | 'signup' | 'forgot'
  const firstName = E('input', {autocomplete: 'given-name', maxlength: 80, placeholder: 'Prénom'});
  const lastName = E('input', {autocomplete: 'family-name', maxlength: 80, placeholder: 'Nom'});
  const email = E('input', {type: 'email', required: true, autocomplete: 'email', placeholder: 'prenom.nom@email.com'});
  const password = E('input', {type: 'password', required: true, minlength: 8, autocomplete: 'current-password', placeholder: 'Au moins 8 caractères'});
  const passwordConfirm = E('input', {type: 'password', minlength: 8, autocomplete: 'new-password', placeholder: 'Répéter le mot de passe'});
  const inviteInput = E('input', {autocomplete: 'off', maxlength: 120, placeholder: 'Facultatif — code reçu par invitation', value: getPendingInvite()});
  const showPassBtn = E('button', {type: 'button', class: 'pass-toggle', 'aria-label': 'Afficher le mot de passe'}, 'Afficher');
  showPassBtn.onclick = () => {
    const show = password.type === 'password';
    password.type = show ? 'text' : 'password';
    passwordConfirm.type = show ? 'text' : 'password';
    showPassBtn.textContent = show ? 'Masquer' : 'Afficher';
  };

  const consent = E('input', {type: 'checkbox'});
  const consentBox = E('div', {class: 'privacy-notice-box', hidden: true},
    E('p', {class: 'small'}, 'Information transparente avant inscription : StudyHub enregistre uniquement ton nom, prénom, adresse e-mail, dates de connexion, dernière activité, durée approximative de session et cours consultés pour permettre à Sara Hammadou de gérer les accès. Aucune géolocalisation, empreinte numérique ou suivi publicitaire.'),
    E('label', {class: 'checkrow'},
      consent,
      E('span', {},
        'J’accepte ces conditions et j’ai pris connaissance de la ',
        E('a', {href: '#/privacy'}, 'politique de confidentialité'),
        '.'
      )
    )
  );

  const nameGrid = E('div', {class: 'auth-two-cols', hidden: true},
    E('label', {}, 'Prénom', firstName),
    E('label', {}, 'Nom', lastName)
  );
  const confirmLabel = E('label', {hidden: true}, 'Confirmer le mot de passe', passwordConfirm);
  const inviteLabel = E('label', {hidden: true}, 'Code d’invitation (si reçu)', inviteInput);
  const passWrap = E('label', {}, 'Mot de passe', E('div', {class: 'pass-row'}, password, showPassBtn));

  const msg = E('p', {class: 'auth-message' + (authBannerError ? ' error' : ''), role: 'status'}, authBanner);
  authBanner = '';
  authBannerError = false;

  const resendBtn = E('button', {type: 'button', class: 'secondary', hidden: true}, 'Renvoyer l’e-mail de confirmation');
  const submit = E('button', {type: 'submit', class: 'primary'}, 'Se connecter');
  const title = E('h2', {}, 'Connexion à StudyHub');
  const subtitle = E('p', {class: 'muted'}, 'Accès privé réservé aux étudiant(e)s autorisé(e)s.');

  const tabLogin = E('button', {type: 'button', class: 'active'}, 'Connexion');
  const tabSignup = E('button', {type: 'button'}, 'Inscription');
  const tabForgot = E('button', {type: 'button'}, 'Mot de passe oublié');
  const modeTabs = E('div', {class: 'auth-tabs', role: 'tablist'}, tabLogin, tabSignup, tabForgot);

  function setMode(next) {
    mode = next;
    tabLogin.classList.toggle('active', mode === 'login');
    tabSignup.classList.toggle('active', mode === 'signup');
    tabForgot.classList.toggle('active', mode === 'forgot');

    const isSignup = mode === 'signup';
    const isForgot = mode === 'forgot';
    nameGrid.hidden = !isSignup;
    firstName.required = isSignup;
    lastName.required = isSignup;
    confirmLabel.hidden = !isSignup;
    passwordConfirm.required = isSignup;
    inviteLabel.hidden = !isSignup;
    consentBox.hidden = !isSignup;
    consent.required = isSignup;
    passWrap.hidden = isForgot;
    password.required = !isForgot;
    password.autocomplete = isSignup ? 'new-password' : 'current-password';
    resendBtn.hidden = true;
    msg.className = 'auth-message';
    msg.textContent = '';

    if (mode === 'login') {
      title.textContent = 'Connexion à StudyHub';
      subtitle.textContent = 'Accès privé réservé aux étudiant(e)s autorisé(e)s.';
      submit.textContent = 'Se connecter';
    } else if (mode === 'signup') {
      title.textContent = 'Demander un accès';
      subtitle.textContent = 'Crée ton compte : l’administratrice validera ton accès après confirmation de ton e-mail (ou automatiquement via une invitation valide).';
      submit.textContent = 'Créer mon compte';
    } else {
      title.textContent = 'Mot de passe oublié';
      subtitle.textContent = 'Reçois un lien sécurisé pour définir un nouveau mot de passe.';
      submit.textContent = 'Envoyer le lien de réinitialisation';
    }
  }

  tabLogin.onclick = () => setMode('login');
  tabSignup.onclick = () => setMode('signup');
  tabForgot.onclick = () => setMode('forgot');

  resendBtn.onclick = async () => {
    const mail = email.value.trim();
    if (!mail) { msg.textContent = 'Saisis d’abord ton adresse e-mail.'; return; }
    resendBtn.disabled = true;
    try {
      await request('/auth/v1/resend', {
        method: 'POST',
        body: {type: 'signup', email: mail, options: {emailRedirectTo: redirectUrl()}}
      });
      msg.className = 'auth-message';
      msg.textContent = 'E-mail de confirmation renvoyé. Vérifie ta boîte de réception et tes spams.';
    } catch (err) {
      msg.className = 'auth-message error';
      msg.textContent = 'Impossible de renvoyer : ' + err.message;
    } finally {
      resendBtn.disabled = false;
    }
  };

  const form = E('form', {class: 'auth-form'},
    nameGrid,
    E('label', {}, 'Adresse e-mail', email),
    passWrap,
    confirmLabel,
    inviteLabel,
    consentBox,
    submit,
    resendBtn,
    msg
  );

  form.onsubmit = async (e) => {
    e.preventDefault();
    submit.disabled = true;
    msg.className = 'auth-message';
    msg.textContent = 'Traitement en cours…';
    resendBtn.hidden = true;
    const mail = email.value.trim();

    try {
      if (mode === 'forgot') {
        await request('/auth/v1/recover', {
          method: 'POST',
          body: {email: mail, redirect_to: redirectUrl()}
        });
        msg.textContent = 'Si un compte existe pour cette adresse, un lien de réinitialisation vient d’être envoyé.';
      } else if (mode === 'signup') {
        const fn = firstName.value.trim();
        const ln = lastName.value.trim();
        if (!fn || !ln) throw Error('Indique ton prénom et ton nom.');
        if (password.value !== passwordConfirm.value) throw Error('Les deux mots de passe ne correspondent pas.');
        if (!consent.checked) throw Error('Tu dois accepter l’information de confidentialité.');
        if (inviteInput.value.trim()) setPendingInvite(inviteInput.value.trim());

        const result = await request('/auth/v1/signup', {
          method: 'POST',
          body: {
            email: mail,
            password: password.value,
            options: {emailRedirectTo: redirectUrl()},
            data: {
              first_name: fn,
              last_name: ln,
              full_name: `${fn} ${ln}`.trim(),
              consent_at: new Date().toISOString()
            }
          }
        });
        if (result?.access_token) {
          storeSession(result);
          if (getPendingInvite()) await claimInvitation(getPendingInvite()).catch(() => {});
          await refreshAccountState();
          if (canAccessCourses()) await startSession(true).catch(() => {});
          if (onAuthenticated) await onAuthenticated();
          return;
        }
        msg.textContent = 'Compte créé ! Vérifie ta boîte e-mail pour confirmer ton adresse, puis connecte-toi. Ton accès sera ensuite activé par l’administratrice (ou par ton invitation).';
      } else {
        const sess = await request('/auth/v1/token?grant_type=password', {
          method: 'POST',
          body: {email: mail, password: password.value}
        });
        storeSession(sess);
        if (getPendingInvite()) {
          await claimInvitation(getPendingInvite()).catch(() => {});
        }
        await refreshAccountState();
        if (canAccessCourses()) {
          await startSession(true).catch(() => {});
        }
        if (onAuthenticated) await onAuthenticated();
      }
    } catch (err) {
      msg.className = 'auth-message error';
      const txt = String(err.message || '');
      if (/email not confirmed/i.test(txt)) {
        msg.textContent = 'Adresse e-mail non confirmée. Confirme-la via le lien reçu ou renvoie l’e-mail.';
        resendBtn.hidden = false;
      } else {
        msg.textContent = 'Impossible de continuer : ' + txt;
      }
    } finally {
      password.value = '';
      passwordConfirm.value = '';
      submit.disabled = false;
    }
  };

  if (getPendingInvite()) {
    setMode('signup');
    msg.textContent = 'Une invitation personnelle est prête. Crée ton compte avec l’adresse e-mail invitée ou connecte-toi.';
  }

  root.append(authShell(E('div', {},
    E('p', {class: 'eyebrow'}, 'ESPACE MEMBRE'),
    modeTabs,
    title,
    subtitle,
    form,
    E('div', {class: 'auth-links-row'},
      E('a', {href: '#/privacy', class: 'small'}, 'Politique de confidentialité'),
      E('span', {class: 'small'}, 'Conçu et développé par Sara Hammadou')
    )
  )));
}

export function pendingOrBlockedView(root, onStateUpdated) {
  const st = accountState || {};
  const status = st.status || 'pending';
  const confirmed = Boolean(st.email_confirmed);
  const blocked = status === 'blocked' || status === 'rejected';

  const msg = E('p', {class: 'auth-message', role: 'status'});
  const refreshBtn = E('button', {class: 'primary'}, 'Vérifier mon statut');
  refreshBtn.onclick = async () => {
    refreshBtn.disabled = true;
    msg.textContent = 'Vérification auprès du serveur…';
    try {
      await refreshAccountState();
      if (canAccessCourses()) {
        await startSession(true).catch(() => {});
      }
      if (onStateUpdated) await onStateUpdated();
    } catch (e) {
      msg.textContent = 'Erreur : ' + e.message;
    } finally {
      refreshBtn.disabled = false;
    }
  };

  const inviteCode = E('input', {placeholder: 'Coller un code ou jeton d’invitation', value: getPendingInvite()});
  const inviteBtn = E('button', {type: 'submit', class: 'secondary'}, 'Activer avec cette invitation');
  const inviteForm = (!blocked && confirmed) ? E('form', {class: 'auth-form'},
    E('label', {}, 'Tu as reçu une invitation individuelle ?', inviteCode),
    inviteBtn
  ) : null;

  if (inviteForm) {
    inviteForm.onsubmit = async (e) => {
      e.preventDefault();
      inviteBtn.disabled = true;
      msg.textContent = 'Vérification de l’invitation…';
      try {
        const res = await claimInvitation(inviteCode.value);
        if (res?.claimed) {
          await startSession(true).catch(() => {});
          if (onStateUpdated) await onStateUpdated();
          return;
        }
        msg.className = 'auth-message error';
        msg.textContent = res?.reason || 'Invitation non valide.';
      } catch (err) {
        msg.className = 'auth-message error';
        msg.textContent = err.message;
      } finally {
        inviteBtn.disabled = false;
      }
    };
  }

  let headingText = 'Compte en attente d’autorisation';
  let bodyText = 'Ton inscription est enregistrée. Aucun cours n’est accessible avant la validation manuelle de ton compte par l’administratrice Sara Hammadou.';
  if (!confirmed) {
    headingText = 'Confirmation d’e-mail requise';
    bodyText = 'Clique d’abord sur le lien de confirmation envoyé à ton adresse e-mail, puis actualise ton statut.';
  } else if (status === 'blocked') {
    headingText = 'Accès bloqué ou révoqué';
    bodyText = 'Ton accès à StudyHub Academy a été suspendu par l’administratrice. Contacte Sara Hammadou si besoin.';
  } else if (status === 'rejected') {
    headingText = 'Demande d’accès refusée';
    bodyText = 'Ta demande d’inscription n’a pas été acceptée par l’administratrice.';
  }

  root.append(authShell(E('div', {class: 'stack'},
    E('p', {class: 'eyebrow'}, blocked ? 'ACCÈS BLOQUÉ' : 'VALIDATION REQUISE'),
    E('h2', {}, headingText),
    E('p', {}, bodyText),
    E('div', {class: 'panel status-summary'},
      E('p', {class: 'small'}, `Compte : ${accountName() || st.email || '—'}`),
      E('p', {class: 'small'}, `E-mail : ${st.email || '—'} (${confirmed ? 'vérifié' : 'non vérifié'})`),
      E('p', {class: 'small'}, `Statut serveur : ${statusLabel(status)}`)
    ),
    inviteForm,
    E('div', {class: 'actions'},
      blocked ? null : refreshBtn,
      E('button', {class: 'secondary', onclick: () => signOut()}, 'Se déconnecter')
    ),
    msg,
    E('div', {class: 'auth-links-row'},
      E('a', {href: '#/privacy', class: 'small'}, 'Politique de confidentialité'),
      E('span', {class: 'small'}, 'Conçu et développé par Sara Hammadou')
    )
  )));
}

export function privacyView(root) {
  const days = accountState?.retention_days || 180;
  root.append(
    E('div', {class: 'stack privacy-page'},
      E('a', {href: '#/', class: 'back'}, '← Retour'),
      E('header', {},
        E('p', {class: 'eyebrow'}, 'TRANSPARENCE & RGPD'),
        E('h1', {}, 'Politique de confidentialité'),
        E('p', {class: 'muted'}, 'StudyHub Academy applique une collecte minimale, transparente et sans suivi publicitaire.')
      ),
      E('section', {class: 'panel'},
        E('h2', {}, '1. Responsable et finalité'),
        E('p', {}, 'La plateforme StudyHub Academy est administrée par Sara Hammadou. Les données sont utilisées exclusivement pour autoriser les accès étudiants, sécuriser les contenus de cours et suivre la fréquentation pédagogique.')
      ),
      E('section', {class: 'panel'},
        E('h2', {}, '2. Données strictement collectées'),
        E('ul', {},
          E('li', {}, 'Identité : prénom, nom et adresse e-mail vérifiée.'),
          E('li', {}, 'Sécurité du compte : statut d’autorisation, dates d’inscription, de première et de dernière connexion, nombre de connexions.'),
          E('li', {}, 'Activité pédagogique minimale : dernière activité, durée approximative des sessions (onglet actif) et liste des cours consultés.')
        )
      ),
      E('section', {class: 'panel'},
        E('h2', {}, '3. Données jamais collectées'),
        E('ul', {},
          E('li', {}, 'Aucune géolocalisation GPS ou IP analytique, aucune empreinte numérique de navigateur (fingerprinting).'),
          E('li', {}, 'Aucun cookie publicitaire, aucun traceur tiers, aucune revente de données.'),
          E('li', {}, 'Tes notes de quiz, réponses ouvertes et progression flashcards restent stockées uniquement sur ton propre appareil (localStorage isolé par compte).')
        )
      ),
      E('section', {class: 'panel'},
        E('h2', {}, '4. Durée de conservation et droits'),
        E('p', {}, `Les journaux détaillés de sessions et d’activité quotidienne sont conservés pour une durée configurable par l’administratrice (actuellement ${days} jours), puis purgés.`),
        E('p', {}, 'Tu disposes d’un droit d’accès, de rectification, d’opposition et de suppression de ton compte auprès de l’administratrice Sara Hammadou.')
      ),
      E('p', {class: 'small muted'}, 'Conçu et développé par Sara Hammadou · StudyHub Academy')
    )
  );
}

function renderBarChart(title, items, emptyText) {
  const max = Math.max(1, ...items.map(i => i.value));
  if (!items.length || items.every(i => i.value === 0)) {
    return E('section', {class: 'panel chart-card'},
      E('h3', {}, title),
      E('p', {class: 'empty'}, emptyText)
    );
  }
  const svgNS = 'http://www.w3.org/2000/svg';
  const w = 520, h = 175, padL = 24, padR = 12, padT = 18, padB = 34;
  const chartW = w - padL - padR;
  const chartH = h - padT - padB;
  const step = chartW / items.length;
  const barW = Math.max(10, Math.min(24, step * 0.62));

  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('class', 'svg-chart');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', title);

  items.forEach((item, idx) => {
    const val = item.value;
    const bh = Math.round((val / max) * chartH);
    const x = padL + idx * step + (step - barW) / 2;
    const y = padT + chartH - bh;

    const rect = document.createElementNS(svgNS, 'rect');
    rect.setAttribute('x', String(x));
    rect.setAttribute('y', String(y));
    rect.setAttribute('width', String(barW));
    rect.setAttribute('height', String(Math.max(2, bh)));
    rect.setAttribute('rx', '4');
    rect.setAttribute('class', 'chart-bar');

    const tip = document.createElementNS(svgNS, 'title');
    tip.textContent = `${item.label} : ${val}`;
    rect.appendChild(tip);
    svg.appendChild(rect);

    if (val > 0) {
      const valTxt = document.createElementNS(svgNS, 'text');
      valTxt.setAttribute('x', String(x + barW / 2));
      valTxt.setAttribute('y', String(Math.max(12, y - 4)));
      valTxt.setAttribute('text-anchor', 'middle');
      valTxt.setAttribute('class', 'chart-val');
      valTxt.textContent = String(val);
      svg.appendChild(valTxt);
    }

    if (idx % 2 === 0 || items.length <= 8) {
      const lbl = document.createElementNS(svgNS, 'text');
      lbl.setAttribute('x', String(x + barW / 2));
      lbl.setAttribute('y', String(h - 10));
      lbl.setAttribute('text-anchor', 'middle');
      lbl.setAttribute('class', 'chart-lbl');
      lbl.textContent = item.shortLabel;
      svg.appendChild(lbl);
    }
  });

  return E('section', {class: 'panel chart-card'},
    E('h3', {}, title),
    svg
  );
}

function renderDistributionChart(title, rows, emptyText) {
  const total = rows.reduce((a, r) => a + r.value, 0);
  if (!rows.length || total === 0) {
    return E('section', {class: 'panel chart-card'},
      E('h3', {}, title),
      E('p', {class: 'empty'}, emptyText)
    );
  }
  const max = Math.max(1, ...rows.map(r => r.value));
  return E('section', {class: 'panel chart-card'},
    E('h3', {}, title),
    E('div', {class: 'hbar-list'},
      rows.map(r => E('div', {class: 'hbar-row'},
        E('div', {class: 'row-between'},
          E('span', {class: 'small'}, r.label),
          E('strong', {class: 'small'}, r.display || String(r.value))
        ),
        E('div', {class: 'progress'},
          E('span', {style: `width:${Math.round((r.value / max) * 100)}%`})
        )
      ))
    )
  );
}

export async function adminView(root) {
  if (!configured) {
    root.append(
      E('header', {},
        E('p', {class: 'eyebrow'}, 'ADMINISTRATION · MODE LOCAL'),
        E('h1', {}, 'Espace Administratrice'),
        E('p', {class: 'muted'}, 'Le tableau de bord administratrice nécessite la connexion Supabase configurée. En mode développement local, aucune statistique fictive n’est générée.')
      ),
      E('section', {class: 'panel'},
        E('p', {}, 'Consulte CONFIGURATION_SUPABASE.md pour activer l’authentification, le contrôle d’accès RLS et le suivi réel.')
      )
    );
    return;
  }

  const refreshBtn = E('button', {class: 'secondary'}, 'Actualiser');
  const exportBtn = E('button', {class: 'primary', disabled: true}, 'Exporter CSV');
  const feedback = E('p', {class: 'auth-message', role: 'status'});
  const content = E('div', {class: 'stack'});

  root.append(
    E('header', {class: 'row-between'},
      E('div', {},
        E('p', {class: 'eyebrow'}, 'ADMINISTRATION · SARA HAMMADOU'),
        E('h1', {}, 'Tableau de bord administratrice'),
        E('p', {class: 'muted'}, 'Données réelles des comptes, validations, invitations à usage unique et activité pédagogique transparente.')
      ),
      E('div', {class: 'actions'}, refreshBtn, exportBtn)
    ),
    feedback,
    content
  );

  const fmtDate = (v) => v ? new Date(v).toLocaleString('fr-FR', {dateStyle: 'short', timeStyle: 'short'}) : '—';
  let latestUsers = [];

  exportBtn.onclick = () => {
    if (!latestUsers.length) return;
    const csv = buildAdminCsv(latestUsers);
    const url = URL.createObjectURL(new Blob([csv], {type: 'text/csv;charset=utf-8'}));
    const a = document.createElement('a');
    a.href = url;
    a.download = `studyhub-membres-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  async function update() {
    refreshBtn.disabled = true;
    exportBtn.disabled = true;
    content.replaceChildren(E('p', {role: 'status'}, 'Chargement sécurisé des données réelles…'));
    try {
      if (!accountId()) throw Error('Connecte-toi avec le compte administratrice.');
      const [dash, invitations] = await Promise.all([
        rpc('studyhub_admin_dashboard'),
        rpc('studyhub_admin_list_invitations')
      ]);

      const m = dash.metrics || {};
      const users = Array.isArray(dash.users) ? dash.users : [];
      latestUsers = users;
      exportBtn.disabled = users.length === 0;

      const kpi = (val, label) => E('div', {class: 'metric'}, E('strong', {}, val), E('span', {}, label));
      const kpiGrid = E('div', {class: 'metric-grid admin-kpis'},
        kpi(m.total_users ?? 0, 'Total inscrits'),
        kpi(m.pending_users ?? 0, 'Demandes en attente'),
        kpi(m.approved_users ?? 0, 'Comptes autorisés'),
        kpi((m.blocked_users ?? 0) + (m.rejected_users ?? 0), 'Bloqués / Refusés'),
        kpi(m.active_day ?? 0, 'Actifs (24 h)'),
        kpi(m.active_week ?? 0, 'Actifs (7 jours)'),
        kpi(m.active_month ?? 0, 'Actifs (30 jours)'),
        kpi(m.avg_session_seconds ? formatDuration(m.avg_session_seconds) : '—', 'Durée moy. cumulée')
      );

      const dailyItems = (dash.daily_series || []).map(d => ({
        label: d.date,
        shortLabel: String(d.date).slice(5),
        value: Number(d.active_users) || 0
      }));
      const courseItems = (dash.course_popularity || []).slice(0, 8).map(c => ({
        label: c.course_title || c.course_id,
        value: Number(c.unique_students) || 0,
        display: `${c.unique_students} étudiant(s) · ${c.total_views} vue(s)`
      }));
      const statusItems = [
        {label: 'Autorisés', value: Number(m.approved_users) || 0},
        {label: 'En attente', value: Number(m.pending_users) || 0},
        {label: 'Bloqués', value: Number(m.blocked_users) || 0},
        {label: 'Refusés', value: Number(m.rejected_users) || 0}
      ];

      const chartsGrid = E('div', {class: 'chart-grid'},
        renderBarChart('Activité réelle sur 14 jours (utilisateurs actifs / jour)', dailyItems, 'Aucune activité enregistrée sur les 14 derniers jours.'),
        renderDistributionChart('Répartition des comptes & Cours consultés', courseItems.length ? courseItems : statusItems, 'Aucune donnée enregistrée.')
      );

      // Liste des membres avec recherche et filtres
      const search = E('input', {type: 'search', placeholder: 'Rechercher nom, prénom ou e-mail…', 'aria-label': 'Rechercher un membre'});
      const statusFilter = E('select', {'aria-label': 'Filtrer par statut'},
        E('option', {value: 'all'}, 'Tous les statuts'),
        E('option', {value: 'pending'}, 'En attente uniquement'),
        E('option', {value: 'approved'}, 'Autorisés uniquement'),
        E('option', {value: 'blocked'}, 'Bloqués / Révoqués'),
        E('option', {value: 'rejected'}, 'Refusés'),
        E('option', {value: 'unconfirmed'}, 'E-mail non vérifié')
      );
      const countLabel = E('span', {class: 'small'});
      const list = E('div', {class: 'member-list'});

      async function changeStatus(u, nextStatus) {
        if ((nextStatus === 'blocked' || nextStatus === 'rejected') && !confirm(`Confirmer le passage du compte ${u.email} au statut « ${statusLabel(nextStatus)} » ?`)) {
          return;
        }
        feedback.textContent = 'Mise à jour du statut…';
        try {
          await rpc('studyhub_admin_set_status', {p_user_id: u.user_id, p_status: nextStatus, p_note: ''});
          feedback.textContent = `Statut de ${u.email} mis à jour : ${statusLabel(nextStatus)}.`;
          await update();
        } catch (err) {
          feedback.textContent = 'Erreur : ' + err.message;
        }
      }

      function renderMembers() {
        const q = search.value.trim().toLowerCase();
        const f = statusFilter.value;
        const filtered = users.filter(u => {
          const textMatch = !q || `${u.first_name} ${u.last_name} ${u.email}`.toLowerCase().includes(q);
          if (!textMatch) return false;
          if (f === 'all') return true;
          if (f === 'unconfirmed') return !u.email_confirmed;
          return u.status === f;
        });
        countLabel.textContent = `${filtered.length} / ${users.length} compte(s)`;

        list.replaceChildren(...filtered.map(u => {
          const full = `${u.first_name || ''} ${u.last_name || ''}`.trim() || 'Nom non renseigné';
          const initial = (u.first_name || u.last_name || u.email || '?').slice(0, 1).toUpperCase();
          const statusCls = u.status === 'approved' ? 'p1' : u.status === 'pending' ? 'p2' : 'p3';
          const viewed = Array.isArray(u.courses_viewed) ? u.courses_viewed : [];

          const actionBtns = u.is_admin
            ? [E('span', {class: 'priority p1'}, 'Administratrice')]
            : [
                u.status !== 'approved' ? E('button', {class: 'primary btn-sm', onclick: () => changeStatus(u, 'approved')}, 'Accepter') : null,
                u.status === 'pending' ? E('button', {class: 'secondary btn-sm', onclick: () => changeStatus(u, 'rejected')}, 'Refuser') : null,
                u.status !== 'blocked' ? E('button', {class: 'danger-btn btn-sm', onclick: () => changeStatus(u, 'blocked')}, u.status === 'approved' ? 'Révoquer / Bloquer' : 'Bloquer') : null
              ].filter(Boolean);

          return E('article', {class: 'admin-member-card'},
            E('div', {class: 'row-between'},
              E('div', {class: 'member-id'},
                E('div', {class: 'member-avatar'}, initial),
                E('div', {},
                  E('strong', {}, full),
                  E('div', {class: 'small'}, u.email || '—')
                )
              ),
              E('div', {class: 'actions'},
                E('span', {class: 'priority ' + (u.email_confirmed ? 'p1' : 'p2')}, u.email_confirmed ? 'E-mail vérifié' : 'E-mail non vérifié'),
                E('span', {class: 'priority ' + statusCls}, statusLabel(u.status))
              )
            ),
            E('div', {class: 'member-meta-grid'},
              E('div', {}, E('span', {class: 'small'}, 'Inscrit le'), E('strong', {}, fmtDate(u.created_at))),
              E('div', {}, E('span', {class: 'small'}, '1re connexion'), E('strong', {}, fmtDate(u.first_login_at))),
              E('div', {}, E('span', {class: 'small'}, 'Dernière connexion'), E('strong', {}, fmtDate(u.last_login_at))),
              E('div', {}, E('span', {class: 'small'}, 'Connexions'), E('strong', {}, String(u.login_count ?? 0))),
              E('div', {}, E('span', {class: 'small'}, 'Dernière activité'), E('strong', {}, fmtDate(u.last_seen_at))),
              E('div', {}, E('span', {class: 'small'}, 'Durée sessions'), E('strong', {}, `${formatDuration(u.total_session_seconds)} (dernière : ${formatDuration(u.last_session_seconds)})`))
            ),
            E('div', {class: 'member-courses'},
              E('span', {class: 'small'}, 'Cours consultés : '),
              viewed.length
                ? viewed.map(c => E('span', {class: 'course-chip'}, `${c.course_title} (${c.view_count})`))
                : E('span', {class: 'small muted'}, 'Aucun cours consulté')
            ),
            E('div', {class: 'actions'}, actionBtns)
          );
        }));
        if (!list.children.length) {
          list.append(E('p', {class: 'empty'}, 'Aucun membre ne correspond aux critères.'));
        }
      }

      search.oninput = renderMembers;
      statusFilter.onchange = renderMembers;
      renderMembers();

      // Invitations individuelles à usage unique
      const invEmail = E('input', {type: 'email', required: true, placeholder: 'etudiant@email.com'});
      const invDays = E('select', {},
        E('option', {value: '7'}, 'Valide 7 jours'),
        E('option', {value: '14', selected: true}, 'Valide 14 jours'),
        E('option', {value: '30'}, 'Valide 30 jours')
      );
      const invNote = E('input', {maxlength: 120, placeholder: 'Note facultative (ex. Groupe M2)'});
      const invCreateBtn = E('button', {type: 'submit', class: 'primary'}, 'Créer une invitation');
      const invCreatedBox = E('div', {class: 'feedback right', hidden: true});
      const invForm = E('form', {class: 'invite-form'},
        E('div', {class: 'filters'},
          E('label', {}, 'E-mail de l’étudiant(e)', invEmail),
          E('label', {}, 'Validité', invDays),
          E('label', {}, 'Note', invNote)
        ),
        invCreateBtn
      );

      invForm.onsubmit = async (e) => {
        e.preventDefault();
        invCreateBtn.disabled = true;
        try {
          const created = await rpc('studyhub_admin_create_invitation', {
            p_email: invEmail.value.trim(),
            p_days: Number(invDays.value),
            p_note: invNote.value.trim()
          });
          const inviteUrl = `${location.origin}${location.pathname}?invite=${encodeURIComponent(created.token)}#/`;
          const copyBtn = E('button', {type: 'button', class: 'secondary'}, 'Copier le lien');
          copyBtn.onclick = async () => {
            try { await navigator.clipboard.writeText(inviteUrl); copyBtn.textContent = 'Lien copié !'; } catch { copyBtn.textContent = 'Copie manuelle ci-dessus'; }
          };
          invCreatedBox.hidden = false;
          invCreatedBox.replaceChildren(
            E('strong', {}, `Invitation à usage unique créée pour ${created.email}`),
            E('p', {class: 'small'}, 'Lien personnel à transmettre (valable une seule fois pour cette adresse e-mail) :'),
            E('code', {}, inviteUrl),
            E('div', {class: 'actions'}, copyBtn)
          );
          invEmail.value = '';
          invNote.value = '';
          const refreshedInv = await rpc('studyhub_admin_list_invitations');
          renderInvitations(refreshedInv);
        } catch (err) {
          feedback.textContent = 'Invitation impossible : ' + err.message;
        } finally {
          invCreateBtn.disabled = false;
        }
      };

      const invList = E('div', {class: 'stack'});
      function renderInvitations(rows) {
        if (!Array.isArray(rows) || !rows.length) {
          invList.replaceChildren(E('p', {class: 'empty'}, 'Aucune invitation créée pour le moment.'));
          return;
        }
        invList.replaceChildren(...rows.map(inv => {
          const expired = !inv.used_at && !inv.revoked_at && Date.parse(inv.expires_at) <= Date.now();
          const label = inv.used_at ? 'Utilisée' : inv.revoked_at ? 'Révoquée' : expired ? 'Expirée' : 'Active';
          const cls = inv.used_at ? 'p1' : (inv.revoked_at || expired) ? 'p3' : 'p2';
          const active = !inv.used_at && !inv.revoked_at && !expired;
          return E('article', {class: 'invite-row'},
            E('div', {},
              E('strong', {}, inv.email),
              E('div', {class: 'small'}, `Créée : ${fmtDate(inv.created_at)} · Expire : ${fmtDate(inv.expires_at)}${inv.note ? ' · ' + inv.note : ''}`)
            ),
            E('div', {class: 'actions'},
              E('span', {class: 'priority ' + cls}, label),
              active ? E('button', {
                class: 'danger-btn btn-sm',
                onclick: async () => {
                  await rpc('studyhub_admin_revoke_invitation', {p_invitation_id: inv.id});
                  await update();
                }
              }, 'Révoquer') : null
            )
          );
        }));
      }
      renderInvitations(invitations);

      // Paramètres de confidentialité & durée de conservation
      const retInput = E('input', {type: 'number', min: 7, max: 3650, value: dash.retention_days || 180, 'aria-label': 'Durée de conservation en jours'});
      const retSave = E('button', {class: 'secondary'}, 'Enregistrer la durée');
      const retPurge = E('button', {class: 'danger-btn'}, 'Purger les journaux expirés');
      retSave.onclick = async () => {
        retSave.disabled = true;
        try {
          const res = await rpc('studyhub_admin_update_retention', {p_retention_days: Number(retInput.value)});
          feedback.textContent = `Durée de conservation mise à jour : ${res.retention_days} jours.`;
        } catch (err) {
          feedback.textContent = 'Erreur : ' + err.message;
        } finally {
          retSave.disabled = false;
        }
      };
      retPurge.onclick = async () => {
        if (!confirm('Supprimer définitivement les sessions et activités quotidiennes antérieures à la durée de conservation ?')) return;
        retPurge.disabled = true;
        try {
          const res = await rpc('studyhub_admin_purge_activity');
          feedback.textContent = `Purge effectuée (${res.retention_days} j) : ${res.purged_sessions} session(s) et ${res.purged_daily} jour(s) supprimés.`;
          await update();
        } catch (err) {
          feedback.textContent = 'Erreur purge : ' + err.message;
        } finally {
          retPurge.disabled = false;
        }
      };

      content.replaceChildren(
        kpiGrid,
        chartsGrid,
        E('section', {class: 'panel'},
          E('div', {class: 'row-between'},
            E('h2', {}, 'Demandes d’accès et membres'),
            countLabel
          ),
          E('div', {class: 'filters'},
            E('label', {}, 'Recherche', search),
            E('label', {}, 'Statut', statusFilter)
          ),
          list
        ),
        E('section', {class: 'panel'},
          E('h2', {}, 'Invitations individuelles à usage unique'),
          E('p', {class: 'muted'}, 'Génère un lien personnel lié à une adresse e-mail. À l’inscription (après confirmation e-mail), le compte est automatiquement autorisé.'),
          invForm,
          invCreatedBox,
          invList
        ),
        E('section', {class: 'panel'},
          E('h2', {}, 'Confidentialité et conservation des journaux'),
          E('p', {class: 'muted'}, 'Configure la durée maximale de conservation des sessions et activités quotidiennes (entre 7 et 3650 jours).'),
          E('div', {class: 'actions'},
            E('label', {class: 'inline-field'}, 'Durée (jours)', retInput),
            retSave,
            retPurge
          )
        )
      );
    } catch (e) {
      content.replaceChildren(E('p', {class: 'feedback wrong', role: 'alert'}, 'Administration indisponible : ' + e.message));
    } finally {
      refreshBtn.disabled = false;
    }
  }

  refreshBtn.onclick = update;
  await update();
}
