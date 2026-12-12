// oxlint and oxfmt are dev-deps of the plugin package, so their binaries live
// in packages/macrodata/node_modules/.bin (invoked directly — never through
// vite-plus, which is not used in this repo).
//
// We run oxlint --fix on staged TypeScript only. oxfmt is not wired in here:
// the whole tree is already formatted and `pnpm run format:check` enforces it
// in CI, so reformatting every staged file on commit would only add churn.
const OXLINT = './packages/macrodata/node_modules/.bin/oxlint';

const ignorePatterns = [
  /(?:^|\/)CHANGELOG\.md$/,
  /(?:^|\/)pnpm-lock\.yaml$/,
  /(?:^|\/)dist\//,
];

const isIgnored = (file) =>
  ignorePatterns.some((pattern) => pattern.test(file));

export default {
  '*.ts': (files) => {
    const filtered = files.filter((f) => !isIgnored(f));
    return filtered.length > 0 ? [`${OXLINT} --fix ${filtered.join(' ')}`] : [];
  },
};
