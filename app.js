'use strict';
// Everything shown comes from users, so it is only ever inserted as text (never as HTML).
const db = window.supabase.createClient(window.HOMEY.url, window.HOMEY.key, {
  auth: { storage: window.sessionStorage }, // closing the tab signs out
});
const $ = (id) => document.getElementById(id);
const IDLE_MS = 20 * 60 * 1000;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}
const money = (n) => `${Number(n || 0).toLocaleString('fr-FR')} DA`;
const date = (s) => new Date(s).toLocaleDateString('fr-FR');
const stars = (avg, count) => (count ? `★ ${Number(avg).toFixed(1)} (${count})` : 'Nouveau');

function say(text, isError) {
  $('status').textContent = text;
  $('status').className = isError ? 'error' : '';
}
async function call(promise) {
  const { data, error } = await promise;
  if (error) throw new Error(error.message);
  return data;
}

/** A button that asks for confirmation (when given a question), runs the action, then reloads. */
function action(label, run, { confirm, danger, ghost } = {}) {
  const b = el('button', { type: 'button', textContent: label, className: danger ? 'danger' : ghost ? 'ghost' : '' });
  b.addEventListener('click', async () => {
    if (confirm && !window.confirm(confirm)) return;
    b.disabled = true;
    try {
      await run();
      await show(current);
      say('Enregistré.');
    } catch (e) {
      b.disabled = false;
      say(`Échec : ${e.message}`, true);
    }
  });
  return b;
}

function table(headers, rows, empty = 'Rien à afficher.') {
  if (!rows.length) return el('div', { className: 'table' }, el('div', { className: 'empty', textContent: empty }));
  return el('div', { className: 'table' }, el('table', {},
    el('thead', {}, el('tr', {}, ...headers.map((h) => el('th', { textContent: h })))),
    el('tbody', {}, ...rows.map((cells) => el('tr', {}, ...cells.map((c) => el('td', {}, c ?? '—')))))));
}
const buttons = (...b) => el('div', { className: 'row' }, ...b);
const card = (label, value) => el('div', { className: 'card' }, el('b', { textContent: String(value) }), el('span', { textContent: label }));
const block = (id, name, blocked) =>
  blocked
    ? action('Débloquer', () => call(db.rpc('admin_set_blocked', { p_user_id: id, p_blocked: false })), { ghost: true })
    : action('Bloquer', () => call(db.rpc('admin_set_blocked', { p_user_id: id, p_blocked: true })), { danger: true, confirm: `Bloquer ${name} ?` });

