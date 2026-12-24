import { $, api, logout } from '/api.js';

let signingUp = true;
let drawnBarcode;

function showCard(me) {
  $('welcome').hidden = true;
  $('card-page').hidden = false;
  $('logout').hidden = false;
  $('hello').textContent = `Hi, ${me.name}`;
  $('points').textContent = me.points;

  const missing = me.coffeeCost - me.points;
  $('progress-text').textContent = missing > 0
    ? `${missing} more until a free coffee`
    : 'You have a free coffee! Ask for it at the counter.';
  const height = 46 * Math.min(me.points / me.coffeeCost, 1);
  $('cup-fill').setAttribute('height', height);
  $('cup-fill').setAttribute('y', 64 - height);

  if (drawnBarcode !== me.barcode) {
    JsBarcode('#barcode', me.barcode, {
      format: 'CODE128', width: 3, height: 110, margin: 24, fontSize: 20,
      text: me.barcode.match(/.{4}/g).join(' '),
    });
    drawnBarcode = me.barcode;
  }

  const rows = me.history.map(({ kind, points, at }) => {
    const row = document.createElement('li');
    const what = document.createElement('span');
    const when = document.createElement('time');
    const change = document.createElement('b');
    what.textContent = kind === 'coffee' ? 'Free coffee' : 'Points added';
    when.textContent = new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
    change.textContent = points > 0 ? `+${points}` : points;
    row.append(what, when, change);
    return row;
  });
  if (!rows.length) {
    const empty = document.createElement('li');
    empty.textContent = 'Nothing yet. Your first scan will show up here.';
    rows.push(empty);
  }
  $('history').replaceChildren(...rows);
}

async function load() {
  try {
    const me = await api('me');
    if (me.role === 'worker') return location.replace('/worker');
    $('page-error').textContent = '';
    showCard(me);
  } catch (err) {
    if (err.status === 401) {
      $('card-page').hidden = true;
      $('logout').hidden = true;
      $('welcome').hidden = false;
    } else {
      $('page-error').textContent = err.message;
    }
  }
}

function setMode(signup) {
  signingUp = signup;
  const { name, password } = $('auth').elements;
  $('name-field').hidden = !signup;
  name.disabled = !signup;
  password.autocomplete = signup ? 'new-password' : 'current-password';
  $('auth-title').textContent = signup ? 'Get your card' : 'Log in';
  $('auth-submit').textContent = signup ? 'Create my card' : 'Log in';
  $('auth-switch').textContent = signup ? 'I already have a card' : 'I need a card';
  $('auth-error').textContent = '';
}

$('auth-switch').addEventListener('click', () => setMode(!signingUp));
$('auth').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('auth-submit').disabled = true;
  $('auth-error').textContent = '';
  try {
    await api(signingUp ? 'signup' : 'login', Object.fromEntries(new FormData(event.target)));
    event.target.reset();
    await load();
  } catch (err) {
    $('auth-error').textContent = err.message;
  } finally {
    $('auth-submit').disabled = false;
  }
});
$('logout').addEventListener('click', logout);

// Keep the balance fresh while the customer is standing at the counter.
setInterval(() => {
  if (!document.hidden && !$('card-page').hidden) load();
}, 5000);
load();
