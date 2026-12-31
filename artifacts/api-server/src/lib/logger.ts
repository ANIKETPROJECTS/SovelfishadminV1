import pino from "pino";

const isProduction = process.env.NODE_ENV === "production";
const sharedOptions = {
  redact: [
    "req.headers.authorization",
    "req.headers.cookie",
    "res.headers['set-cookie']",
  ],
  ...(isProduction
    ? {}
    : {
        transport: {
          target: "pino-pretty",
          options: { colorize: true },
        },
      }),
};

// Non-Porter application logs are intentionally muted while this project is
// focused on diagnosing the phone-booking flow.
export const logger = pino({
  ...sharedOptions,
  level: process.env.APP_LOG_LEVEL ?? "silent",
});

// Keep payment-provider failures visible without enabling the muted general API logs.
export const razorpayLogger = pino({
  ...sharedOptions,
  level: process.env.RAZORPAY_LOG_LEVEL ?? "warn",
  base: { component: "Razorpay" },
});

export const whatsappWelcomeLogger = pino({
  ...sharedOptions,
  level: process.env.WHATSAPP_WELCOME_LOG_LEVEL ?? "info",
  base: { component: "WhatsAppWelcome" },
});

// Keep Porter diagnostics available independently of the general API logger.
export const porterLogger = pino({
  ...sharedOptions,
  level: process.env.PORTER_LOG_LEVEL ?? "info",
  base: { component: "Porter" },
});
