// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/engine-templates/ue5.ts
// Unreal Engine 5 Editor Python collision importer & PlayerStart/TriggerBox spawner template.
// Uses ONLY standard 'unreal', 'json', and 'os' modules (zero 3rd-party plugin imports).

export function buildUe5ImportScript(projectId: string): string {
  return `# SPDX-License-Identifier: MIT
# Charter Worlds — Unreal Engine 5 Editor Python Importer & Trigger Spawner
# Uses ONLY standard 'unreal', 'json', and 'os' modules (zero 3rd-party plugin imports).
# Imports rooms/<id>.collision.glb and spawns a PlayerStart at CW_Spawn plus tagged TriggerBox
# actors ('cw:portal:<to>', 'cw:hotspot:<id>', 'cw:occupant:<id>') at every CW_* spatial marker in the active level.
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
        if (
            label == "CW_Spawn"
            or label.startswith("CW_Portal_")
            or label.startswith("CW_Hotspot_")
            or label.startswith("CW_Occupant_")
        ):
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
            if hotspot.get("propInitialState"):
                tags.append(unreal.Name(f"cw:prop_initial:{hotspot['propInitialState']}"))
            if hotspot.get("standeeKind"):
                tags.append(unreal.Name(f"cw:standee_kind:{hotspot['standeeKind']}"))
            tb.tags = tags
            spawned += 1

    for occ in room.get("occupants", []):
        occ_id = occ.get("occupantId", "occupant")
        marker_name = f"CW_Occupant_{occ_id}"
        if marker_name in markers:
            loc, rot = markers[marker_name]
        else:
            loc = rub_meters_to_ue_cm(occ.get("position", [0.0, 0.0, 0.0]))
            rot = yaw_deg_to_ue_rotator(occ.get("facingYawDeg", 0.0))
        tb = _spawn_actor(unreal.TriggerBox, loc, rot)
        if tb is not None:
            tb.set_actor_label(marker_name)
            radius_cm = max(40.0, float(occ.get("interactRadiusMeters", 1.8)) * 100.0)
            half_h_cm = max(50.0, float(occ.get("worldHeightMeters", 1.72)) * 50.0)
            box_comp = tb.get_component_by_class(unreal.BoxComponent)
            if box_comp is not None:
                box_comp.set_box_extent(unreal.Vector(radius_cm, radius_cm, half_h_cm))
            tags = [
                unreal.Name(f"cw:room:{room_id}"),
                unreal.Name(f"cw:occupant:{occ_id}"),
                unreal.Name(f"cw:entity:{occ.get('entityId', occ_id)}"),
            ]
            if occ.get("dialogueId"):
                tags.append(unreal.Name(f"cw:dialogue:{occ['dialogueId']}"))
            if occ.get("role"):
                tags.append(unreal.Name(f"cw:role:{occ['role']}"))
            if occ.get("faction"):
                tags.append(unreal.Name(f"cw:faction:{occ['faction']}"))
            if occ.get("aiProfile"):
                tags.append(unreal.Name(f"cw:ai:{occ['aiProfile']}"))
            if occ.get("aggroRadiusMeters") is not None:
                tags.append(unreal.Name(f"cw:aggro_m:{occ['aggroRadiusMeters']}"))
            if occ.get("defeatSetsFlag"):
                tags.append(unreal.Name(f"cw:defeat_flag:{occ['defeatSetsFlag']}"))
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
`.replace(/\r\n/g, '\n');
}
