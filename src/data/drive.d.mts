export const driveId: "dingndrive";
export const legacyDriveId: "scenicsprint";
export function currentId(id: string): string;
export function persistentId(id: string): string;
export function driveTitle(
  id: string | undefined,
  locale: string,
): string | null;
export function courseQuery(id: string, search: string): string;
export function driveSlug(path: string): string | undefined;
