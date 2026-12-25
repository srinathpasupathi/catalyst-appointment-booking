'use strict';
// The tables from the README.
const TABLES = {
  Appointments: {
    booking_id: { max: 36 }, token_hash: { unique: true, max: 64 }, service_id: { max: 40 }, duration_minutes: {}, start_utc: { max: 30 },
    local_day: { max: 10 }, customer_name: { max: 100 }, customer_contact: { max: 120 }, booking_status: { max: 20 }, created_ms: {},
  },
  SlotClaims: { slot_key: { unique: true, max: 30 }, local_day: { max: 10 }, booking_id: { max: 36 }, claimed_ms: {} },
};
module.exports = { TABLES };
