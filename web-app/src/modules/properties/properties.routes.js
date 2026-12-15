'use strict';

const { registerPropertyRoutes } = require('./properties.controller');
const { registerAgentRoutes } = require('./agent.controller');

module.exports = { registerPropertyRoutes, registerAgentRoutes };
