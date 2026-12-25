const API = '/server/booking_api';
const $ = (id) => document.getElementById(id);
const form = $('form');
let info;
let draft = null; // The booking being sent, kept so that a repeat uses the same token.

function notice(message, isBad = false) {
  $('notice').textContent = message;
  $('notice').classList.toggle('bad', isBad);
}

async function api(path, body) {
  const response = await fetch(API + path, body && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({ message: 'The server is busy or sent an unexpected answer. Please try again.' }));
  if (!response.ok) throw Object.assign(new Error(data.message), { status: response.status, code: data.error });
  return data;
}

function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function longDay(day) {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { dateStyle: 'full', timeZone: 'UTC' });
}

let latestSlotRequest = 0;
async function showSlots() {
  const request = ++latestSlotRequest;
  const { service, day } = form.elements;
  const box = $('slots');
  if (!day.value) return;
  box.replaceChildren(Object.assign(document.createElement('p'), { textContent: 'Loading...' }));
  const { slots } = await api(`/slots?${new URLSearchParams({ service: service.value, day: day.value })}`);
  if (request !== latestSlotRequest) return; // A newer choice is on its way.
  if (!slots.length) {
    box.replaceChildren(Object.assign(document.createElement('p'), { textContent: 'No free times on this day.' }));
    return;
  }
  // On the night the clocks go back, a time can appear twice. Show the offset then.
  const times = slots.map((s) => s.time);
  box.replaceChildren(...slots.map((slot) => {
    const label = document.createElement('label');
    const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'start', value: slot.start, required: true });
    const twice = times.indexOf(slot.time) !== times.lastIndexOf(slot.time);
    label.append(input, twice ? `${slot.time} (UTC${slot.utcOffset})` : slot.time);
    return label;
  }));
}

function showAppointment(appointment, token, isNew) {
  form.hidden = true;
  $('appointment').hidden = false;
  $('appointment-title').textContent = { confirmed: 'Your appointment is booked', cancelled: 'This appointment is cancelled' }[appointment.status];
  $('details').textContent = `${appointment.service}, ${appointment.minutes} minutes, ${longDay(appointment.day)} at ${appointment.time} `
    + `(${appointment.timeZone}, UTC${appointment.utcOffset}), for ${appointment.name}.`;
  // The part after # is not sent to the server, so the token stays out of its logs.
  const link = `${location.origin}${location.pathname}#cancel=${token}`;
  $('link-box').hidden = !isNew;
  $('link').href = link;
  $('link').textContent = link;
  $('copy').onclick = () => navigator.clipboard.writeText(link).then(() => notice('Link copied.'), () => notice('Please copy the link by hand.', true));
  $('cancel').hidden = !appointment.canCancel;
  $('cancel').onclick = async () => {
    if (!confirm('Cancel this appointment?')) return;
    $('cancel').disabled = true;
    try {
      showAppointment(await api('/appointments/cancel', { token }), token, false);
      notice('');
    } catch (err) {
      notice(err.message, true);
    } finally {
      $('cancel').disabled = false;
    }
  };
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('button');
  const { service, start, name, contact } = Object.fromEntries(new FormData(form));
  const wanted = JSON.stringify([service, start, name, contact]);
  // Same details again means the last try got no clear answer. Reusing the token
  // makes the server return that booking instead of making a second one.
  if (!draft || draft.wanted !== wanted) draft = { wanted, token: newToken() };
  button.disabled = true;
  notice('');
  try {
    const appointment = await api('/appointments', { service, start, name, contact, token: draft.token });
    showAppointment(appointment, draft.token, true);
    draft = null;
  } catch (err) {
    notice(err.message, true);
    if (['slot_taken', 'not_bookable', 'token_reused'].includes(err.code)) {
      draft = null;
      await showSlots().catch(() => {});
    }
  } finally {
    button.disabled = false;
  }
});

async function start() {
  const token = new URLSearchParams(location.hash.slice(1)).get('cancel');
  if (token) {
    showAppointment(await api('/appointments/lookup', { token }), token, false);
    return;
  }
  info = await api('/info');
  $('title').textContent = `Book an appointment at ${info.name}`;
  $('zone').textContent = info.timeZone;
  form.elements.service.append(...info.services.map((s) => new Option(`${s.name} (${s.minutes} minutes)`, s.id)));
  Object.assign(form.elements.day, { min: info.firstDay, max: info.lastDay, value: info.firstDay });
  const refresh = () => showSlots().catch((err) => notice(err.message, true));
  form.elements.service.onchange = refresh;
  form.elements.day.onchange = refresh;
  form.hidden = false;
  await refresh();
}

addEventListener('hashchange', () => location.reload());
start().catch((err) => notice(err.message, true));
