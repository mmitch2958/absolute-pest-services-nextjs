/**
 * Stored blog titles may already include branding from older editors/generators.
 * The root layout owns the brand suffix for search titles.
 */
export function withoutTitleBrand(title: string): string {
  return title
    .replace(/(?:\s*[|—–-]\s*(?:Absolute Pest Services|APS)(?:\s+PA\s*&\s*DE)?)+\s*$/i, '')
    .trim()
}
