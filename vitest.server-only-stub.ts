// Test-only stand-in for the `server-only` package.
//
// The real package throws when it is imported outside a React Server
// Component, which is exactly where Vitest runs. Aliasing it to this empty
// module in vitest.config.mts lets server modules be unit-tested. It is NOT
// used by Next.js: the application build and runtime still load the real
// package, so a Client Component importing a server module still fails.
export {};
