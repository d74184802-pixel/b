import compression from "compression";
import helmet from "helmet";
import hpp from "hpp";
import type { Express } from "express";

export const applySecurityMiddleware = (app: Express): void => {
  app.use(
    helmet({
      contentSecurityPolicy: envIsProduction(),
      crossOriginEmbedderPolicy: false,
    })
  );
  app.use(hpp());
  app.use(compression());
};

const envIsProduction = (): boolean => process.env.NODE_ENV === "production";
