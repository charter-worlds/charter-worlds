// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/engine-exporter.ts
// Server/CLI-only 1-click multi-engine exporter (Godot 4, Unity 6, UE5, glTF KHR_gaussian_splatting).
// Emits SH0-honest normalized splats, co-registered room.collision.glb meshes, world.cw.json,
// compile-safe engine glue scripts (zero 3rd-party plugin imports), and concise IMPORT.md guides.
// Strictly excluded from dist/player/ (0 bytes in standalone Web Player).

import { createHash } from 'node:crypto';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { buildRoomCollisionGlb } from '../shared/glb-writer.js';
import { inferRoomAcousticProfile, type RoomAcousticProfile } from '../shared/player-state.js';
import type { BundleOmittedAsset, RoomNode, WalkWorldProject } from '../shared/schema.js';
import {
  DEFAULT_SPLAT_SPAWN_POSE,
  normalizeSplatAtmosphere,
  type SplatAtmosphere,
  type SplatSpawnPose,
} from '../shared/splat-math.js';
import { auditTownReachability } from '../shared/town-audit.js';
import { computeWalkGridTransformHash, extractWalkGrid } from '../shared/walk-grid.js';
import { decodeWalkGrid } from '../shared/walk-grid-runtime.js';
import { resolveContainedPath } from './path-guard.js';
import type { ProjectStore } from './project-store.js';
import {
  bakeNormalizedSplat,
  decodeSplatSyncForBake,
  encodeBakedPlyRdf,
  encodeBakedSplatGlb,
  encodeBakedSpzV3,
} from './splat-baker.js';
import { collectExportProjectAssets } from './tar-bundle.js';
import { encodeDeterministicZip, type ZipEntryInput } from './zip-writer.js';

export type EngineExportTarget = 'godot' | 'unity' | 'ue5' | 'gltf';

export const ALLOWED_ENGINE_TARGETS: ReadonlySet<EngineExportTarget> = new Set([
  'godot',
  'unity',
  'ue5',
  'gltf',
]);

export function isEngineExportTarget(value: string): value is EngineExportTarget {
  return ALLOWED_ENGINE_TARGETS.has(value as EngineExportTarget);
}

export interface ExportEnginePackOptions {
  readonly target: EngineExportTarget;
  readonly outDir?: string;
  readonly zipPath?: string;
  readonly returnZipBuffer?: boolean;
  readonly commercialOnly?: boolean;
  readonly stripNc?: boolean;
  readonly exportedAt?: string;
}

export interface EngineWorldRoomManifest {
  readonly id: string;
  readonly name: string;
  readonly scaleKind: RoomNode['scaleKind'];
  readonly splatFile?: string;
  readonly collisionGlbFile?: string;
  readonly splatFormat?: 'ply-rdf-meters' | 'spz-v3-rub' | 'khr-gaussian-splatting-glb';
  readonly bakedCentroidRub?: [number, number, number];
  readonly shDegreeIn?: number;
  readonly shDegreeOut?: 0;
  readonly higherOrderShStripped?: boolean;
  readonly gaussianCount?: number;
  readonly prunedCount?: number;
  readonly atmosphere?: SplatAtmosphere;
  readonly acoustics: RoomAcousticProfile;
  readonly spawns: {
    readonly default: SplatSpawnPose;
    readonly entries: Record<string, SplatSpawnPose>;
  };
  readonly portals: Array<{
    readonly exitId: string;
    readonly targetRoomId?: string;
    readonly label: string;
    readonly position: [number, number, number];
    readonly triggerRadiusMeters: number;
    readonly walkThroughEnabled: boolean;
    readonly requiresFlag?: string;
    readonly lockedMessage?: string;
  }>;
  readonly hotspots: Array<{
    readonly interactableId: string;
    readonly name: string;
    readonly iconKind: string;
    readonly position: [number, number, number];
    readonly inspectText?: string;
    readonly setsFlag?: string;
    readonly requiresFlag?: string;
  }>;
  readonly exits: Array<{
    readonly id: string;
    readonly targetRoomId: string;
    readonly kind: string;
    readonly label: string;
    readonly bidirectional: boolean;
    readonly requiresFlag?: string;
  }>;
}

export interface EngineWorldManifest {
  readonly formatVersion: 1;
  readonly target: EngineExportTarget;
  readonly projectId: string;
  readonly name: string;
  readonly genre: string;
  readonly startingRoomId: string;
  readonly exportedAt: string;
  readonly commercialOnly: boolean;
  readonly omittedAssets: BundleOmittedAsset[];
  readonly rooms: EngineWorldRoomManifest[];
  readonly auditSummary: {
    readonly solvable: boolean;
    readonly roomCount: number;
    readonly bakedRoomCount: number;
    readonly reachableRoomCount: number;
    readonly discoverableCount: number;
    readonly errorCount: number;
    readonly warningCount: number;
  };
}

export interface ExportEnginePackResult {
  readonly target: EngineExportTarget;
  readonly projectId: string;
  readonly projectName: string;
  readonly fileCount: number;
  readonly bakedRoomCount: number;
  readonly outDir?: string;
  readonly zipPath?: string;
  readonly zipBuffer?: Buffer;
  readonly zipSha256?: string;
  readonly zipBytes?: number;
  readonly manifest: EngineWorldManifest;
  readonly omittedAssets: BundleOmittedAsset[];
}

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

function buildGodotPostImportScript(): string {
  return `# SPDX-License-Identifier: MIT
# Charter Worlds — Godot 4 EditorScenePostImport for room.collision.glb
# Uses ONLY built-in Godot 4 classes (zero 3rd-party plugin imports).
@tool
extends EditorScenePostImport

func _post_import(scene: Node) -> Object:
\t_walk_node(scene)
\treturn scene

func _walk_node(node: Node) -> void:
\tfor child in node.get_children():
\t\t_walk_node(child)
\tif node is MeshInstance3D and (node.name == "CW_Floor_Nav" or node.name == "CW_Wall_Collider"):
\t\tvar mi := node as MeshInstance3D
\t\tmi.create_trimesh_collision()
\t\tmi.visible = false
\telif node is Node3D and (node.name.begins_with("CW_Portal_") or node.name.begins_with("CW_Hotspot_")):
\t\tvar area := Area3D.new()
\t\tarea.name = node.name + "_Trigger"
\t\tvar shape_node := CollisionShape3D.new()
\t\tvar sphere := SphereShape3D.new()
\t\tvar extras: Variant = node.get_meta("extras", {})
\t\tsphere.radius = float(extras.get("triggerRadiusMeters", 0.75)) if extras is Dictionary else 0.75
\t\tshape_node.shape = sphere
\t\tarea.add_child(shape_node)
\t\tnode.add_child(area)
\t\tvar owner_root := node.owner if node.owner != null else node
\t\tarea.owner = owner_root
\t\tshape_node.owner = owner_root
`;
}

