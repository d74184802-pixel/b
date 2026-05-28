import cors from "cors";
import type { CorsOptions } from "cors";
import { env } from "../config/env";

export const corsMiddleware = cors({
  origin: (origin, callback) => {
    const allowed = env.corsOrigins();

    // Allow requests with no origin
    if (!origin) {
      return callback(null, true);
    }

    if (allowed.includes(origin)) {
      return callback(null, true);
    }

    console.log("Blocked CORS Origin:", origin);

    // IMPORTANT:
    // don't throw hard error
    return callback(null, false);
  },

  credentials: true,

  methods: [
    "GET",
    "POST",
    "PUT",
    "PATCH",
    "DELETE",
    "OPTIONS",
  ],

  allowedHeaders: [
    "Content-Type",
    "Authorization",
  ],

  maxAge: 600,
} satisfies CorsOptions);