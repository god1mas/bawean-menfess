import "server-only";

// Persistence is opt-in. Download-only rendering remains available without
// Storage configuration or a generated-graphics database migration.
export function generatedGraphicPersistenceEnabled() {
  return process.env.GENERATED_GRAPHIC_PERSISTENCE_ENABLED === "true";
}