function buildGodotRoomControllerScript(): string {
  return `# SPDX-License-Identifier: MIT
# Charter Worlds — Godot 4 Runtime Room Trigger Controller
# Attach to your room parent Node3D alongside rooms/<id>.collision.glb and world.cw.json.
# Uses ONLY built-in Godot 4 classes (zero 3rd-party plugin imports).
class_name CharterRoomController
extends Node3D

signal portal_entered(exit_id: String, target_room_id: String, label: String, requires_flag: String)
signal hotspot_inspected(interactable_id: String, hotspot_name: String, inspect_text: String, sets_flag: String)

@export_file("*.json") var world_manifest_path: String = "world.cw.json"
@export var room_id: String = ""
@export var player_group: StringName = &"player"
@export var portal_cooldown_sec: float = 1.25
@export var interact_key: Key = KEY_E

var _manifest: Dictionary = {}
var _room_data: Dictionary = {}
var _portals_by_id: Dictionary = {}
var _hotspots_by_id: Dictionary = {}
var _portal_cooldown_until_ms: int = 0
var _active_hotspot_ids: Array[String] = []
var _wired_area_ids: Dictionary = {}

func _ready() -> void:
\t_load_world_manifest()
\t_resolve_room_data()
\t_portal_cooldown_until_ms = Time.get_ticks_msec() + int(maxf(0.0, portal_cooldown_sec) * 1000.0)
\t_wire_triggers(self)

func _load_world_manifest() -> void:
\tif world_manifest_path.is_empty() or not FileAccess.file_exists(world_manifest_path):
\t\treturn
\tvar raw := FileAccess.get_file_as_string(world_manifest_path)
\tvar parsed: Variant = JSON.parse_string(raw)
\tif parsed is Dictionary:
\t\t_manifest = parsed

func _resolve_room_data() -> void:
\tif room_id.is_empty():
\t\troom_id = _infer_room_id(self)
\tif room_id.is_empty() and _manifest.has("startingRoomId"):
\t\troom_id = str(_manifest.get("startingRoomId", ""))
\tvar rooms: Variant = _manifest.get("rooms", [])
\tif rooms is Array:
\t\tfor entry in rooms:
\t\t\tif entry is Dictionary and str(entry.get("id", "")) == room_id:
\t\t\t\t_room_data = entry
\t\t\t\tbreak
\tfor portal in _room_data.get("portals", []):
\t\tif portal is Dictionary and portal.has("exitId"):
\t\t\t_portals_by_id[str(portal["exitId"])] = portal
\tfor hotspot in _room_data.get("hotspots", []):
\t\tif hotspot is Dictionary and hotspot.has("interactableId"):
\t\t\t_hotspots_by_id[str(hotspot["interactableId"])] = hotspot

func _infer_room_id(node: Node) -> String:
\tif node.name.begins_with("CW_Room_"):
\t\treturn node.name.substr(8)
\tfor child in node.get_children():
\t\tvar found := _infer_room_id(child)
\t\tif not found.is_empty():
\t\t\treturn found
\treturn ""

func _wire_triggers(node: Node) -> void:
\tif node is Node3D:
\t\tif node.name.begins_with("CW_Portal_"):
\t\t\tvar exit_id := node.name.substr(10)
\t\t\tvar portal_meta: Dictionary = _portals_by_id.get(exit_id, {})
\t\t\tvar radius := float(portal_meta.get("triggerRadiusMeters", 0.75))
\t\t\tvar area := _ensure_trigger_area(node as Node3D, radius)
\t\t\tvar iid := area.get_instance_id()
\t\t\tif not _wired_area_ids.has(iid):
\t\t\t\t_wired_area_ids[iid] = true
\t\t\t\tarea.body_entered.connect(_on_portal_body_entered.bind(exit_id))
\t\telif node.name.begins_with("CW_Hotspot_"):
\t\t\tvar interactable_id := node.name.substr(11)
\t\t\tvar area := _ensure_trigger_area(node as Node3D, 0.9)
\t\t\tvar iid := area.get_instance_id()
\t\t\tif not _wired_area_ids.has(iid):
\t\t\t\t_wired_area_ids[iid] = true
\t\t\t\tarea.body_entered.connect(_on_hotspot_body_entered.bind(interactable_id))
\t\t\t\tarea.body_exited.connect(_on_hotspot_body_exited.bind(interactable_id))
\tfor child in node.get_children():
\t\t_wire_triggers(child)

func _ensure_trigger_area(marker: Node3D, default_radius: float) -> Area3D:
\tvar existing := marker.get_node_or_null(marker.name + "_Trigger")
\tif existing is Area3D:
\t\treturn existing as Area3D
\tfor child in marker.get_children():
\t\tif child is Area3D:
\t\t\treturn child as Area3D
\tvar area := Area3D.new()
\tarea.name = marker.name + "_Trigger"
\tvar shape_node := CollisionShape3D.new()
\tvar sphere := SphereShape3D.new()
\tsphere.radius = maxf(0.25, default_radius)
\tshape_node.shape = sphere
\tarea.add_child(shape_node)
\tmarker.add_child(area)
\treturn area

func _is_player_body(body: Node) -> bool:
\tif body == null:
\t\treturn false
\tif not player_group.is_empty() and body.is_in_group(player_group):
\t\treturn true
\treturn body is CharacterBody3D

func _on_portal_body_entered(body: Node, exit_id: String) -> void:
\tif not _is_player_body(body):
\t\treturn
\tvar now_ms := Time.get_ticks_msec()
\tif now_ms < _portal_cooldown_until_ms:
\t\treturn
\tvar portal: Dictionary = _portals_by_id.get(exit_id, {})
\tif portal.has("walkThroughEnabled") and not bool(portal["walkThroughEnabled"]):
\t\treturn
\t_portal_cooldown_until_ms = now_ms + int(maxf(0.0, portal_cooldown_sec) * 1000.0)
\tportal_entered.emit(
\t\texit_id,
\t\tstr(portal.get("targetRoomId", "")),
\t\tstr(portal.get("label", exit_id)),
\t\tstr(portal.get("requiresFlag", ""))
\t)

func _on_hotspot_body_entered(body: Node, interactable_id: String) -> void:
\tif not _is_player_body(body):
\t\treturn
\tif not _active_hotspot_ids.has(interactable_id):
\t\t_active_hotspot_ids.append(interactable_id)

func _on_hotspot_body_exited(body: Node, interactable_id: String) -> void:
\tif not _is_player_body(body):
\t\treturn
\t_active_hotspot_ids.erase(interactable_id)

func _unhandled_input(event: InputEvent) -> void:
\tif event is InputEventKey and event.pressed and not event.echo and event.keycode == interact_key:
\t\tif inspect_active_hotspot():
\t\t\tget_viewport().set_input_as_handled()

func inspect_active_hotspot() -> bool:
\tif _active_hotspot_ids.is_empty():
\t\treturn false
\tvar interactable_id: String = _active_hotspot_ids[_active_hotspot_ids.size() - 1]
\tvar hotspot: Dictionary = _hotspots_by_id.get(interactable_id, {})
\thotspot_inspected.emit(
\t\tinteractable_id,
\t\tstr(hotspot.get("name", interactable_id)),
\t\tstr(hotspot.get("inspectText", "")),
\t\tstr(hotspot.get("setsFlag", ""))
\t)
\treturn true
`;
}

