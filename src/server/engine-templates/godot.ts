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
\telif node is Node3D and node.name.begins_with("CW_Occupant_"):
\t\tvar extras: Variant = node.get_meta("extras", {})
\t\tvar interact_r := float(extras.get("interactRadiusMeters", 1.8)) if extras is Dictionary else 1.8
\t\tvar area := Area3D.new()
\t\tarea.name = node.name + "_Trigger"
\t\tvar shape_node := CollisionShape3D.new()
\t\tvar sphere := SphereShape3D.new()
\t\tsphere.radius = maxf(0.4, interact_r)
\t\tshape_node.shape = sphere
\t\tarea.add_child(shape_node)
\t\tnode.add_child(area)
\t\tvar owner_root := node.owner if node.owner != null else node
\t\tarea.owner = owner_root
\t\tshape_node.owner = owner_root
\t\tvar is_solid := bool(extras.get("solid", true)) if extras is Dictionary else true
\t\tvar col_r := float(extras.get("collisionRadiusMeters", 0.30)) if extras is Dictionary else 0.30
\t\tvar world_h := float(extras.get("worldHeightMeters", 1.72)) if extras is Dictionary else 1.72
\t\tif is_solid and col_r > 0.0:
\t\t\tvar body := StaticBody3D.new()
\t\t\tbody.name = node.name + "_Body"
\t\t\tvar col_shape := CollisionShape3D.new()
\t\t\tvar cyl := CylinderShape3D.new()
\t\t\tcyl.radius = col_r
\t\t\tcyl.height = maxf(0.5, world_h)
\t\t\tcol_shape.shape = cyl
\t\t\tcol_shape.position = Vector3(0.0, cyl.height * 0.5, 0.0)
\t\t\tbody.add_child(col_shape)
\t\t\tnode.add_child(body)
\t\t\tbody.owner = owner_root
\t\t\tcol_shape.owner = owner_root
\t\tvar aggro_r := float(extras.get("aggro_radius_m", 0.0)) if extras is Dictionary else 0.0
\t\tif aggro_r > 0.0:
\t\t\tvar aggro_area := Area3D.new()
\t\t\taggro_area.name = node.name + "_Aggro"
\t\t\tvar aggro_shape_node := CollisionShape3D.new()
\t\t\tvar aggro_sphere := SphereShape3D.new()
\t\t\taggro_sphere.radius = maxf(0.5, aggro_r)
\t\t\taggro_shape_node.shape = aggro_sphere
\t\t\taggro_area.add_child(aggro_shape_node)
\t\t\tnode.add_child(aggro_area)
\t\t\taggro_area.owner = owner_root
\t\t\taggro_shape_node.owner = owner_root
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
signal occupant_interacted(occupant_id: String, occupant_name: String, dialogue_id: String)
signal encounter_triggered(occupant_id: String, entity_id: String, faction: String, ai_profile: String)

@export_file("*.json") var world_manifest_path: String = "world.cw.json"
@export var room_id: String = ""
@export var player_group: StringName = &"player"
# Enable when NPCs also use CharacterBody3D. Only group members can activate triggers.
@export var require_player_group: bool = false
@export var portal_cooldown_sec: float = 1.25
@export var interact_key: Key = KEY_E

var _manifest: Dictionary = {}
var _room_data: Dictionary = {}
var _portals_by_id: Dictionary = {}
var _hotspots_by_id: Dictionary = {}
var _occupants_by_id: Dictionary = {}
var _portal_cooldown_until_ms: int = 0
var _active_hotspot_ids: Array[String] = []
var _active_occupant_ids: Array[String] = []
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
\tfor occupant in _room_data.get("occupants", []):
\t\tif occupant is Dictionary and occupant.has("occupantId"):
\t\t\t_occupants_by_id[str(occupant["occupantId"])] = occupant

func _infer_room_id(node: Node) -> String:
\tif node.name.begins_with("CW_Room_"):
\t\treturn node.name.substr(8)
\tfor child in node.get_children():
\t\tvar found := _infer_room_id(child)
\t\tif not found.is_empty():
\t\t\treturn found
\treturn ""

