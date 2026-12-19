import type { HelmetOptions } from 'helmet';

/**
 * The security headers on every response, as helmet's options. The API sends them through helmet
 * (app.ts). On Vercel the web app's files are served by Vercel and not by the API, so the Vercel
 * build (backend/build-vercel.mjs) asks helmet for the headers these same options give and has
 * Vercel send them: one set of rules for both. This file imports nothing at run time, so the
 * build can load it on its own.
 */
/**
 * When the web app is on Vercel and the API on a server of its own (docs/deploy-vps.md), Vercel
 * adds this header, holding PROXY_SECRET, to every request it forwards to the API; the API
 * refuses a request without it (http/security.ts), so the API answers only through the web
 * app's address. Vercel sets it on each request, replacing whatever a caller sent.
 */
export const PROXY_SECRET_HEADER = 'x-hrms-proxy-secret';

export const HELMET_OPTIONS: HelmetOptions = {
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      // React writes inline style attributes; nothing else inline is allowed.
      styleSrc: ["'self'", "'unsafe-inline'"],
      // blob: is a picture chosen on this device, shown before it is sent (a profile photo being framed).
      imgSrc: ["'self'", 'data:', 'blob:'],
      fontSrc: ["'self'", 'data:'],
      connectSrc: ["'self'"],
      frameAncestors: ["'none'"],
      // HTTPS is the deployment's job (proxy + HSTS); forcing it here breaks plain-HTTP local runs.
      upgradeInsecureRequests: null,
    },
  },
};
