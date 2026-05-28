import cors from "cors";

export const corsMiddleware = cors({
  origin: [
    "http://localhost:3000",
    "http://localhost:5173",
    "https://moonlit-cuchufli-ba7439.netlify.app",
  ],

  credentials: true,
});