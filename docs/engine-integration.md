# Where engine integrations live

Working guidance for maintainers. See the [blockout recipe](../site/src/content/docs/handbook/engine-exports.md#try-a-room-before-baking) and [sidecar settings](../site/src/content/docs/handbook/reference.md#sidecar-pack-selection).

## Decision

Keep the plan reader, the shared collision writer, the engine templates, the CLI and their fixtures together while the format evolves. A change to an exit or coordinate convention can then ship with every consumer and its test. Keep individual game files, authored fiction, party rosters, save formats and campaign rules in the projects that own them.

| Question | Authoritative input | What an adapter can assert |
| --- | --- | --- |
| Is an exit directed? | Project room and exit records | Both room IDs, exit ID, direction and flag binding match |
| Where does a body start? | Baked data or an explicit local grid | Position, axis mapping and point reachability |
| Can a body fit and turn? | Body dimensions, obstacles, door geometry, movement rules | Only a clearance or movement test with those inputs |
| Can this actor leave now? | Current host session | A trigger is an attempt. The host authorizes the transition and records the result once |
| Who can speak? | Dialogue registry, present entities, engine actions and live conditions | Speaker eligibility is a filter. The engine still adjudicates the action |

## When to open another repository

A native plugin is a candidate when an engine editor or runtime has its own install path and release cycle, a maintainer can support its version matrix, and it can test a small published fixture without importing the Charter source tree. Record the supported pack versions and the failure behavior for unknown versions. A generated script bundled with each export can stay here. Keep one writer for each interchange contract.

The first useful candidate would be an editor add-on for inspecting portal links across rooms with native scene previews. Reconsider the split once a second project needs it and there is enough native code to warrant independent testing. A second entity database or a competing save writer would make the handoff ambiguous.

## How to check a change

From the repository root, build before testing because the CLI tests run the built JavaScript. Set `GODOT_BIN` and `AI_RPG_ENGINE_CLI_PATH` to the real executable and CLI entry point for native checks. The tests report skips when these tools are unavailable. Install the site dependencies and build the site to check generated handbook output too.

```sh
npm ci
npm run build
npm run typecheck
npm --prefix site ci
npm --prefix site run build
npm test
```

- [Room plan tests](../test/room-blockout.test.ts) exercise four targets, ZIP stability, CLI failures, partial layouts and one-way travel. Check that invalid input creates no destination folder.
- [Godot controller tests](../test/godot-room-controller.test.ts) include native wiring when configured. Before claiming a working import, test real overlap and ray hits after importing a pack. In Unreal check centimetres and actor tags. A GLB file existing on disk proves neither.
- [Pack tests](../test/content-pack-contract.test.ts) verify session-only completion, authored definitions and the content hash. [Real bridge tests](../test/sidecar-bridge.test.ts) check a speaking character, a silent companion, movement and save. Verify both the complete 4.3 path and the older starter path when changing this contract.
- [Bake runner tests](../test/bake-runner-branches.test.ts) use POSIX scripts or a small test program compiled with Windows .NET Framework 4 `csc.exe` in a temporary directory. Both paths exercise real subprocess I/O and timeouts.

## Next useful fixture

Use the same opening with a small walker, a loaded trolley and a visitor. The walker may fit, the trolley may jam while turning, and the visitor may cross physically while lacking permission to enter. Report geometric fit, authorization and resulting state independently. A plan with an unknown opening width should retain that uncertainty.
