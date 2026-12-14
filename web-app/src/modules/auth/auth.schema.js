'use strict';

const { validateStrongPassword, isValidEmail, isValidPhone } = require('../../middlewares/validate.middleware');

const loginSchema = {
  email: { required: true, type: 'email', maxLen: 160 },
  password: { required: true, minLen: 1, maxLen: 128 }
};

const registerSchema = {
  email: { required: true, type: 'email', maxLen: 160 },
  full_name: { required: true, minLen: 2, maxLen: 120 },
  phone: { required: false, type: 'phone', maxLen: 24 },
  password: { required: true, minLen: 13, maxLen: 128 }
};

module.exports = {
  loginSchema,
  registerSchema,
  validateStrongPassword,
  isValidEmail,
  isValidPhone
};
