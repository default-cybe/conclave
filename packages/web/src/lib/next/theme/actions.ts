// Loads every features/**/*.actions.ts once, so each area registers its actions from its own file.
import.meta.glob('/src/features/**/*.actions.ts', { eager: true });
