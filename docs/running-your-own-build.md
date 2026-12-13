# Running your own build

Back to [Contributing](../CONTRIBUTING.md#running-your-own-build).

To run the daemon from a clone instead of the version on the npm registry:

```bash
npm ci
npm install -g "./$(npm pack --silent)"
pardner service restart
```

`npm pack` builds the package (its `prepack` script runs the TypeScript compiler) into a tarball in
the clone, from whatever the working tree holds, committed or not, and `npm install -g` installs it
in npm's global prefix in place of any copy installed from the registry. The restart makes the
service run it. A pack from a checkout also holds `dist/build.json`, the commit at HEAD its bot tells the app
(edits not committed are not shown); the release package has none.
