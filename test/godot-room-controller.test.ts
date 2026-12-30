// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { buildGodotRoomControllerScript } from '../src/server/engine-templates/godot.js';

const script = buildGodotRoomControllerScript();
it('keeps generated physics objects out of marker matching and documents the player filter', () => {
  expect(script).toContain('not (node is CollisionObject3D)');
  expect(script).toContain('@export var require_player_group: bool = false');
  expect(script).toContain('not require_player_group and body is CharacterBody3D');
});

// Run with GODOT_BIN pointing at the Godot 4 executable, including its console suffix on Windows.
const godot = process.env.GODOT_BIN;
it.skipIf(!godot)('wires each marker once and ignores guests when the player group is required', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cw-godot-'));
  try {
    writeFileSync(join(dir, 'project.godot'), 'config_version=5\n');
    writeFileSync(join(dir, 'controller.gd'), script);
    writeFileSync(join(dir, 'check.gd'), `extends SceneTree
var exits = []
func _initialize():
    var room = load("res://controller.gd").new()
    room.portal_cooldown_sec = 0
    room.require_player_group = true
    room._occupants_by_id = {"porter":{"aggroRadiusMeters":2.0}}
    for id in ["CW_Portal_quay","CW_Occupant_porter","CW_Hotspot_lever"]:
        var marker = Node3D.new()
        marker.name = id
        room.add_child(marker)
        if id == "CW_Portal_quay":
            var imported = Area3D.new()
            imported.name = id + "_Trigger"
            marker.add_child(imported)
        if id == "CW_Occupant_porter":
            var body = StaticBody3D.new()
            body.name = id + "_Body"
            marker.add_child(body)
    room._wire_triggers(room)
    room._wire_triggers(room)
    var areas = room.find_children("*", "Area3D", true, false)
    var trigger = room.get_node("CW_Portal_quay/CW_Portal_quay_Trigger")
    room.portal_entered.connect(func(id, _target, _label, _flag): exits.append(id))
    var guest = CharacterBody3D.new()
    var player = CharacterBody3D.new()
    player.add_to_group("player")
    trigger.body_entered.emit(guest)
    print("GUEST=", exits.size())
    trigger.body_entered.emit(player)
    room.require_player_group = false
    trigger.body_entered.emit(guest)
    print("AREAS=", areas.size(), " EXITS=", JSON.stringify(exits))
    room.free()
    guest.free()
    player.free()
    quit()
`);
    const result = spawnSync(godot!, ['--headless', '--path', dir, '--script', 'res://check.gd', '--quit-after', '30'], {
      timeout: 9000, encoding: 'utf8', windowsHide: true,
    });
    expect(result.status, result.error?.message ?? result.stderr.slice(0, 500)).toBe(0);
    expect(result.stderr).not.toContain('SCRIPT ERROR');
    expect(result.stdout).toContain('GUEST=0');
    expect(result.stdout).toContain('AREAS=4 EXITS=["quay","quay"]');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
