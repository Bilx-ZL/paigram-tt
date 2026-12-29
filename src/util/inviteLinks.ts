import { PG_JOIN_LINK_PREFIX } from '../config';

const RE_JOIN_SCHEME = /^(?:pg):\/\/join\?(?:[^#]*&)?invite=([^&#]+)/i;

function decodeInviteHash(hash: string) {
  try {
    return decodeURIComponent(hash);
  } catch (err) {
    return hash;
  }
}

export function extractInviteHash(link: string): string | undefined {
  const trimmedLink = link.trim();
  if (!trimmedLink) return undefined;

  const schemeMatch = trimmedLink.match(RE_JOIN_SCHEME);
  if (schemeMatch?.[1]) {
    return decodeInviteHash(schemeMatch[1]);
  }

  try {
    const url = new URL(trimmedLink.includes('://') ? trimmedLink : `https://${trimmedLink}`);
    const pathParts = url.pathname.split('/').filter(Boolean);

    if (pathParts[0] === 'joinchat' && pathParts[1]) {
      return decodeInviteHash(pathParts[1]);
    }

    const lastPart = pathParts[pathParts.length - 1];
    if (lastPart?.startsWith('+') && lastPart.length > 1) {
      return decodeInviteHash(lastPart.slice(1));
    }
  } catch (err) {
    // Ignore malformed links and fall back to the original value.
  }

  return undefined;
}

export function formatInviteLink(link: string): string {
  const hash = extractInviteHash(link);
  return hash ? `${PG_JOIN_LINK_PREFIX}${hash}` : link;
}
