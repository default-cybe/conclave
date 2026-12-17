// Loads every features/**/*.actions.ts once, so each area registers its actions from its own file.
// Vite rewrites the call at build time; bun test has no import.meta.glob, so tests skip the side-effect load.
try {
  import.meta.glob('/src/features/**/*.actions.ts', { eager: true });
} catch {
  // not under Vite (bun test)
}
