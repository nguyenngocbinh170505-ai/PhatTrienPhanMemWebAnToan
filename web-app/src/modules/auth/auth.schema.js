'use strict';

const { validateStrongPassword, isValidEmail, isValidPhone, cleanString } = require('../../middlewares/validate.middleware');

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

const forgotPasswordSchema = {
  email: { required: true, type: 'email', maxLen: 160 }
};

const resetPasswordSchema = {
  token: { required: true, pattern: /^[a-f0-9]{64}$/i },
  newPassword: { required: true, minLen: 13, maxLen: 128 },
  totpCode: { required: false, pattern: /^\d{6}$/ }
};

function validateForgotPasswordInput(body = {}) {
  const email = cleanString(body.email, 160).toLowerCase();
  if (!email || !isValidEmail(email)) {
    return {
      valid: false,
      error: 'Vui lòng nhập địa chỉ email hợp lệ.',
      details: ['Email không đúng định dạng.']
    };
  }
  return { valid: true, data: { email } };
}

function validateResetPasswordInput(body = {}) {
  const token = String(body.token || '').trim();
  const newPassword = String(body.newPassword ?? body.new_password ?? '');
  const rawTotp = body.totpCode ?? body.totp_code ?? body.otp_code;
  const totpCode = rawTotp === undefined || rawTotp === null ? '' : String(rawTotp).replace(/\s+/g, '');

  const errors = [];
  if (!resetPasswordSchema.token.pattern.test(token)) {
    errors.push('Mã khôi phục (token) không hợp lệ hoặc sai định dạng hex 64 ký tự.');
  }

  const pwdCheck = validateStrongPassword(newPassword);
  if (!pwdCheck.valid) {
    errors.push(...pwdCheck.errors);
  } else if (newPassword.length > resetPasswordSchema.newPassword.maxLen) {
    errors.push(`Mật khẩu vượt quá giới hạn ${resetPasswordSchema.newPassword.maxLen} ký tự.`);
  }

  if (totpCode && !resetPasswordSchema.totpCode.pattern.test(totpCode)) {
    errors.push('Mã xác thực 2FA (TOTP) phải gồm đúng 6 chữ số.');
  }

  if (errors.length > 0) {
    return {
      valid: false,
      error: errors[0],
      details: errors
    };
  }

  return {
    valid: true,
    data: {
      token: token.toLowerCase(),
      newPassword,
      totpCode
    }
  };
}

module.exports = {
  loginSchema,
  registerSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  validateForgotPasswordInput,
  validateResetPasswordInput,
  validateStrongPassword,
  isValidEmail,
  isValidPhone
};
