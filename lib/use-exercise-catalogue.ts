"use client";

import { useEffect, useState } from "react";
import { listCatalogue, type CatalogueExercise } from "@/lib/data/exercise-catalogue";

/**
 * The shared exercise library (0146) for exercise-name pickers - empty
 * for organisations that don't have it. Loaded once per page and shared
 * by every card (listCatalogue caches).
 */
export function useExerciseCatalogue(): CatalogueExercise[] {
  const [rows, setRows] = useState<CatalogueExercise[]>([]);
  useEffect(() => {
    let live = true;
    listCatalogue()
      .then((r) => live && setRows(r))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return rows;
}