function buildUnitySetupScript(): string {
  return `// SPDX-License-Identifier: MIT
// Charter Worlds — Unity 6 Editor Collision & Marker Helper
// Uses ONLY UnityEngine + UnityEditor (zero 3rd-party Gaussian Splat assembly references).
#if UNITY_EDITOR
using UnityEditor;
using UnityEngine;

public static class CharterWorldSetup
{
    [MenuItem("Tools/Charter Worlds/Configure Selected Room Collision")]
    public static void ConfigureSelectedRoomCollision()
    {
        var root = Selection.activeGameObject;
        if (root == null)
        {
            Debug.LogWarning("[Charter Worlds] Select an imported *.collision.glb GameObject in the Hierarchy first.");
            return;
        }

        int collidersAdded = 0;
        int triggersConfigured = 0;
        foreach (var tr in root.GetComponentsInChildren<Transform>(true))
        {
            if (tr.name == "CW_Floor_Nav" || tr.name == "CW_Wall_Collider")
            {
                var mf = tr.GetComponent<MeshFilter>();
                if (mf != null && mf.sharedMesh != null)
                {
                    var mc = tr.GetComponent<MeshCollider>();
                    if (mc == null) mc = tr.gameObject.AddComponent<MeshCollider>();
                    mc.sharedMesh = mf.sharedMesh;
                    collidersAdded++;
                }
                var mr = tr.GetComponent<MeshRenderer>();
                if (mr != null) mr.enabled = false;
            }
            else if (tr.name.StartsWith("CW_Portal_") || tr.name.StartsWith("CW_Hotspot_"))
            {
                var sc = tr.GetComponent<SphereCollider>();
                if (sc == null) sc = tr.gameObject.AddComponent<SphereCollider>();
                sc.isTrigger = true;
                sc.radius = tr.name.StartsWith("CW_Portal_") ? 0.75f : 0.6f;
                triggersConfigured++;
            }
        }
        Debug.Log($"[Charter Worlds] Configured {collidersAdded} MeshCollider(s) and {triggersConfigured} trigger marker(s) on '{root.name}'.");
    }
}
#endif
`;
}