const views = {
  async 'Tableau de bord'() {
    const days = Number(sessionStorage.getItem('days') || 30);
    const o = await call(db.rpc('admin_overview', { p_days: days }));
    const select = el('select', { ariaLabel: 'Période' }, ...[1, 7, 30, 90, 365].map((d) => el('option', { value: d, textContent: d === 1 ? 'Dernières 24 h' : `${d} derniers jours`, selected: d === days })));
    select.addEventListener('change', () => { sessionStorage.setItem('days', select.value); show(current); });
    const k = o.kpis;
    const p = o.people;
    const top = Math.max(1, ...o.daily.map((d) => d.orders));
    return [
      el('div', { className: 'form' }, select),
      el('h2', { textContent: 'Activité' }),
      el('div', { className: 'cards' },
        card('Ventes livrées', money(k.sales)), card('Commandes', k.orders), card('Livrées', k.delivered),
        card('Annulées ou refusées', k.cancelled), card('Taux de réussite', k.orders ? `${Math.round((100 * k.delivered) / k.orders)} %` : '—'),
        card('Panier moyen', money(k.avg_basket)), card('Frais de livraison', money(k.delivery_fees)), card('Clients acheteurs', k.buyers)),
      el('h2', { textContent: 'Communauté' }),
      el('div', { className: 'cards' },
        card('Comptes', p.users), card('Nouveaux comptes', p.new_users), card('Cuisines validées', p.cooks_approved),
        card('Cuisines à valider', p.cooks_pending), card('Livreurs validés', p.drivers_approved), card('Livreurs à valider', p.drivers_pending),
        card('Comptes bloqués', p.blocked), card('Signalements ouverts', p.open_reports)),
      el('h2', { textContent: 'Commandes par jour' }),
      table(['Jour', 'Commandes', '', 'Ventes'], o.daily.map((d) => [date(d.day), String(d.orders), el('progress', { max: top, value: d.orders }), money(d.sales)])),
    ];
  },

  async 'Validations'() {
    const q = await call(db.rpc('admin_pending'));
    const deny = (id, name) => action('Refuser', () => call(db.rpc('admin_deny', { p_user_id: id })), { danger: true, confirm: `Refuser la demande de ${name} ? Le compte redevient client.` });
    return [
      el('h2', { textContent: `Cuisines à valider (${q.cooks.length})` }),
      table(['Cuisine', 'Responsable', 'Téléphone', 'Lieu', 'Demande', ''], q.cooks.map((c) => [
        c.kitchen_name, c.full_name, c.phone, `${c.commune}, ${c.wilaya}`, date(c.created_at),
        buttons(action('Approuver', () => call(db.rpc('admin_set_cook_verified', { p_cook_id: c.id, p_verified: true }))), deny(c.id, c.kitchen_name))])),
      el('h2', { textContent: `Livreurs à valider (${q.drivers.length})` }),
      table(['Nom', 'Téléphone', 'Wilaya', ''], q.drivers.map((d) => [
        d.full_name, d.phone, d.wilaya,
        buttons(action('Approuver', () => call(db.rpc('admin_set_driver_verified', { p_user_id: d.id, p_verified: true }))), deny(d.id, d.full_name || 'ce livreur'))])),
    ];
  },

  async 'Notes'() {
    const o = await call(db.rpc('admin_overview', { p_days: 30 }));
    return [
      el('h2', { textContent: 'Cuisines' }),
      table(['Cuisine', 'Wilaya', 'Note', 'Commandes', 'État', ''], o.cooks.map((c) => [
        c.kitchen_name, c.wilaya, stars(c.avg_rating, c.ratings_count), String(c.orders_count),
        c.is_blocked ? 'Bloquée' : c.verified ? 'Validée' : 'En attente',
        buttons(
          c.verified ? action('Suspendre', () => call(db.rpc('admin_set_cook_verified', { p_cook_id: c.id, p_verified: false })), { ghost: true, confirm: `Suspendre ${c.kitchen_name} ?` }) : null,
          block(c.id, c.kitchen_name, c.is_blocked))])),
      el('h2', { textContent: 'Livreurs' }),
      table(['Nom', 'Wilaya', 'Note', 'État', ''], o.drivers.map((d) => [
        d.full_name, d.wilaya, stars(d.avg_rating, d.ratings_count),
        d.is_blocked ? 'Bloqué' : d.verified ? 'Validé' : 'En attente', buttons(block(d.id, d.full_name || 'ce livreur', d.is_blocked))])),
    ];
  },

  async 'Utilisateurs'() {
    const search = sessionStorage.getItem('search') || '';
    const input = el('input', { type: 'search', value: search, placeholder: 'Nom, e-mail, téléphone, wilaya… puis Entrée', ariaLabel: 'Recherche' });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { sessionStorage.setItem('search', input.value); show(current); } });
    const users = await call(db.rpc('admin_users', { p_search: search }));
    return [
      el('div', { className: 'form' }, input),
      el('h2', { textContent: `Utilisateurs (${users.length})` }),
      table(['Nom', 'E-mail', 'Téléphone', 'Rôle', 'Wilaya', 'Livrées / annulées', 'Inscrit le', ''], users.map((u) => [
        u.full_name, u.email, u.phone, u.role, u.wilaya, `${u.completed_orders} / ${u.cancel_count}`, date(u.created_at),
        u.role === 'admin'
          ? buttons(u.id === myId ? 'Vous' : action('Retirer admin', () => call(db.rpc('admin_set_admin', { p_user_id: u.id, p_admin: false })), { ghost: true, confirm: `Retirer les droits de ${u.email} ?` }))
          : buttons(block(u.id, u.full_name || u.email, u.is_blocked), action('Nouveau mot de passe', async () => {
            const password = await call(db.rpc('admin_reset_password', { p_user_id: u.id }));
            window.prompt(`Mot de passe temporaire de ${u.email}. Copiez-le maintenant : il ne sera plus affiché.`, password);
          }, { ghost: true, confirm: `Avez-vous VÉRIFIÉ que c’est bien cette personne (appel au ${u.phone || 'numéro du compte'}) ? Son ancien mot de passe sera remplacé et tous ses appareils déconnectés.` }), action('Rendre admin', () => call(db.rpc('admin_set_admin', { p_user_id: u.id, p_admin: true })), { ghost: true, confirm: `Donner TOUS les droits d’administration à ${u.email} ?` }))])),
    ];
  },

  async 'Signalements'() {
    const q = await call(db.rpc('admin_pending'));
    const moderate = (r, status) => call(db.rpc('admin_moderate', { p_target_type: r.target_type, p_target_id: r.target_id, p_status: status, p_report_id: r.id }));
    const person = (r) => ['user', 'cook'].includes(r.target_type);
    return [
      el('h2', { textContent: `Signalements ouverts (${q.reports.length})` }),
      table(['Type', 'Motif', 'Date', ''], q.reports.map((r) => [
        r.target_type, r.reason, date(r.created_at),
        r.target_type === 'message'
          ? buttons(
              action('Traité', () => call(db.rpc('admin_close_report', { p_report_id: r.id, p_actioned: true }))),
              action('Ignorer', () => call(db.rpc('admin_close_report', { p_report_id: r.id, p_actioned: false })), { ghost: true }))
          : person(r)
          ? buttons(
              action('Bloquer le compte', async () => { await call(db.rpc('admin_set_blocked', { p_user_id: r.target_id, p_blocked: true })); await call(db.rpc('admin_close_report', { p_report_id: r.id, p_actioned: true })); }, { danger: true, confirm: 'Bloquer ce compte ?' }),
              action('Ignorer', () => call(db.rpc('admin_close_report', { p_report_id: r.id, p_actioned: false })), { ghost: true }))
          : buttons(
              action('Retirer le contenu', () => moderate(r, 'removed'), { danger: true, confirm: 'Retirer ce contenu ?' }),
              action('Garder', () => moderate(r, 'published'), { ghost: true }))])),
    ];
  },

  async 'Commandes'() {
    const status = sessionStorage.getItem('status') || '';
    const names = { '': 'Toutes', pending: 'En attente', accepted: 'Acceptées', preparing: 'En préparation', ready: 'Prêtes', picked_up: 'En route', delivered: 'Livrées', cancelled: 'Annulées', rejected: 'Refusées' };
    const select = el('select', { ariaLabel: 'État' }, ...Object.entries(names).map(([v, n]) => el('option', { value: v, textContent: n, selected: v === status })));
    select.addEventListener('change', () => { sessionStorage.setItem('status', select.value); show(current); });
    const orders = await call(db.rpc('admin_orders', { p_status: status || null }));
    const open = ['pending', 'accepted', 'preparing', 'ready', 'picked_up'];
    return [
      el('div', { className: 'form' }, select),
      el('h2', { textContent: `Commandes (${orders.length})` }),
      table(['N°', 'État', 'Client', 'Téléphone', 'Cuisine', 'Livreur', 'Livraison', 'Total', 'Date', ''], orders.map((o) => [
        o.short_code, names[o.status] || o.status, o.customer, o.customer_phone, o.kitchen, o.driver, money(o.delivery_fee), money(o.total), date(o.created_at),
        open.includes(o.status) ? action('Annuler', () => call(db.rpc('admin_cancel_order', { p_order_id: o.id })), { danger: true, confirm: `Annuler la commande ${o.short_code} ? Le client, la cuisine et le livreur seront prévenus.` }) : null])),
    ];
  },

  async 'Notifications'() {
    const users = await call(db.rpc('admin_users', { p_limit: 500 }));
    const audience = el('select', {}, ...[['all', 'Tout le monde'], ['customer', 'Clients'], ['cook', 'Cuisinières'], ['driver', 'Livreurs'], ['user', 'Une seule personne']].map(([value, textContent]) => el('option', { value, textContent })));
    const person = el('select', {}, ...users.map((u) => el('option', { value: u.id, textContent: `${u.full_name || 'Sans nom'} · ${u.email}` })));
    const personLabel = el('label', { hidden: true }, 'Personne', person);
    audience.addEventListener('change', () => { personLabel.hidden = audience.value !== 'user'; });
    const wilaya = el('input', { maxLength: 40 });
    const title = el('input', { maxLength: 80 });
    const body = el('input', { maxLength: 400 });
    return [
      el('h2', { textContent: 'Envoyer une notification' }),
      el('p', { textContent: 'Elle apparaît dans l’application, et en alerte tant que l’application est ouverte.' }),
      el('div', { className: 'form' },
        el('label', {}, 'Destinataires', audience), personLabel,
        el('label', {}, 'Wilaya (vide = toutes)', wilaya),
        el('label', {}, 'Titre', title),
        el('label', {}, 'Message', body),
        action('Envoyer', async () => {
          const n = await call(db.rpc('admin_notify', { p_title: title.value, p_body: body.value, p_audience: audience.value, p_wilaya: wilaya.value || null, p_user_id: audience.value === 'user' ? person.value : null }));
          window.alert(`Notification envoyée à ${n} compte(s).`);
        }, { confirm: 'Envoyer cette notification ?' })),
    ];
  },

  async 'Contenus'() {
    const kind = sessionStorage.getItem('kind') || 'dish';
    const select = el('select', { ariaLabel: 'Type' }, ...[['dish', 'Plats'], ['review', 'Avis'], ['story', 'Stories'], ['video', 'Vidéos']].map(([value, textContent]) => el('option', { value, textContent, selected: value === kind })));
    select.addEventListener('change', () => { sessionStorage.setItem('kind', select.value); show(current); });
    const rows = await call(db.rpc('admin_content', { p_kind: kind }));
    const set = (id, status) => call(db.rpc('admin_moderate', { p_target_type: kind, p_target_id: id, p_status: status }));
    return [
      el('div', { className: 'form' }, select),
      table(['Cuisine', 'Contenu', 'Visible', 'Date', ''], rows.map((r) => [
        r.kitchen, r.label, r.visible ? 'Oui' : 'Non', date(r.created_at),
        r.visible ? action('Retirer', () => set(r.id, 'removed'), { danger: true, confirm: 'Retirer ce contenu ?' }) : action('Remettre', () => set(r.id, 'published'), { ghost: true })])),
    ];
  },

  async 'Codes promo'() {
    const promos = await call(db.rpc('admin_promos'));
    const code = el('input', { maxLength: 20, placeholder: 'BIENVENUE' });
    const kind = el('select', {}, el('option', { value: 'percent', textContent: 'Pourcentage' }), el('option', { value: 'fixed', textContent: 'Montant fixe (DA)' }));
    const value = el('input', { type: 'number', min: 1, value: 10 });
    const min = el('input', { type: 'number', min: 0, value: 0 });
    const max = el('input', { type: 'number', min: 1 });
    const ends = el('input', { type: 'date' });
    const save = (p) => call(db.rpc('admin_save_promo', p));
    const asArgs = (p, active) => ({ p_code: p.code, p_kind: p.kind, p_value: p.value, p_min_subtotal: p.min_subtotal, p_max_uses: p.max_uses, p_ends_at: p.ends_at, p_active: active });
    return [
      el('h2', { textContent: 'Codes existants' }),
      table(['Code', 'Remise', 'Minimum', 'Utilisations', 'Fin', 'Actif', ''], promos.map((p) => [
        p.code, p.kind === 'percent' ? `${p.value} %` : money(p.value), money(p.min_subtotal), `${p.uses}${p.max_uses ? ` / ${p.max_uses}` : ''}`,
        p.ends_at ? date(p.ends_at) : 'Sans fin', p.active ? 'Oui' : 'Non',
        action(p.active ? 'Désactiver' : 'Activer', () => save(asArgs(p, !p.active)), { ghost: true })])),
      el('h2', { textContent: 'Nouveau code' }),
      el('div', { className: 'form' },
        el('label', {}, 'Code (lettres et chiffres)', code), el('label', {}, 'Type', kind), el('label', {}, 'Valeur', value),
        el('label', {}, 'Commande minimum (DA)', min), el('label', {}, 'Nombre d’utilisations (vide = illimité)', max),
        el('label', {}, 'Valable jusqu’au (vide = toujours)', ends),
        action('Enregistrer le code', () => save({ p_code: code.value, p_kind: kind.value, p_value: Number(value.value), p_min_subtotal: Number(min.value) || 0, p_max_uses: Number(max.value) || null, p_ends_at: ends.value ? `${ends.value}T23:59:59` : null, p_active: true }))),
    ];
  },

  async 'Journal'() {
    const rows = await call(db.rpc('admin_audit'));
    return [
      el('h2', { textContent: 'Dernières actions sensibles' }),
      table(['Date', 'Par', 'Concerne', 'Élément', 'Changement'], rows.map((r) => [
        new Date(r.at).toLocaleString('fr-FR'), r.actor || 'Système', r.subject, r.table_name,
        Object.entries(r.changes).map(([k, [a, b]]) => `${k} : ${a} → ${b}`).join(', ')])),
    ];
  },

  async 'Abonnements'() {
    const d = await call(db.rpc('admin_subscriptions'));
    const support = el('input', { maxLength: 100, value: await call(db.rpc('support_contact')), placeholder: 'WhatsApp 0550…, ou e-mail' });
    const s = d.settings;
    const price = el('input', { type: 'number', min: 1, value: s.monthly_price });
    const trial = el('input', { type: 'number', min: 0, value: s.trial_days });
    const how = el('input', { maxLength: 600, value: s.how_to_pay, placeholder: 'CCP / BaridiMob : numéro, nom…' });
    const enforce = el('select', {}, el('option', { value: '', textContent: 'Non : les cuisines restent ouvertes sans payer', selected: !s.enforce }), el('option', { value: '1', textContent: 'Oui : paiement obligatoire pour ouvrir', selected: s.enforce }));
    const pay = (c) => action('Enregistrer un paiement', async () => {
      const months = Number(window.prompt(`Nombre de mois payés par ${c.kitchen_name} ?`, '1'));
      if (!months) throw new Error('Annulé');
      const amount = Number(window.prompt('Montant REÇU en DA ?', String(months * s.monthly_price)));
      if (!amount) throw new Error('Annulé');
      const reference = window.prompt('Référence du reçu (CCP, BaridiMob, numéro de quittance) ?');
      if (!reference) throw new Error('Annulé');
      await call(db.rpc('admin_record_payment', { p_cook_id: c.id, p_months: months, p_amount: amount, p_reference: reference }));
    });
    return [
      el('div', { className: 'cards' }, card('Revenus des abonnements', money(d.revenue)), card('Cuisines validées', d.cooks.length), card('Abonnements actifs', d.cooks.filter((c) => c.paid_until && new Date(c.paid_until) > new Date()).length)),
      el('h2', { textContent: 'Cuisines' }),
      table(['Cuisine', 'Téléphone', 'Actif jusqu’au', 'Code', 'Invité par', 'Invités / payants', ''], d.cooks.map((c) => [
        c.kitchen_name, c.phone, c.paid_until ? date(c.paid_until) : '—', c.referral_code, c.invited_by, `${c.invited} / ${c.paying}`, pay(c)])),
      el('h2', { textContent: 'Paiements et mois offerts' }),
      table(['Date', 'Cuisine', 'Type', 'Mois', 'Montant', 'Référence', ''], d.payments.map((p) => [
        date(p.created_at), p.kitchen_name, p.kind === 'reward' ? 'Mois offert (invitations)' : 'Paiement', String(p.months), money(p.amount), p.reference,
        p.voided_at ? 'Annulé' : p.kind === 'payment' ? action('Annuler', () => call(db.rpc('admin_void_payment', { p_payment_id: p.id })), { danger: true, confirm: 'Annuler ce paiement ? La durée et les récompenses seront recalculées.' }) : null])),
      el('h2', { textContent: 'Contact du support (affiché dans l’application)' }),
      el('div', { className: 'form' }, support, action('Enregistrer le contact', () => call(db.rpc('admin_set_support_contact', { p_contact: support.value })))),
      el('h2', { textContent: 'Réglages' }),
      el('div', { className: 'form' },
        el('label', {}, 'Prix par mois (DA)', price), el('label', {}, 'Essai gratuit après validation (jours)', trial),
        el('label', {}, 'Comment payer (affiché aux cuisinières)', how), el('label', {}, 'Paiement obligatoire ?', enforce),
        action('Enregistrer les réglages', () => call(db.rpc('admin_set_subscription', { p_price: Number(price.value), p_trial_days: Number(trial.value), p_enforce: !!enforce.value, p_how_to_pay: how.value })), { confirm: 'Appliquer ces réglages ?' })),
    ];
  },

  async 'Tarif livraison'() {
    const p = await call(db.from('pricing').select('base_fee, included_km, per_km, max_fee').single());
    const field = (label, value, step) => {
      const input = el('input', { type: 'number', min: 0, step, value, required: true });
      return [el('label', {}, label, input), input];
    };
    const [l1, base] = field('Prix de départ (DA)', p.base_fee, 10);
    const [l2, km] = field('Kilomètres inclus', p.included_km, 0.5);
    const [l3, perKm] = field('Prix par km supplémentaire (DA)', p.per_km, 5);
    const [l4, max] = field('Prix maximum (DA)', p.max_fee, 10);
    const example = el('p', {});
    const preview = () => {
      const fee = (d) => Math.min(Number(max.value), Number(base.value) + Math.ceil(Math.max(0, d - Number(km.value))) * Number(perKm.value));
      example.textContent = `Exemples : ${[1, 3, 5, 10, 15].map((d) => `${d} km = ${fee(d)} DA`).join(' · ')}`;
    };
    [base, km, perKm, max].forEach((i) => i.addEventListener('input', preview));
    preview();
    return [
      el('h2', { textContent: 'Tarif unique de livraison' }),
      el('div', { className: 'form' }, l1, l2, l3, l4, example,
        action('Enregistrer le tarif', () => call(db.rpc('admin_set_pricing', { p_base: Number(base.value), p_included_km: Number(km.value), p_per_km: Number(perKm.value), p_max: Number(max.value) })), { confirm: 'Appliquer ce tarif aux nouvelles commandes ?' })),
    ];
  },
};

