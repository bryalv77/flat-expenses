(function () {
  if (window.__SENTRY_INIT__ || typeof Sentry === "undefined") return;
  window.__SENTRY_INIT__ = true;
  var host = location.hostname;
  var env =
    host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".local")
      ? "development"
      : "production";
  Sentry.init({
    dsn:
      window.SENTRY_DSN ||
      "https://0ab87181c809d005c6e26c07b223b140@o4512526793703424.ingest.de.sentry.io/4512526866120784",
    environment: env,
    enableLogs: true,
    sendDefaultPii: false,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: false,
      urlQueryParams: false,
      databaseQueryData: false,
    },
    tracesSampleRate: 0.2,
    initialScope: { tags: { service: "costos-piso-landing" } },
    integrations: [
      Sentry.browserTracingIntegration(),
      Sentry.consoleLoggingIntegration({ levels: ["warn", "error"] }),
    ],
  });
})();