function buildUnityRoomTriggersScript(): string {
  return `// SPDX-License-Identifier: MIT
// Charter Worlds — Unity 6 Runtime Room Trigger Controller
// Uses ONLY built-in UnityEngine namespaces (zero 3rd-party splat package dependencies).
using System;
using System.Collections.Generic;
using System.IO;
using UnityEngine;
using UnityEngine.Events;

public class CharterRoomTriggers : MonoBehaviour
{
    [Serializable]
    public class PortalEnteredEvent : UnityEvent<string, string, string, string> { }

    [Serializable]
    public class HotspotInspectedEvent : UnityEvent<string, string, string, string> { }

    [Serializable]
    private class WorldManifest
    {
        public int formatVersion;
        public string startingRoomId;
        public RoomManifest[] rooms;
    }

    [Serializable]
    private class RoomManifest
    {
        public string id;
        public string name;
        public PortalManifest[] portals;
        public HotspotManifest[] hotspots;
    }

    [Serializable]
    private class PortalManifest
    {
        public string exitId;
        public string targetRoomId;
        public string label;
        public float triggerRadiusMeters = 0.75f;
        public bool walkThroughEnabled = true;
        public string requiresFlag;
    }

    [Serializable]
    private class HotspotManifest
    {
        public string interactableId;
        public string name;
        public string iconKind;
        public string inspectText;
        public string setsFlag;
        public string requiresFlag;
    }

    [Header("Charter Worlds Manifest")]
    [Tooltip("Path to world.cw.json (absolute or relative to Application.streamingAssetsPath / Application.dataPath).")]
    public string worldManifestPath = "world.cw.json";

    [Tooltip("Room ID inside world.cw.json. Leave blank to auto-detect from CW_Room_<id> or startingRoomId.")]
    public string roomId = "";

    [Tooltip("Player tag checked on trigger overlap (falls back to CharacterController if empty).")]
    public string playerTag = "Player";

    [Tooltip("Seconds of cooldown hysteresis after entering a room or firing a portal trigger.")]
    public float portalCooldownSeconds = 1.25f;

    [Tooltip("Key used to inspect an active CW_Hotspot_* marker when Legacy Input is enabled.")]
    public KeyCode interactKey = KeyCode.E;

    [Header("Runtime Events")]
    [Tooltip("Invoked with (exitId, targetRoomId, label, requiresFlag).")]
    public PortalEnteredEvent onPortalEntered = new PortalEnteredEvent();

    [Tooltip("Invoked with (interactableId, hotspotName, inspectText, setsFlag).")]
    public HotspotInspectedEvent onHotspotInspected = new HotspotInspectedEvent();

    private readonly Dictionary<string, PortalManifest> _portalsById = new Dictionary<string, PortalManifest>();
    private readonly Dictionary<string, HotspotManifest> _hotspotsById = new Dictionary<string, HotspotManifest>();
    private readonly List<string> _activeHotspots = new List<string>();
    private float _portalCooldownUntil;

    private void Start()
    {
        LoadManifest();
        _portalCooldownUntil = Time.time + Mathf.Max(0f, portalCooldownSeconds);
        WireMarkerTriggers();
    }

    private void Update()
    {
#if ENABLE_LEGACY_INPUT_MANAGER
        if (_activeHotspots.Count > 0 && Input.GetKeyDown(interactKey))
        {
            InspectActiveHotspot();
        }
#endif
    }

    /// <summary>Inspects the active nearby hotspot (call from Unity Input System or UI button).</summary>
    public bool InspectActiveHotspot()
    {
        if (_activeHotspots.Count == 0)
        {
            return false;
        }
        var id = _activeHotspots[_activeHotspots.Count - 1];
        _hotspotsById.TryGetValue(id, out var hs);
        onHotspotInspected?.Invoke(
            id,
            hs != null && !string.IsNullOrEmpty(hs.name) ? hs.name : id,
            hs != null && hs.inspectText != null ? hs.inspectText : "",
            hs != null && hs.setsFlag != null ? hs.setsFlag : ""
        );
        return true;
    }

    private void OnTriggerEnter(Collider other)
    {
        if (name.StartsWith("CW_Portal_", StringComparison.Ordinal))
        {
            NotifyPortalEnter(name.Substring(10), other);
        }
        else if (name.StartsWith("CW_Hotspot_", StringComparison.Ordinal))
        {
            NotifyHotspotEnter(name.Substring(11), other);
        }
    }

    private void OnTriggerExit(Collider other)
    {
        if (name.StartsWith("CW_Hotspot_", StringComparison.Ordinal))
        {
            NotifyHotspotExit(name.Substring(11), other);
        }
    }

    internal void NotifyPortalEnter(string exitId, Collider other)
    {
        if (!IsPlayerCollider(other) || Time.time < _portalCooldownUntil)
        {
            return;
        }
        _portalsById.TryGetValue(exitId, out var portal);
        if (portal != null && !portal.walkThroughEnabled)
        {
            return;
        }
        _portalCooldownUntil = Time.time + Mathf.Max(0f, portalCooldownSeconds);
        onPortalEntered?.Invoke(
            exitId,
            portal != null && portal.targetRoomId != null ? portal.targetRoomId : "",
            portal != null && !string.IsNullOrEmpty(portal.label) ? portal.label : exitId,
            portal != null && portal.requiresFlag != null ? portal.requiresFlag : ""
        );
    }

    internal void NotifyHotspotEnter(string interactableId, Collider other)
    {
        if (!IsPlayerCollider(other))
        {
            return;
        }
        if (!_activeHotspots.Contains(interactableId))
        {
            _activeHotspots.Add(interactableId);
        }
    }

    internal void NotifyHotspotExit(string interactableId, Collider other)
    {
        if (!IsPlayerCollider(other))
        {
            return;
        }
        _activeHotspots.Remove(interactableId);
    }

    private bool IsPlayerCollider(Collider other)
    {
        if (other == null)
        {
            return false;
        }
        if (!string.IsNullOrEmpty(playerTag) && other.CompareTag(playerTag))
        {
            return true;
        }
        return other.GetComponent<CharacterController>() != null;
    }

    private void LoadManifest()
    {
        var resolvedPath = ResolveManifestPath(worldManifestPath);
        if (string.IsNullOrEmpty(resolvedPath) || !File.Exists(resolvedPath))
        {
            return;
        }
        var manifest = JsonUtility.FromJson<WorldManifest>(File.ReadAllText(resolvedPath));
        if (manifest == null || manifest.rooms == null)
        {
            return;
        }
        if (string.IsNullOrEmpty(roomId))
        {
            foreach (var tr in GetComponentsInChildren<Transform>(true))
            {
                if (tr.name.StartsWith("CW_Room_", StringComparison.Ordinal))
                {
                    roomId = tr.name.Substring(8);
                    break;
                }
            }
        }
        if (string.IsNullOrEmpty(roomId))
        {
            roomId = manifest.startingRoomId;
        }
        foreach (var room in manifest.rooms)
        {
            if (room == null || room.id != roomId)
            {
                continue;
            }
            if (room.portals != null)
            {
                foreach (var p in room.portals)
                {
                    if (p != null && !string.IsNullOrEmpty(p.exitId))
                    {
                        _portalsById[p.exitId] = p;
                    }
                }
            }
            if (room.hotspots != null)
            {
                foreach (var h in room.hotspots)
                {
                    if (h != null && !string.IsNullOrEmpty(h.interactableId))
                    {
                        _hotspotsById[h.interactableId] = h;
                    }
                }
            }
            break;
        }
    }

    private static string ResolveManifestPath(string rawPath)
    {
        if (string.IsNullOrEmpty(rawPath))
        {
            return null;
        }
        if (File.Exists(rawPath))
        {
            return rawPath;
        }
        var inStreaming = Path.Combine(Application.streamingAssetsPath, rawPath);
        if (File.Exists(inStreaming))
        {
            return inStreaming;
        }
        var inAssets = Path.Combine(Application.dataPath, rawPath);
        return File.Exists(inAssets) ? inAssets : null;
    }

    private void WireMarkerTriggers()
    {
        foreach (var tr in GetComponentsInChildren<Transform>(true))
        {
            if (tr == transform)
            {
                continue;
            }
            if (tr.name.StartsWith("CW_Portal_", StringComparison.Ordinal))
            {
                var exitId = tr.name.Substring(10);
                var radius = _portalsById.TryGetValue(exitId, out var p) && p.triggerRadiusMeters > 0.1f
                    ? p.triggerRadiusMeters
                    : 0.75f;
                AttachRelay(tr.gameObject, true, exitId, radius);
            }
            else if (tr.name.StartsWith("CW_Hotspot_", StringComparison.Ordinal))
            {
                var interactableId = tr.name.Substring(11);
                AttachRelay(tr.gameObject, false, interactableId, 0.75f);
            }
        }
    }

    private void AttachRelay(GameObject target, bool isPortal, string markerId, float radius)
    {
        var sc = target.GetComponent<SphereCollider>();
        if (sc == null)
        {
            sc = target.AddComponent<SphereCollider>();
        }
        sc.isTrigger = true;
        sc.radius = radius;

        var relay = target.GetComponent<CharterTriggerForwarder>();
        if (relay == null)
        {
            relay = target.AddComponent<CharterTriggerForwarder>();
        }
        relay.Bind(this, isPortal, markerId);
    }
}

[AddComponentMenu("")]
public class CharterTriggerForwarder : MonoBehaviour
{
    private CharterRoomTriggers _owner;
    private bool _isPortal;
    private string _markerId;

    internal void Bind(CharterRoomTriggers owner, bool isPortal, string markerId)
    {
        _owner = owner;
        _isPortal = isPortal;
        _markerId = markerId;
    }

    private void OnTriggerEnter(Collider other)
    {
        if (_owner == null)
        {
            return;
        }
        if (_isPortal)
        {
            _owner.NotifyPortalEnter(_markerId, other);
        }
        else
        {
            _owner.NotifyHotspotEnter(_markerId, other);
        }
    }

    private void OnTriggerExit(Collider other)
    {
        if (_owner == null || _isPortal)
        {
            return;
        }
        _owner.NotifyHotspotExit(_markerId, other);
    }
}
`;
}

