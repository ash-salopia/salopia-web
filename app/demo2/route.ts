import { demoLogin } from "@/lib/demo-login";

// Signs in to "VIS BUILD Demo 2" - the small, tidy account used for
// website screenshots (see scripts/seed-demo2-org.ts). Needs
// DEMO2_COACH_EMAIL / DEMO2_COACH_PASSWORD set in Vercel.
export async function GET(request: Request) {
  return demoLogin(request, process.env.DEMO2_COACH_EMAIL, process.env.DEMO2_COACH_PASSWORD);
}
