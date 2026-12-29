# Charter Worlds Shared Starter-Pack Contract (v1.0.0)

World repositories such as `charter-worlds/hesperia` and `charter-worlds/tallow-fen` ship as repeatable starter packs for `charter-worlds` using three shared layers:

## 1. Versioned Canon Kit (`canon_kit` v1.0.0 + `pyproject.toml`)

- Every world repository declares `pyproject.toml` with `pyyaml`, `jsonschema`, `referencing`, and `pytest`, so `pip install -e .` works cleanly in a bare Python environment.
- Setting-agnostic record definitions live in `canon_kit/schemas/_envelope.json` (`id`, `stability`, `canon_version`, `depends_on`, `canon_refs`, `situates`, `never`, `disambiguation`, `seeds`, `aliases`, `reference_plate_uri`, `candidate_plate_uri`).
- World-specific vocabulary (palettes, art lanes, lineages, ecology) stays in each world's `canon/schemas/_<world>.json` and type schemas.
- Each world's `canon/schemas/validate.py` configures `WorldCanonConfig` and delegates schema checks, derived `depends_on` verification, non-ASCII defect scanning, and `canon_refs` / plate URI safety checks to `canon_kit.engine.validate_corpus`.

## 2. World Starter-Pack Anchor Manifest (`starter-pack.anchors.json`)

Each world repository provides `starter-pack.anchors.json` (`schemaVersion: "1.0.0"`) mapping approved `sdlab` record IDs (`judgment.status === "approved"`) to `charter-worlds` room and occupant/hotspot targets:

```json
{
  "schemaVersion": "1.0.0",
  "worldId": "tallow-fen",
  "title": "Tallow Fen Starter Pack",
  "canonDir": "canon",
  "sdlabProjects": ["sdlab-projects/tallow-fen"],
  "defaultLicense": "CC0-1.0",
  "defaultAttribution": "Tallow Fen starter pack (charter-worlds/tallow-fen)",
  "anchors": [
    {
      "recordId": "concept_mire-maw-profile_v0",
      "canonId": "mire-maw",
      "label": "Mire Maw",
      "room": "sunken-peat-shelf",
      "occupant": "mire-maw",
      "kind": "cutout-1dir",
      "frameCount": 1,
      "worldHeightMeters": 3.5,
      "palette": ["#2b2620", "#6e2b22", "#d9d2be"]
    }
  ]
}
```

## 3. `sdlab` Import Bridge (`charter-worlds bridge-starter-pack`)

```bash
charter-worlds bridge-starter-pack ../tallow-fen \
  --out ./tmp/tallow-fen/sprite-manifest.json \
  --json

charter-worlds import-sprite <project-id | init-dir> \
  --manifest ./tmp/tallow-fen/sprite-manifest.json \
  --dry-run --json
```

- When a local approved PNG exists at `sdlab-projects/<project>/<record.asset_path>`, the bridge resolves that file directly and marks `"placeholder": false`, `"sourceKind": "approved-plate"`.
- When external Hugging Face art plates are not yet downloaded, the bridge synthesizes deterministic, labeled RGBA PNG placeholder sheets and marks `"placeholder": true`, `"sourceKind": "placeholder"`, `"placeholderReason": "missing-local-asset"`, `"expectedAssetPath"`, and `"replacementHint"` so creators can swap in final art cleanly once available.