function buildUe5ImportScript(projectId: string): string {
  return `# SPDX-License-Identifier: MIT
# Charter Worlds — Unreal Engine 5 Editor Python Importer & Trigger Spawner
# Uses ONLY standard 'unreal', 'json', and 'os' modules (zero 3rd-party plugin imports).
# Imports rooms/<id>.collision.glb and spawns a PlayerStart at CW_Spawn plus tagged TriggerBox
# actors ('cw:portal:<to>', 'cw:hotspot:<id>') at every CW_* spatial marker in the active level.
import json
import os
import unreal

PACK_DIR = os.path.dirname(os.path.abspath(__file__))
DEST_CONTENT = "/Game/CharterWorlds/${projectId.replace(/[^a-zA-Z0-9_]/g, '_')}"


def rub_meters_to_ue_cm(pos):
    """Converts Charter Worlds glTF/RUB meters [x_right, y_up, z_back] to UE5 LH +Z-up cm."""
    x_m, y_m, z_m = float(pos[0]), float(pos[1]), float(pos[2])
    return unreal.Vector(-z_m * 100.0, x_m * 100.0, y_m * 100.0)


def yaw_deg_to_ue_rotator(yaw_deg):
    """Maps RUB +Y-up yaw degrees to UE5 +Z-up yaw degrees."""
    return unreal.Rotator(0.0, 0.0, -float(yaw_deg))


def _spawn_actor(actor_cls, location, rotation):
    actor_sub = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    if actor_sub is not None:
        return actor_sub.spawn_actor_from_class(actor_cls, location, rotation)
    return unreal.EditorLevelLibrary.spawn_actor_from_class(actor_cls, location, rotation)


def _find_level_marker_locations():
    """Returns {actor_label: (location, rotation)} for any CW_* markers already placed in the level."""
    markers = {}
    actor_sub = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    if actor_sub is None:
        return markers
    for actor in actor_sub.get_all_level_actors():
        label = actor.get_actor_label()
        if label == "CW_Spawn" or label.startswith("CW_Portal_") or label.startswith("CW_Hotspot_"):
            markers[label] = (actor.get_actor_location(), actor.get_actor_rotation())
    return markers


def spawn_room_triggers(room, marker_overrides=None):
    """Spawns PlayerStart at CW_Spawn and tagged TriggerBox actors at every CW_Portal_* / CW_Hotspot_*."""
    markers = marker_overrides if marker_overrides is not None else _find_level_marker_locations()
    room_id = room.get("id", "room")
    spawned = 0

    default_spawn = room.get("spawns", {}).get("default")
    if default_spawn and default_spawn.get("position"):
        if "CW_Spawn" in markers:
            loc, rot = markers["CW_Spawn"]
        else:
            loc = rub_meters_to_ue_cm(default_spawn["position"])
            rot = yaw_deg_to_ue_rotator(default_spawn.get("yawDeg", 0.0))
        ps = _spawn_actor(unreal.PlayerStart, loc, rot)
        if ps is not None:
            ps.set_actor_label(f"CW_Spawn_{room_id}")
            ps.tags = [unreal.Name(f"cw:room:{room_id}"), unreal.Name("cw:spawn")]
            spawned += 1

    for portal in room.get("portals", []):
        exit_id = portal.get("exitId", "exit")
        target_room = portal.get("targetRoomId") or exit_id
        marker_name = f"CW_Portal_{exit_id}"
        if marker_name in markers:
            loc, _ = markers[marker_name]
        else:
            loc = rub_meters_to_ue_cm(portal.get("position", [0.0, 0.0, 0.0]))
        tb = _spawn_actor(unreal.TriggerBox, loc, unreal.Rotator(0.0, 0.0, 0.0))
        if tb is not None:
            tb.set_actor_label(marker_name)
            radius_cm = max(25.0, float(portal.get("triggerRadiusMeters", 0.75)) * 100.0)
            box_comp = tb.get_component_by_class(unreal.BoxComponent)
            if box_comp is not None:
                box_comp.set_box_extent(unreal.Vector(radius_cm, radius_cm, 120.0))
            tags = [
                unreal.Name(f"cw:room:{room_id}"),
                unreal.Name(f"cw:portal:{target_room}"),
                unreal.Name(f"cw:exit:{exit_id}"),
            ]
            if portal.get("requiresFlag"):
                tags.append(unreal.Name(f"cw:requires:{portal['requiresFlag']}"))
            tb.tags = tags
            spawned += 1

    for hotspot in room.get("hotspots", []):
        ia_id = hotspot.get("interactableId", "hotspot")
        marker_name = f"CW_Hotspot_{ia_id}"
        if marker_name in markers:
            loc, _ = markers[marker_name]
        else:
            loc = rub_meters_to_ue_cm(hotspot.get("position", [0.0, 0.0, 0.0]))
        tb = _spawn_actor(unreal.TriggerBox, loc, unreal.Rotator(0.0, 0.0, 0.0))
        if tb is not None:
            tb.set_actor_label(marker_name)
            box_comp = tb.get_component_by_class(unreal.BoxComponent)
            if box_comp is not None:
                box_comp.set_box_extent(unreal.Vector(65.0, 65.0, 110.0))
            tags = [
                unreal.Name(f"cw:room:{room_id}"),
                unreal.Name(f"cw:hotspot:{ia_id}"),
            ]
            if hotspot.get("setsFlag"):
                tags.append(unreal.Name(f"cw:sets:{hotspot['setsFlag']}"))
            tb.tags = tags
            spawned += 1

    return spawned


def import_charter_world(target_room_id=None):
    manifest_path = os.path.join(PACK_DIR, "world.cw.json")
    with open(manifest_path, "r", encoding="utf-8") as fh:
        manifest = json.load(fh)

    asset_tools = unreal.AssetToolsHelpers.get_asset_tools()
    tasks = []
    for room in manifest.get("rooms", []):
        col_rel = room.get("collisionGlbFile")
        if not col_rel:
            continue
        col_abs = os.path.normpath(os.path.join(PACK_DIR, col_rel))
        if not os.path.exists(col_abs):
            continue
        task = unreal.AssetImportTask()
        task.filename = col_abs
        task.destination_path = DEST_CONTENT
        task.automated = True
        task.replace_existing = True
        task.save = True
        tasks.append(task)

    if tasks:
        asset_tools.import_asset_tasks(tasks)
        unreal.log(f"[Charter Worlds] Imported {len(tasks)} collision GLB room(s) into {DEST_CONTENT}.")
    else:
        unreal.log_warning("[Charter Worlds] No collision GLB files found in world.cw.json.")

    active_room_id = target_room_id or manifest.get("startingRoomId")
    level_markers = _find_level_marker_locations()
    total_spawned = 0
    for room in manifest.get("rooms", []):
        if active_room_id and room.get("id") != active_room_id:
            continue
        total_spawned += spawn_room_triggers(room, marker_overrides=level_markers)
    unreal.log(
        f"[Charter Worlds] Spawned {total_spawned} PlayerStart / TriggerBox marker actor(s) for room '{active_room_id}'."
    )


if __name__ == "__main__":
    import_charter_world()
`;
}

