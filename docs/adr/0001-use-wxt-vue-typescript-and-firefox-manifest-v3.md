# Use WXT, Vue, TypeScript, and Firefox Manifest V3

CanonShifter will target Firefox desktop 140 ESR or newer with Manifest V3, using WXT's Vite-based extension build and Vue support. Vue will own the popup, options page, and in-page control, while extraction, storage, provider communication, and transformation rules remain framework-neutral TypeScript; this accepts a WXT dependency to avoid maintaining custom multi-entry extension build and packaging machinery without committing the product to other browsers.
