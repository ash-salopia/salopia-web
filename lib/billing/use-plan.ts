"use client";

import { useEffect, useState } from "react";
import { getOrganisationBilling } from "@/lib/data/billing";
import { planAllows, type Feature } from "@/lib/billing/features";

// The signed-in coach's organisation plan, fetched once per page load and
// shared. Until it arrives (and if it can't be read) everything counts as
// allowed - never flash a lock at someone who has the feature.
let cached: Promise<string | null> | null = null;

function loadPlan(): Promise<string | null> {
  if (!cached) {
    cached = getOrganisationBilling().then((b) => b.plan ?? null).catch(() => null);
  }
  return cached;
}

export function usePlanAllows(): (feature: Feature) => boolean {
  const [plan, setPlan] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    loadPlan().then((p) => alive && setPlan(p));
    return () => { alive = false; };
  }, []);
  return (feature: Feature) => planAllows(plan, feature);
}