function buildImportGuideMarkdown(
  target: EngineExportTarget,
  project: WalkWorldProject,
  rooms: readonly EngineWorldRoomManifest[],
): string {
  const bakedRooms = rooms.filter((r) => Boolean(r.splatFile));
  const roomList =
    bakedRooms.length > 0
      ? bakedRooms
          .map((r) => {
            const c = r.bakedCentroidRub
              ? `[${r.bakedCentroidRub[0].toFixed(3)}, ${r.bakedCentroidRub[1].toFixed(3)}, ${r.bakedCentroidRub[2].toFixed(3)}]`
              : '[0, 0, 0]';
            return `- **${r.name}** (\`${r.id}\`): \`${r.splatFile}\` + \`${r.collisionGlbFile}\` · \`bakedCentroidRub\`: \`${c}\` (${r.gaussianCount?.toLocaleString() ?? 0} splats, SH0)`;
          })
          .join('\n')
      : '- No rooms in this export contain baked 3DGS splats.';

  if (target === 'godot') {
    return `# Charter Worlds -> Godot 4 Import Guide (${project.name})

## Pack Contents
- \`world.cw.json\` — Room metadata, spawn/entry poses, portals, hotspots, acoustics, atmosphere, and exact \`bakedCentroidRub\` offsets.
- \`rooms/<id>.ply\` — Destructively normalized SH0-honest 3DGS splats in canonical COLMAP **RDF** (\`+X\` Right, \`+Y\` Down, \`+Z\` Forward, meters).
- \`rooms/<id>.collision.glb\` — Co-registered glTF 2.0 RH \`+Y\`-up collision (\`CW_Floor_Nav\`, \`CW_Wall_Collider\`) and spatial markers (\`CW_Spawn\`, \`CW_Entry_*\`, \`CW_Portal_*\`, \`CW_Hotspot_*\`).
- \`charter_collision_post_import.gd\` — Built-in Godot 4 \`EditorScenePostImport\` script (zero 3rd-party dependencies).
- \`CharterRoomController.gd\` — Ready-to-attach \`Node3D\` runtime trigger controller reading \`world.cw.json\` and emitting \`portal_entered\` (with cooldown hysteresis) and \`hotspot_inspected\` (\`[E]\`) signals (zero 3rd-party dependencies).

## Rooms Included
${roomList}

## Step-by-Step Setup
1. Copy \`rooms/\`, \`world.cw.json\`, \`charter_collision_post_import.gd\`, and \`CharterRoomController.gd\` into your Godot 4 project (\`res://worlds/${project.id}/\`).
2. Select each \`rooms/<id>.collision.glb\` in the FileSystem dock -> **Import** tab -> assign **Import Script -> Path** to \`charter_collision_post_import.gd\` -> click **Reimport**.
3. **GDGS v3.3.0 (\`godot-gaussian-splatting\`) Alignment Notes:**
   - **Remove \`.glb\` from GDGS import extensions** in Project Settings so Godot's native glTF importer processes \`.collision.glb\` cleanly.
   - GDGS v3.3.0 auto-centers imported \`.ply\` clouds around their geometric centroid. Set each GDGS splat node's \`position\` to its exact \`bakedCentroidRub\` vector from \`world.cw.json\` so the visual splats register 1:1 with \`rooms/<id>.collision.glb\` at \`(0, 0, 0)\`.
4. Place both the splat node and \`rooms/<id>.collision.glb\` under a parent \`Node3D\`, attach \`CharterRoomController.gd\` to that parent, point \`world_manifest_path\` to \`world.cw.json\`, and connect \`portal_entered\` and \`hotspot_inspected\` to your room-transition / UI script.
5. Read \`atmosphere.fogColor\` / \`atmosphere.fogDensity\` from \`world.cw.json\` into a Godot \`WorldEnvironment\` Fog resource if desired.
`;
  }

  if (target === 'unity') {
    return `# Charter Worlds -> Unity 6 Import Guide (${project.name})

## Pack Contents
- \`world.cw.json\` — Room metadata, spawns, portals, hotspots, acoustics, atmosphere, and SH0 provenance.
- \`StreamingAssets/CharterWorlds/<id>.spz\` — Destructively normalized SH0-honest Niantic **SPZ v3** (\`RUB\` \`+X\` Right, \`+Y\` Up, \`-Z\` Forward, meters).
- \`Collisions/<id>.collision.glb\` — Co-registered glTF 2.0 RH \`+Y\`-up collision (\`CW_Floor_Nav\`, \`CW_Wall_Collider\`) and spatial marker nodes.
- \`Editor/CharterWorldSetup.cs\` — Compile-safe \`#if UNITY_EDITOR\` setup script using ONLY \`UnityEngine\` + \`UnityEditor\` (zero 3rd-party splat assembly references).
- \`Scripts/CharterRoomTriggers.cs\` — Pure \`UnityEngine\` runtime \`MonoBehaviour\` reading \`world.cw.json\` and wiring \`OnTriggerEnter\` portal transitions (with cooldown hysteresis) and \`[E]\` hotspot \`UnityEvent\`s (zero 3rd-party splat package \`using\` directives).

## Rooms Included
${roomList}

## Step-by-Step Setup
1. Copy \`StreamingAssets/\`, \`Collisions/\`, \`Editor/CharterWorldSetup.cs\`, \`Scripts/CharterRoomTriggers.cs\`, and \`world.cw.json\` into your Unity \`Assets/\` folder.
2. Import \`Collisions/<id>.collision.glb\` via Unity **glTFast** (\`com.unity.cloud.gltfast\`), drag it into your scene at \`(0, 0, 0)\`, select it, and run **Tools -> Charter Worlds -> Configure Selected Room Collision**.
3. Attach \`CharterRoomTriggers\` (\`Scripts/CharterRoomTriggers.cs\`) to the imported room root GameObject, point \`worldManifestPath\` to \`world.cw.json\`, and bind \`onPortalEntered\` and \`onHotspotInspected\` in the Inspector (tag your player \`"Player"\` or use a \`CharacterController\`).
4. **Gaussian Splat Plugin Alignment Notes:**
   - **\`arloopa/UnitySplats\` + \`glTFast\`:** Both load standard right-handed \`+Y\`-up glTF/SPZ; if your \`glTFast\` import rotates the root by \`180°\` around \`+Y\`, apply a matching \`180°\` Y-yaw offset to the splat container so splats and \`Collisions/<id>.collision.glb\` align 1:1.
   - **\`aras-p/UnityGaussianSplatting\`:** Expects COLMAP Y-down orientation; set the splat object rotation to \`Euler(0, 0, 180)\` (or re-export via \`--target godot\` for canonical COLMAP \`.ply\`).
`;
  }

  if (target === 'ue5') {
    return `# Charter Worlds -> Unreal Engine 5 Import Guide (${project.name})

## Pack Contents
- \`world.cw.json\` — Room metadata, spawns, portals, hotspots, acoustics, atmosphere, and SH0 provenance.
- \`rooms/<id>.ply\` — Destructively normalized SH0-honest 3DGS splats in canonical COLMAP **RDF meters** (NEVER pre-scaled x100 or pre-rotated to \`+Z\`-up — UE5 3DGS plugins convert meters -> cm and \`Y -> Z\` natively on import), with \`alpha < 0.02\` pruned to prevent UE5 TSR ghosting.
- \`rooms/<id>.collision.glb\` — Co-registered glTF 2.0 collision (\`CW_Floor_Nav\`, \`CW_Wall_Collider\`) and spatial marker nodes.
- \`import_charter_world.py\` — Built-in UE5 Editor Python script (uses ONLY \`unreal\`, \`json\`, \`os\`). Imports collision GLBs and spawns a \`PlayerStart\` at \`CW_Spawn\` plus tagged \`TriggerBox\` actors (\`cw:portal:<to>\`, \`cw:hotspot:<id>\`) at every \`CW_*\` marker.

## Rooms Included
${roomList}

## Step-by-Step Setup
1. Enable Unreal Engine's built-in **Python Editor Script Plugin** and **glTF Importer**.
2. In the UE5 Output Log (switched to **Python**), execute \`import_charter_world.py\` to import \`rooms/<id>.collision.glb\` into \`/Game/CharterWorlds/\` and spawn \`PlayerStart\` (\`CW_Spawn\`) plus tagged \`TriggerBox\` actors (\`cw:portal:<to>\`, \`cw:hotspot:<id>\`) in your active level.
3. Import \`rooms/<id>.ply\` using your preferred UE5 3DGS plugin (e.g., XVERSE / Luma / Niagara 3DGS) at its default COLMAP meter import settings — do not disable automatic cm (\`x100\`) or \`+Z\`-up conversion.
4. Place the collision room and splat actor at the same world origin \`(0, 0, 0)\` and configure **Collision Complexity -> Use Complex Collision As Simple** on \`CW_Floor_Nav\` and \`CW_Wall_Collider\`.

## 3-Step Blueprint Overlap Wiring (UE 5.4–5.7)
1. In your **Player Character Blueprint**, add an **Event ActorBeginOverlap** node and loop over \`Other Actor -> Tags\` (\`For Each Loop\`).
2. Convert each \`Name\` tag to \`String\` and branch on **Starts With** \`"cw:portal:"\` -> use **Right Chop** (count \`10\`) to read the target \`<roomId>\`, then call **Open Level (by Name)** or teleport to that room's \`CW_Entry_*\` marker (guard with a \`1.25 s\` **Do Once + Delay** reset).
3. Branch on **Starts With** \`"cw:hotspot:"\` -> use **Right Chop** (count \`11\`) to store the active \`<interactableId>\` on overlap begin (clear on **Event ActorEndOverlap**), and bind your \`E\` **Enhanced Input Action** to display its \`inspectText\` from \`world.cw.json\`.
`;
  }

  return `# Charter Worlds -> glTF 2.0 (KHR_gaussian_splatting) Import Guide (${project.name})

## Pack Contents
- \`world.cw.json\` — Room metadata, spawns, portals, hotspots, acoustics, atmosphere, and SH0 provenance.
- \`rooms/<id>.splat.glb\` — Ratified Khronos **\`KHR_gaussian_splatting\`** binary glTF 2.0 (\`RUB\` RH \`+Y\`-up meters, \`(x, y, z, w)\` \`ROTATION\`, linear \`SCALE\`, post-sigmoid \`OPACITY\`, \`SH_DEGREE_0_COEF_0\`, plus normalized \`COLOR_0\` fallback; declared in \`extensionsUsed\` only).
- \`rooms/<id>.collision.glb\` — Co-registered glTF 2.0 collision (\`CW_Floor_Nav\`, \`CW_Wall_Collider\`) and spatial marker nodes in the exact same vertex coordinate frame.

## Rooms Included
${roomList}

## Zero-Offset Identity Registration
Both \`rooms/<id>.splat.glb\` and \`rooms/<id>.collision.glb\` share an **exact \`Identity\` \`(0, 0, 0)\` RH \`+Y\`-up meter coordinate space**. Import both into **Blender 5.3+**, **PlayCanvas**, **\`shiena/godot-gsplat\`**, or **\`arloopa/UnitySplats\`** at transform \`(0, 0, 0)\` with zero rotation, scale, or centroid offsets required.
`;
}

