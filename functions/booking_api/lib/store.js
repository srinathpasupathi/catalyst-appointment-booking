'use strict';
// The only file that talks to Catalyst.
const { zcAuth } = require('@zcatalyst/auth');
const { Datastore } = require('@zcatalyst/datastore');

const APPOINTMENTS = 'Appointments';
const CLAIMS = 'SlotClaims';
// The columns that must have "Is Unique" ticked, or double booking is possible.
const UNIQUE_COLUMNS = [[APPOINTMENTS, 'token_hash'], [CLAIMS, 'slot_key']];
const IN_SIZE = 25;
let uniqueColumnsChecked = false;

async function getStore(req) {
  // Admin scope, because visitors have no account and the tables are closed to
  // everyone else. That makes this function the only guard: it never returns
  // names or contact details except to someone holding the private token.
  const app = await zcAuth.init(req, { scope: 'admin' });
  // Always pass the app to the service class, so calls run with the scope you chose.
  const datastore = new Datastore(app);

  const query = async (table, zcql) => (await datastore.executeZCQLQuery(zcql)).map((row) => row[table]);
  const appointments = async (where) => (await query(APPOINTMENTS, `SELECT * FROM ${APPOINTMENTS} WHERE ${where}`)).map(toAppointment);
  const claims = async (where) => (await query(CLAIMS, `SELECT * FROM ${CLAIMS} WHERE ${where} LIMIT 1,300`)).map(toClaim);
  // Deleting a row that is already gone is fine. It happens when two requests
  // clean up together, or when the SDK repeats a delete after a connection error.
  const deleteRow = (table, rowId) => datastore.table(table).deleteRow(rowId).catch((err) => {
    if (err.statusCode !== 404) throw err;
  });

  return {
    async assertUniqueColumns() {
      if (uniqueColumnsChecked) return;
      for (const [table, name] of UNIQUE_COLUMNS) {
        const column = (await datastore.table(table).getAllColumns()).find((c) => c.column_name === name);
        if (!column || String(column.is_unique) !== 'true') {
          throw new Error(`${table}.${name} must exist and have "Is Unique" ticked`);
        }
      }
      uniqueColumnsChecked = true;
    },

    async insertAppointment(a) {
      const row = await datastore.table(APPOINTMENTS).insertRow({
        booking_id: a.bookingId,
        token_hash: a.tokenHash,
        service_id: a.service,
        duration_minutes: a.minutes,
        start_utc: a.start,
        local_day: a.day,
        customer_name: a.name,
        customer_contact: a.contact,
        booking_status: a.status,
        created_ms: a.createdAt,
      });
      return String(row.ROWID);
    },
    findAppointmentByToken: async (tokenHash) => (await appointments(`token_hash = ${literal(tokenHash)}`))[0],
    async findAppointmentsById(ids) {
      const found = [];
      for (let i = 0; i < ids.length; i += IN_SIZE) {
        found.push(...await appointments(`booking_id IN (${ids.slice(i, i + IN_SIZE).map(literal).join(',')})`));
      }
      return found;
    },
    setStatus: (rowId, status) => datastore.table(APPOINTMENTS).updateRow({ ROWID: rowId, booking_status: status }),
    deleteAppointment: (rowId) => deleteRow(APPOINTMENTS, rowId),

    insertClaim: (c) => datastore.table(CLAIMS).insertRow({
      slot_key: c.cell, local_day: c.day, booking_id: c.bookingId, claimed_ms: c.claimedAt,
    }),
    findClaim: async (cell) => (await claims(`slot_key = ${literal(cell)}`))[0],
    // The longest day has 100 quarter hours and each can be claimed once, so one
    // query of up to 300 rows, the most ZCQL returns, is enough.
    findClaimsByDay: (day) => claims(`local_day = ${literal(day)}`),
    findClaimsByBooking: (bookingId) => claims(`booking_id = ${literal(bookingId)}`),
    deleteClaim: (rowId) => deleteRow(CLAIMS, rowId),
  };
}

// ZCQL has no bind parameters. Only hashes, UUIDs, dates and UTC times are ever
// put into a query, so refuse everything else instead of trying to escape it.
function literal(value) {
  if (!/^[A-Za-z0-9:.-]{1,100}$/.test(value)) throw new Error('Unsafe value for a ZCQL query');
  return `'${value}'`;
}

// Data Store returns numbers as text, so convert them here.
function toAppointment(r) {
  return {
    rowId: String(r.ROWID),
    bookingId: r.booking_id,
    service: r.service_id,
    minutes: Number(r.duration_minutes),
    start: r.start_utc,
    name: r.customer_name,
    contact: r.customer_contact,
    status: r.booking_status,
    createdAt: Number(r.created_ms),
  };
}
function toClaim(r) {
  return { rowId: String(r.ROWID), cell: r.slot_key, bookingId: r.booking_id, claimedAt: Number(r.claimed_ms) };
}

module.exports = { getStore };