func _wire_triggers(node: Node) -> void:
\t# Generated Area3D and StaticBody3D children inherit their marker's name prefix.
\t# Visit descendants, but never turn the collision objects into more markers.
\tif node is Node3D and not (node is CollisionObject3D):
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
\t\telif node.name.begins_with("CW_Occupant_"):
\t\t\tvar occupant_id := node.name.substr(12)
\t\t\tvar occ_meta: Dictionary = _occupants_by_id.get(occupant_id, {})
\t\t\tvar radius := float(occ_meta.get("interactRadiusMeters", 1.8))
\t\t\tvar area := _ensure_trigger_area(node as Node3D, radius)
\t\t\tvar iid := area.get_instance_id()
\t\t\tif not _wired_area_ids.has(iid):
\t\t\t\t_wired_area_ids[iid] = true
\t\t\t\tarea.body_entered.connect(_on_occupant_body_entered.bind(occupant_id))
\t\t\t\tarea.body_exited.connect(_on_occupant_body_exited.bind(occupant_id))
\t\t\tvar aggro_r := float(occ_meta.get("aggroRadiusMeters", 0.0))
\t\t\tif aggro_r > 0.0:
\t\t\t\tvar aggro_area := _ensure_named_trigger_area(node as Node3D, node.name + "_Aggro", aggro_r)
\t\t\t\tvar aggro_iid := aggro_area.get_instance_id()
\t\t\t\tif not _wired_area_ids.has(aggro_iid):
\t\t\t\t\t_wired_area_ids[aggro_iid] = true
\t\t\t\t\taggro_area.body_entered.connect(_on_occupant_aggro_entered.bind(occupant_id))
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

func _ensure_named_trigger_area(marker: Node3D, area_name: String, default_radius: float) -> Area3D:
\tvar existing := marker.get_node_or_null(area_name)
\tif existing is Area3D:
\t\treturn existing as Area3D
\tvar area := Area3D.new()
\tarea.name = area_name
\tvar shape_node := CollisionShape3D.new()
\tvar sphere := SphereShape3D.new()
\tsphere.radius = maxf(0.5, default_radius)
\tshape_node.shape = sphere
\tarea.add_child(shape_node)
\tmarker.add_child(area)
\treturn area

func _is_player_body(body: Node) -> bool:
\tif body == null:
\t\treturn false
\tif not player_group.is_empty() and body.is_in_group(player_group):
\t\treturn true
\treturn not require_player_group and body is CharacterBody3D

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

func _on_occupant_body_entered(body: Node, occupant_id: String) -> void:
\tif not _is_player_body(body):
\t\treturn
\tif not _active_occupant_ids.has(occupant_id):
\t\t_active_occupant_ids.append(occupant_id)

func _on_occupant_body_exited(body: Node, occupant_id: String) -> void:
\tif not _is_player_body(body):
\t\treturn
\t_active_occupant_ids.erase(occupant_id)

func _on_occupant_aggro_entered(body: Node, occupant_id: String) -> void:
\tif not _is_player_body(body):
\t\treturn
\tvar occ: Dictionary = _occupants_by_id.get(occupant_id, {})
\tencounter_triggered.emit(
\t\toccupant_id,
\t\tstr(occ.get("entityId", occupant_id)),
\t\tstr(occ.get("faction", "")),
\t\tstr(occ.get("aiProfile", ""))
\t)

func get_occupant_combat_meta(occupant_id: String) -> Dictionary:
\tvar occ: Dictionary = _occupants_by_id.get(occupant_id, {})
\treturn {
\t\t"role": str(occ.get("role", "npc")),
\t\t"faction": str(occ.get("faction", "")),
\t\t"aiProfile": str(occ.get("aiProfile", "")),
\t\t"combatStats": occ.get("combatStats", {}),
\t\t"aggroRadiusMeters": float(occ.get("aggroRadiusMeters", 0.0)),
\t\t"defeatSetsFlag": str(occ.get("defeatSetsFlag", "")),
\t}

func get_equipment_summary() -> Array:
\tvar eq: Variant = _manifest.get("equipmentSummary", [])
\treturn eq if eq is Array else []

func _unhandled_input(event: InputEvent) -> void:
\tif event is InputEventKey and event.pressed and not event.echo and event.keycode == interact_key:
\t\tif interact_active_occupant() or inspect_active_hotspot():
\t\t\tget_viewport().set_input_as_handled()

func interact_active_occupant() -> bool:
\tif _active_occupant_ids.is_empty():
\t\treturn false
\tvar occupant_id: String = _active_occupant_ids[_active_occupant_ids.size() - 1]
\tvar occ: Dictionary = _occupants_by_id.get(occupant_id, {})
\toccupant_interacted.emit(
\t\toccupant_id,
\t\tstr(occ.get("name", occupant_id)),
\t\tstr(occ.get("dialogueId", ""))
\t)
\treturn true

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