/**
 * Exports a co-registered multi-engine asset pack (`godot`, `unity`, `ue5`, or `gltf`) to a folder
 * (`--out`) and/or deterministic PKZIP archive (`--zip` / in-memory buffer for Studio HTTP download).
 * Enforces identical `--commercial-only` / `--strip-nc` SPDX license gates as `.cwbundle.tgz`.
 */
export function exportEnginePack(
  store: ProjectStore,
  projectId: string,
  options: ExportEnginePackOptions,
): ExportEnginePackResult {
  const { target } = options;
  if (!isEngineExportTarget(target)) {
    throw new Error(
      `Unsupported engine export target "${String(target)}" (expected godot, unity, ue5, or gltf)`,
    );
  }

  const exportedAt = options.exportedAt ?? '2026-12-10T00:00:00.000Z';
  const collected = collectExportProjectAssets(store, projectId, {
    commercialOnly: options.commercialOnly,
    stripNc: options.stripNc,
    exportedAt,
  });

  const project = collected.project;
  const audit = auditTownReachability(project);
  const byPath = new Map<string, Buffer>();
  const roomManifests: EngineWorldRoomManifest[] = [];
  let bakedRoomCount = 0;

  for (const room of project.rooms) {
    const splat = room.neural.bakedSplat;
    const roomExits = project.exits.filter(
      (e) => e.fromRoomId === room.id || (e.bidirectional && e.toRoomId === room.id),
    );
    const exitById = new Map(roomExits.map((e) => [e.id, e]));
    const interactableById = new Map(room.interactables.map((ia) => [ia.id, ia]));

    let splatFile: string | undefined;
    let collisionGlbFile: string | undefined;
    let splatFormat: EngineWorldRoomManifest['splatFormat'];
    let bakedCentroidRub: [number, number, number] | undefined;
    let shDegreeIn: number | undefined;
    let shDegreeOut: 0 | undefined;
    let higherOrderShStripped: boolean | undefined;
    let gaussianCount: number | undefined;
    let prunedCount: number | undefined;

    if (splat) {
      const rawSplatAsset = collected.assetEntries.get(splat.relativePath);
      if (rawSplatAsset) {
        const decodedSource = decodeSplatSyncForBake(rawSplatAsset.data, splat.format);
        const baked = bakeNormalizedSplat(decodedSource.cloud, {
          transform: splat.transform,
          cropBox: splat.cropBox,
          atmosphere: splat.atmosphere,
          pruneAlphaBelow: target === 'ue5' ? 0.02 : 0,
          shDegreeIn: decodedSource.shDegreeIn,
        });

        let splatBuf: Buffer;
        if (target === 'godot') {
          splatFile = `rooms/${room.id}.ply`;
          collisionGlbFile = `rooms/${room.id}.collision.glb`;
          splatFormat = 'ply-rdf-meters';
          splatBuf = encodeBakedPlyRdf(baked.cloud);
        } else if (target === 'unity') {
          splatFile = `StreamingAssets/CharterWorlds/${room.id}.spz`;
          collisionGlbFile = `Collisions/${room.id}.collision.glb`;
          splatFormat = 'spz-v3-rub';
          splatBuf = encodeBakedSpzV3(baked.cloud);
        } else if (target === 'ue5') {
          splatFile = `rooms/${room.id}.ply`;
          collisionGlbFile = `rooms/${room.id}.collision.glb`;
          splatFormat = 'ply-rdf-meters';
          splatBuf = encodeBakedPlyRdf(baked.cloud);
        } else {
          splatFile = `rooms/${room.id}.splat.glb`;
          collisionGlbFile = `rooms/${room.id}.collision.glb`;
          splatFormat = 'khr-gaussian-splatting-glb';
          splatBuf = Buffer.from(encodeBakedSplatGlb(baked.cloud, room.id));
        }
        byPath.set(splatFile, splatBuf);

        // Reuse fresh WalkGrid or auto-extract on-the-fly so every 3DGS room always ships room.collision.glb
        const expectedHash = computeWalkGridTransformHash(
          splat.transform,
          splat.cropBox,
          splat.captureEnvelope,
        );
        const existingGrid = splat.walkGrid;
        let walkGridData = existingGrid;
        let decodedGrid =
          existingGrid && existingGrid.sourceTransformHash === expectedHash
            ? (() => {
                try {
                  return decodeWalkGrid(existingGrid);
                } catch {
                  return null;
                }
              })()
            : null;

        if (!walkGridData || !decodedGrid) {
          const extracted = extractWalkGrid(decodedSource.cloud, {
            transform: splat.transform,
            cropBox: splat.cropBox,
            spawnPose: splat.spawnPose,
            entryPoses: splat.entryPoses,
            portalAnchors: splat.portalAnchors,
            walkOverrides: splat.walkOverrides,
            captureEnvelope: splat.captureEnvelope,
          });
          walkGridData = extracted.walkGrid;
          decodedGrid = extracted.decoded;
        }

        const collisionBytes = buildRoomCollisionGlb(room, walkGridData, decodedGrid, {
          roomExits,
        });
        byPath.set(collisionGlbFile, Buffer.from(collisionBytes));

        bakedCentroidRub = baked.bakedCentroidRub;
        shDegreeIn = baked.shDegreeIn;
        shDegreeOut = 0;
        higherOrderShStripped = baked.higherOrderShStripped;
        gaussianCount = baked.outputCount;
        prunedCount = baked.prunedCount;
        bakedRoomCount++;
      }
    }

    const portals = Object.entries(splat?.portalAnchors ?? {})
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([exitId, anchor]) => {
        const exit = exitById.get(exitId);
        const targetRoomId = exit
          ? exit.fromRoomId === room.id
            ? exit.toRoomId
            : exit.fromRoomId
          : undefined;
        return {
          exitId,
          ...(targetRoomId ? { targetRoomId } : {}),
          label: anchor.label ?? exit?.transitionLabel ?? exitId,
          position: [anchor.position[0], anchor.position[1], anchor.position[2]] as [
            number,
            number,
            number,
          ],
          triggerRadiusMeters: anchor.triggerRadiusMeters,
          walkThroughEnabled: anchor.walkThroughEnabled,
          ...(exit?.requiresFlag ? { requiresFlag: exit.requiresFlag } : {}),
          ...(exit?.lockedMessage ? { lockedMessage: exit.lockedMessage } : {}),
        };
      });

    const hotspots = Object.entries(splat?.hotspotAnchors ?? {})
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([interactableId, pin]) => {
        const ia = interactableById.get(interactableId);
        return {
          interactableId,
          name: ia?.name ?? interactableId,
          iconKind: ia?.iconKind ?? 'inspect',
          position: [pin.position[0], pin.position[1], pin.position[2]] as [
            number,
            number,
            number,
          ],
          ...(ia?.inspectText ? { inspectText: ia.inspectText } : {}),
          ...(ia?.setsFlag ? { setsFlag: ia.setsFlag } : {}),
          ...(ia?.requiresFlag ? { requiresFlag: ia.requiresFlag } : {}),
        };
      });

    roomManifests.push({
      id: room.id,
      name: room.name,
      scaleKind: room.scaleKind,
      ...(splatFile ? { splatFile } : {}),
      ...(collisionGlbFile ? { collisionGlbFile } : {}),
      ...(splatFormat ? { splatFormat } : {}),
      ...(bakedCentroidRub ? { bakedCentroidRub } : {}),
      ...(shDegreeIn !== undefined ? { shDegreeIn } : {}),
      ...(shDegreeOut !== undefined ? { shDegreeOut } : {}),
      ...(higherOrderShStripped !== undefined ? { higherOrderShStripped } : {}),
      ...(gaussianCount !== undefined ? { gaussianCount } : {}),
      ...(prunedCount !== undefined ? { prunedCount } : {}),
      ...(splat ? { atmosphere: normalizeSplatAtmosphere(splat.atmosphere) } : {}),
      acoustics: inferRoomAcousticProfile(room),
      spawns: {
        default: splat?.spawnPose ?? {
          position: [...DEFAULT_SPLAT_SPAWN_POSE.position],
          yawDeg: DEFAULT_SPLAT_SPAWN_POSE.yawDeg,
          moveRadiusMeters: DEFAULT_SPLAT_SPAWN_POSE.moveRadiusMeters,
        },
        entries: splat?.entryPoses ?? {},
      },
      portals,
      hotspots,
      exits: roomExits.map((e) => ({
        id: e.id,
        targetRoomId: e.fromRoomId === room.id ? e.toRoomId : e.fromRoomId,
        kind: e.kind,
        label: e.transitionLabel,
        bidirectional: e.bidirectional,
        ...(e.requiresFlag ? { requiresFlag: e.requiresFlag } : {}),
      })),
    });
  }

  const manifest: EngineWorldManifest = {
    formatVersion: 1,
    target,
    projectId: project.id,
    name: project.name,
    genre: project.genre,
    startingRoomId: project.startingRoomId,
    exportedAt,
    commercialOnly: Boolean(options.commercialOnly),
    omittedAssets: collected.manifest.omittedAssets,
    rooms: roomManifests,
    auditSummary: {
      solvable: audit.solvable,
      roomCount: project.rooms.length,
      bakedRoomCount,
      reachableRoomCount: audit.reachableRoomIds.length,
      discoverableCount: audit.discoverableCount,
      errorCount: audit.findings.filter((f) => f.severity === 'error').length,
      warningCount: audit.findings.filter((f) => f.severity === 'warning').length,
    },
  };

  byPath.set('world.cw.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8'));
  byPath.set('IMPORT.md', Buffer.from(buildImportGuideMarkdown(target, project, roomManifests), 'utf8'));

  if (target === 'godot') {
    byPath.set('charter_collision_post_import.gd', Buffer.from(buildGodotPostImportScript(), 'utf8'));
    byPath.set('CharterRoomController.gd', Buffer.from(buildGodotRoomControllerScript(), 'utf8'));
  } else if (target === 'unity') {
    byPath.set('Editor/CharterWorldSetup.cs', Buffer.from(buildUnitySetupScript(), 'utf8'));
    byPath.set('Scripts/CharterRoomTriggers.cs', Buffer.from(buildUnityRoomTriggersScript(), 'utf8'));
  } else if (target === 'ue5') {
    byPath.set('import_charter_world.py', Buffer.from(buildUe5ImportScript(project.id), 'utf8'));
  }

  const allEntries: ZipEntryInput[] = [...byPath.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, data]) => ({ path, data }));

  let resolvedOutDir: string | undefined;
  if (options.outDir) {
    const outTarget = resolve(options.outDir);
    mkdirSync(outTarget, { recursive: true });
    const outReal = realpathSync(outTarget);
    for (const entry of allEntries) {
      const dest = resolveContainedPath(outReal, entry.path);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, entry.data);
    }
    resolvedOutDir = outReal;
  }

  let zipBuffer: Buffer | undefined;
  let zipSha256: string | undefined;
  let zipBytes: number | undefined;
  let resolvedZipPath: string | undefined;

  if (options.zipPath || options.returnZipBuffer) {
    zipBuffer = encodeDeterministicZip(allEntries);
    zipSha256 = sha256Hex(zipBuffer);
    zipBytes = zipBuffer.byteLength;
    if (options.zipPath) {
      resolvedZipPath = resolve(options.zipPath);
      mkdirSync(dirname(resolvedZipPath), { recursive: true });
      writeFileSync(resolvedZipPath, zipBuffer);
    }
  }

  return {
    target,
    projectId: project.id,
    projectName: project.name,
    fileCount: allEntries.length,
    bakedRoomCount,
    outDir: resolvedOutDir,
    zipPath: resolvedZipPath,
    zipBuffer: options.returnZipBuffer ? zipBuffer : undefined,
    zipSha256,
    zipBytes,
    manifest,
    omittedAssets: collected.manifest.omittedAssets,
  };
}
