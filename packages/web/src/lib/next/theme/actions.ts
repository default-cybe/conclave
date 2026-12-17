// Loads every features/**/*.actions.ts once, so each area registers its actions from its own file.
// Vite hoists the eager imports; bun test has no import.meta.glob, so tests import the *.actions.ts they need.
if (import.meta.glob) import.meta.glob('/src/features/**/*.actions.ts', { eager: true });
