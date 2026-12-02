// e2e の suite 名の正本。run-all.mjs・package.json の e2e:<suite>・CI の matrix は、
// これと一致していなければならない(test/e2e-suites.test.mjs が検査する)。
export const SUITES = ['navigation', 'pwa-update', 'recorder']
