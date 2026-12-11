// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/engine-templates/godot.ts
// Godot 4 built-in collision post-import & runtime room trigger controller templates.
// Uses ONLY built-in Godot 4 classes (zero 3rd-party Gaussian Splat plugin imports).

export function buildGodotPostImportScript(): string {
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
`.replace(/\r\n/g, '\n');
}

export function buildGodotRoomControllerScript(): string {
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
`.replace(/\r\n/g, '\n');
}
