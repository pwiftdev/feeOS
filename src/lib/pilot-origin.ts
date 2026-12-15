export function pilotApiOrigin() {
  const value = process.env.NEXT_PUBLIC_FEEOS_API_ORIGIN;
  if (!value) return null;
  try {
    const url = new URL(value);
    const loopback =
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    return (url.protocol === "https:" || loopback) &&
      (value === url.origin || value === `${url.origin}/`)
      ? url.origin
      : null;
  } catch {
    return null;
  }
}
