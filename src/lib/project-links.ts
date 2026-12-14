export function projectWebsite(value: string) {
  if (!/^https:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

export function projectSocialLink(handle: string) {
  return /^[a-z0-9_]{1,15}$/i.test(handle) ? `https://x.com/${handle}` : null;
}
