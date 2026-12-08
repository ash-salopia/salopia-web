// Run the demo's daily refresh by hand (it also runs every morning from
// the cron - see lib/demo/daily-refresh.ts):
//   npx tsx scripts/refresh-demo.ts
import dotenv from "dotenv";
dotenv.config({ path: ".env.local", quiet: true });

(async () => {
  const { refreshDemoAccount } = await import("@/lib/demo/daily-refresh");
  console.log(JSON.stringify(await refreshDemoAccount(), null, 2));
})().catch((e) => { console.error(e); process.exit(1); });
