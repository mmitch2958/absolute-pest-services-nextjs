---
name: Social image inheritance
description: A rendered-metadata check is needed when relying on the root generated social image.
---

Do not assume a child page inherits the root file-based social image when it exports its own `openGraph` object. Set the image explicitly when the page requires one and verify crawler-facing HTML.

**Why:** In this project's Next.js 16.4.6 preview, pages that defined their own Open Graph title/description but omitted images emitted no `og:image`, despite the root generated image being reachable. Pages without that override, or with explicit images, did emit image tags.

**How to apply:** Check the rendered `og:image` and `twitter:image` tags using a social-crawler user agent, then request the image path from the same preview. A reachable image endpoint alone does not prove sharing metadata references it.
