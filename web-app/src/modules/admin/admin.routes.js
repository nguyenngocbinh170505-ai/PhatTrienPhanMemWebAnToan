'use strict';

const { registerAdminRoutes } = require('./admin.controller');
const { registerSecurityRoutes } = require('./security.routes');
const { registerAssistantRoutes } = require('./assistant.routes');

module.exports = {
  registerAdminRoutes,
  registerSecurityRoutes,
  registerAssistantRoutes
};