let current = 'Tableau de bord';
let myId = null;
async function show(name) {
  current = name;
  for (const b of $('tabs').children) b.className = b.textContent === name ? 'active' : '';
  say('Chargement…');
  try {
    const nodes = await views[name]();
    if (current !== name) return;
    $('view').replaceChildren(...nodes);
    say('');
  } catch (e) {
    say(`Échec : ${e.message}`, true);
  }
}

async function signOut(message = '') {
  await db.auth.signOut().catch(() => {});
  $('view').replaceChildren();
  $('app').hidden = true;
  $('login').hidden = false;
  $('loginError').textContent = message;
}

async function enter() {
  const { data } = await db.auth.getUser();
  if (!data.user) return signOut();
  const { data: me } = await db.from('profiles').select('role').eq('id', data.user.id).single();
  if (me?.role !== 'admin') return signOut('Ce compte n’est pas administrateur.');
  myId = data.user.id;
  $('login').hidden = true;
  $('app').hidden = false;
  $('tabs').replaceChildren(...Object.keys(views).map((name) => {
    const b = el('button', { type: 'button', textContent: name });
    b.addEventListener('click', () => show(name));
    return b;
  }));
  await show(current);
}

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('loginError').textContent = '';
  const { error } = await db.auth.signInWithPassword({ email: $('email').value.trim(), password: $('password').value });
  $('password').value = '';
  if (error) $('loginError').textContent = error.code === 'invalid_credentials' ? 'E-mail ou mot de passe incorrect.' : error.message;
  else await enter();
});
$('logout').addEventListener('click', () => signOut());

// Sign out an unattended screen.
let idle;
const arm = () => { clearTimeout(idle); idle = setTimeout(() => { if (!$('app').hidden) signOut('Déconnecté après 20 minutes d’inactivité.'); }, IDLE_MS); };
['click', 'keydown', 'mousemove', 'touchstart'].forEach((ev) => document.addEventListener(ev, arm, { passive: true }));
arm();
enter();
