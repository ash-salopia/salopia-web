// Does a test's name say it's done one side at a time? Used to tick
// "Bilateral (L/R)" automatically when a coach creates a test (they can
// untick it). Pure - unit tested.
export function looksOneSided(name: string): boolean {
  return /single[\s-]*(leg|arm)|\b(sl|sa)\b|unilateral|one[\s-]*(leg|arm)|each\s*(side|leg|arm)|side\s*plank|grip/i.test(name);
}
