export function sanitizeBody(body: Record<string, any>) {
  if (!body) return body;

  const SENSITIVE_FIELDS = [
    'password',
    'bindPassword',
    'token',
    'accessToken',
    'refreshToken',
  ];

  const sanitized = { ...body };

  for (const field of SENSITIVE_FIELDS) {
    if (sanitized[field]) {
      sanitized[field] = '***';
    }
  }

  return sanitized;
}
