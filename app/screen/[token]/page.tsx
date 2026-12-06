import type { Metadata } from "next";
import GymScreenDisplay from "@/components/gym-screen/GymScreenDisplay";

// Gym Screen TV display (0149). No login: the private token in the URL is
// checked by /api/screen/[token], which serves everything shown here.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Gym Screen",
  robots: { index: false, follow: false },
};

export default async function GymScreenPage(props: { params: Promise<{ token: string }>; searchParams: Promise<{ preview?: string }> }) {
  const { token } = await props.params;
  const { preview } = await props.searchParams;
  return <GymScreenDisplay token={token} preview={preview === "1"} />;
}
