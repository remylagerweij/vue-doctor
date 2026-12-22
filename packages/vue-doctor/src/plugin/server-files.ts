import { getFilename } from "./helpers.js";
import { getVueDoctorSettings } from "./nuxt-files.js";
import { toProjectRelative } from "./test-files.js";
import type { RuleContext } from "./types.js";

/** Nitro's scanned folders at the project root or in `src/`, for a server without a `server/` directory. */
const NITRO_SOURCE_FILE_PATTERN = /^(?:src\/)?((?:api|routes|middleware|handlers|plugins|utils|tasks)\/.+)$/;

/**
 * The linted file's path for rules that recognise server code by its `server/` directory. A standalone
 * Nitro project may keep those folders at its root (`routes/users.get.ts`): they are server code too,
 * so they are returned as if they were in `server/`.
 */
export const getServerFilename = (context: RuleContext): string => {
  const filename = getFilename(context);
  if (getVueDoctorSettings(context).framework !== "nitro") return filename;
  const match = NITRO_SOURCE_FILE_PATTERN.exec(toProjectRelative(filename));
  return match ? `server/${match[1]}` : filename;
};
