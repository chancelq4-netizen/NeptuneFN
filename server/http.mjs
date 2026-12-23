export function ok(res, data = {}, status = 200) {
  res.status(status).json({ ok: true, ...data });
}

export function fail(res, status, code, message, details) {
  res.status(status).json({ ok: false, error: { code, message, ...(details ? { details } : {}) } });
}

export function asyncRoute(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch((err) => next(err));
  };
}

export const bad = (code, message, details) => {
  const err = new Error(message);
  err.status = 400;
  err.code = code;
  err.details = details;
  return err;
};
