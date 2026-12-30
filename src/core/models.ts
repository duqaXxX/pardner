import type { ModelInfo } from "../agent/seam.ts";

/**
 * How the agent's own model list names the model with this full id: its display name, or the id
 * itself when the list does not hold it. The default entry is skipped, since it stands for
 * whichever model the agent picks and not for one of its own.
 */
export function modelName(models: readonly ModelInfo[], id: string): string {
  const listed = models.find((m) => !m.isDefault && m.resolvedModel === id);
  return listed === undefined ? id : listed.displayName;
}

/**
 * `modelName` for what a reply says of the model a turn or an agent ran on, which names its
 * version: the agent's `fullName` where the listed name has none. The header and the pickers keep
 * the listed name.
 */
export function versionedName(models: readonly ModelInfo[], id: string): string {
  const listed = models.find((m) => !m.isDefault && m.resolvedModel === id);
  return listed?.fullName ?? modelName(models, id);
}
