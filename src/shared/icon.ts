// Page icons are either an emoji or the address of a picture (stored in the
// app's files, or on the web). Covers are always picture addresses.

/** True when the icon is a picture's address rather than an emoji. */
export function isImageIcon(icon: string | null | undefined): icon is string {
  return !!icon && /^(rodrigotion-file:|https?:|\/files\/)/.test(icon)
}

/** The icon as text (for Claude, titles, plain lists): pictures become 🖼️. */
export function iconText(icon: string | null | undefined): string {
  if (!icon) return ''
  return isImageIcon(icon) ? '🖼️' : icon
}
