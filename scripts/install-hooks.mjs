// `prepare` script. `npm pack` runs it, and husky writes .git/config: two packs at once (the
// conformance checks run two) collide on the lock and print a git error on stdout. CI needs no hook.
if (process.env.CI === "true" || process.env.NODE_ENV === "production") process.exit(0);
const husky = (await import("husky")).default;
console.log(husky());
