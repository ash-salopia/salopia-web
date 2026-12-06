import { demoLogin } from "@/lib/demo-login";

// A public, credential-less entry point for demoing the app to a
// prospective coach — signs the visitor straight into a fixed,
// pre-populated demo organisation (see scripts/seed-demo-org.js) and
// drops them on the dashboard. Nothing to remember or type: just
// share this URL.
export async function GET(request: Request) {
  return demoLogin(request, process.env.DEMO_COACH_EMAIL, process.env.DEMO_COACH_PASSWORD);
}
