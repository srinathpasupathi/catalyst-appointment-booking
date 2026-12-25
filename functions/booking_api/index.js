'use strict';
const { createHandler } = require('./lib/app');
const { readBusiness } = require('./lib/schedule');
const catalyst = require('./lib/store');

module.exports = createHandler({ getStore: catalyst.getStore, business: readBusiness(require('./business.json')) });
