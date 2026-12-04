export const PERMISSIONS = Object.freeze(['everyone', 'group_admin', 'owner']);

/**
 * Checks whether any of the sender's JIDs is listed as an owner.
 * `senderJids` may be a single JID or a list (primary + alternate addressing).
 * With no configured owners, owner-only commands stay inaccessible (fail closed).
 */
export function isOwner(senderJids, ownerJids) {
  if (!Array.isArray(ownerJids) || ownerJids.length === 0) return false;

  const candidates = Array.isArray(senderJids) ? senderJids : [senderJids];

  return candidates.some(
    (jid) => typeof jid === 'string' && jid !== '' && ownerJids.includes(jid),
  );
}

/**
 * Evaluates a command permission level.
 * `senderJid` is the primary JID (used for group admin metadata);
 * `senderJids` (primary + alternate addressing) is used for owner matching.
 * Group admin checks fail closed when metadata or the check itself is unavailable.
 *
 * @param {{
 *   permission?: string,
 *   senderJid?: string,
 *   senderJids?: string[],
 *   group?: { jid: string } | null,
 *   whatsapp?: { isGroupAdmin?: (groupJid: string, participantJid: string) => Promise<boolean> },
 *   ownerJids?: string[],
 * }} input
 * @returns {Promise<boolean>}
 */
export async function canRunCommand({
  permission = 'everyone',
  senderJid,
  senderJids,
  group,
  whatsapp,
  ownerJids = [],
} = {}) {
  if (permission === 'everyone') return true;
  if (permission === 'owner') return isOwner(senderJids ?? senderJid, ownerJids);

  if (permission === 'group_admin') {
    if (!group?.jid || !whatsapp || typeof whatsapp.isGroupAdmin !== 'function') return false;

    try {
      return await whatsapp.isGroupAdmin(group.jid, senderJid);
    } catch {
      return false;
    }
  }

  return false;
}
