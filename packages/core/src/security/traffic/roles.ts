/**
 * Who a request of the HTTP tools is sent as. The host gives the tools a
 * RoleSource (engine/host.ts targetRole); its values go on the wire and
 * nowhere else (redact.ts takes them out of all that is shown or stored).
 */

/** Resolved values, never shown or stored. */
export interface TargetRole {
  label: string;
  headers: Record<string, string>;
}

/** The role with this label for this host. No label: the headers every request to the host gets, if any. */
export type RoleSource = (label: string | undefined, host: string) => Promise<TargetRole | { error: string } | undefined>;

/** Until role logins are connected: no roles. */
export const noRoles: RoleSource = async () => undefined;
