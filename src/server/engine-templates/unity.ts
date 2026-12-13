// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop
// src/server/engine-templates/unity.ts
// Unity 6 editor collision helper & runtime room trigger controller templates.
// Uses ONLY built-in UnityEngine / UnityEditor namespaces (zero 3rd-party splat assembly refs).

export function buildUnitySetupScript(): string {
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
            else if (tr.name.StartsWith("CW_Occupant_"))
            {
                var sc = tr.GetComponent<SphereCollider>();
                if (sc == null) sc = tr.gameObject.AddComponent<SphereCollider>();
                sc.isTrigger = true;
                sc.radius = 1.8f;
                var cc = tr.GetComponent<CapsuleCollider>();
                if (cc == null) cc = tr.gameObject.AddComponent<CapsuleCollider>();
                cc.isTrigger = false;
                cc.radius = 0.30f;
                cc.height = 1.72f;
                cc.center = new Vector3(0f, 0.86f, 0f);
                triggersConfigured++;
            }
        }
        Debug.Log($"[Charter Worlds] Configured {collidersAdded} MeshCollider(s) and {triggersConfigured} trigger marker(s) on '{root.name}'.");
    }
}
#endif
`.replace(/\r\n/g, '\n');
}

export function buildUnityRoomTriggersScript(): string {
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
    public class OccupantInteractedEvent : UnityEvent<string, string, string> { }

    [Serializable]
    public class EncounterTriggeredEvent : UnityEvent<string, string, string, string> { }

    [Serializable]
    private class WorldManifest
    {
        public int formatVersion;
        public string cwSchemaVersion;
        public string startingRoomId;
        public EquipmentSummaryManifest[] equipmentSummary;
        public RoomManifest[] rooms;
    }

    [Serializable]
    public class EquipmentStatModifiersManifest
    {
        public float might;
        public float agility;
        public float will;
    }

    [Serializable]
    public class EquipmentResourceModifiersManifest
    {
        public float maxHp;
        public float maxStamina;
    }

    [Serializable]
    public class EquipmentSummaryManifest
    {
        public string id;
        public string name;
        public string slot;
        public string rarity;
        public EquipmentStatModifiersManifest statModifiers;
        public EquipmentResourceModifiersManifest resourceModifiers;
        public string[] requiredTags;
    }

    [Serializable]
    public class CombatStatsManifest
    {
        public int maxHp;
        public int maxStamina;
        public int might;
        public int agility;
        public int will;
    }

    [Serializable]
    private class RoomManifest
    {
        public string id;
        public string name;
        public PortalManifest[] portals;
        public HotspotManifest[] hotspots;
        public OccupantManifest[] occupants;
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
        public string propInitialState;
        public string spriteFile;
        public string standeeKind;
        public int frameCount = 1;
    }

    [Serializable]
    private class OccupantManifest
    {
        public string occupantId;
        public string entityId;
        public string name;
        public string role;
        public float collisionRadiusMeters = 0.30f;
        public float interactRadiusMeters = 1.8f;
        public bool solid = true;
        public string dialogueId;
        public string faction;
        public string aiProfile;
        public CombatStatsManifest combatStats;
        public bool engageOnEntry;
        public float aggroRadiusMeters;
        public string defeatSetsFlag;
        public string[] lootItemIds;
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

    [Tooltip("Invoked with (occupantId, occupantName, dialogueId).")]
    public OccupantInteractedEvent onOccupantInteracted = new OccupantInteractedEvent();

    [Tooltip("Invoked with (occupantId, entityId, faction, aiProfile) when a hostile encounter triggers.")]
    public EncounterTriggeredEvent onEncounterTriggered = new EncounterTriggeredEvent();

    private readonly Dictionary<string, PortalManifest> _portalsById = new Dictionary<string, PortalManifest>();
    private readonly Dictionary<string, HotspotManifest> _hotspotsById = new Dictionary<string, HotspotManifest>();
    private readonly Dictionary<string, OccupantManifest> _occupantsById = new Dictionary<string, OccupantManifest>();
    private EquipmentSummaryManifest[] _equipmentSummary = Array.Empty<EquipmentSummaryManifest>();
    private readonly List<string> _activeHotspots = new List<string>();
    private readonly List<string> _activeOccupants = new List<string>();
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
        if ((_activeOccupants.Count > 0 || _activeHotspots.Count > 0) && Input.GetKeyDown(interactKey))
        {
            if (!InteractActiveOccupant())
            {
                InspectActiveHotspot();
            }
        }
#endif
    }

    /// <summary>Returns additive 5-slot equipment metadata parsed from world.cw.json (empty for pre-v0.12 packs).</summary>
    public EquipmentSummaryManifest[] GetEquipmentSummary()
    {
        return _equipmentSummary;
    }

    /// <summary>Emits onEncounterTriggered for an occupant using optional combat/AI metadata from world.cw.json.</summary>
    public void TriggerOccupantEncounter(string occupantId)
    {
        _occupantsById.TryGetValue(occupantId, out var occ);
        onEncounterTriggered?.Invoke(
            occupantId,
            occ != null && !string.IsNullOrEmpty(occ.entityId) ? occ.entityId : occupantId,
            occ != null && occ.faction != null ? occ.faction : "",
            occ != null && occ.aiProfile != null ? occ.aiProfile : ""
        );
    }

    /// <summary>Interacts with the active nearby CW_Occupant_* marker (call from Unity Input System or UI).</summary>
    public bool InteractActiveOccupant()
    {
        if (_activeOccupants.Count == 0)
        {
            return false;
        }
        var id = _activeOccupants[_activeOccupants.Count - 1];
        _occupantsById.TryGetValue(id, out var occ);
        onOccupantInteracted?.Invoke(
            id,
            occ != null && !string.IsNullOrEmpty(occ.name) ? occ.name : id,
            occ != null && occ.dialogueId != null ? occ.dialogueId : ""
        );
        return true;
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
        else if (name.StartsWith("CW_Occupant_", StringComparison.Ordinal))
        {
            NotifyOccupantEnter(name.Substring(12), other);
        }
    }

    private void OnTriggerExit(Collider other)
    {
        if (name.StartsWith("CW_Hotspot_", StringComparison.Ordinal))
        {
            NotifyHotspotExit(name.Substring(11), other);
        }
        else if (name.StartsWith("CW_Occupant_", StringComparison.Ordinal))
        {
            NotifyOccupantExit(name.Substring(12), other);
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

    internal void NotifyOccupantEnter(string occupantId, Collider other)
    {
        if (!IsPlayerCollider(other))
        {
            return;
        }
        if (!_activeOccupants.Contains(occupantId))
        {
            _activeOccupants.Add(occupantId);
        }
    }

    internal void NotifyOccupantExit(string occupantId, Collider other)
    {
        if (!IsPlayerCollider(other))
        {
            return;
        }
        _activeOccupants.Remove(occupantId);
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
        _equipmentSummary = manifest.equipmentSummary ?? Array.Empty<EquipmentSummaryManifest>();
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
            if (room.occupants != null)
            {
                foreach (var occ in room.occupants)
                {
                    if (occ != null && !string.IsNullOrEmpty(occ.occupantId))
                    {
                        _occupantsById[occ.occupantId] = occ;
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
                AttachRelay(tr.gameObject, CharterTriggerKind.Portal, exitId, radius);
            }
            else if (tr.name.StartsWith("CW_Hotspot_", StringComparison.Ordinal))
            {
                var interactableId = tr.name.Substring(11);
                AttachRelay(tr.gameObject, CharterTriggerKind.Hotspot, interactableId, 0.75f);
            }
            else if (tr.name.StartsWith("CW_Occupant_", StringComparison.Ordinal))
            {
                var occupantId = tr.name.Substring(12);
                var radius = _occupantsById.TryGetValue(occupantId, out var occ) && occ.interactRadiusMeters > 0.2f
                    ? occ.interactRadiusMeters
                    : 1.8f;
                AttachRelay(tr.gameObject, CharterTriggerKind.Occupant, occupantId, radius);
            }
        }
    }

    private void AttachRelay(GameObject target, CharterTriggerKind kind, string markerId, float radius)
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
        relay.Bind(this, kind, markerId);
    }
}

internal enum CharterTriggerKind
{
    Portal,
    Hotspot,
    Occupant,
}

[AddComponentMenu("")]
public class CharterTriggerForwarder : MonoBehaviour
{
    private CharterRoomTriggers _owner;
    private CharterTriggerKind _kind;
    private string _markerId;

    internal void Bind(CharterRoomTriggers owner, CharterTriggerKind kind, string markerId)
    {
        _owner = owner;
        _kind = kind;
        _markerId = markerId;
    }

    private void OnTriggerEnter(Collider other)
    {
        if (_owner == null)
        {
            return;
        }
        if (_kind == CharterTriggerKind.Portal)
        {
            _owner.NotifyPortalEnter(_markerId, other);
        }
        else if (_kind == CharterTriggerKind.Occupant)
        {
            _owner.NotifyOccupantEnter(_markerId, other);
        }
        else
        {
            _owner.NotifyHotspotEnter(_markerId, other);
        }
    }

    private void OnTriggerExit(Collider other)
    {
        if (_owner == null || _kind == CharterTriggerKind.Portal)
        {
            return;
        }
        if (_kind == CharterTriggerKind.Occupant)
        {
            _owner.NotifyOccupantExit(_markerId, other);
        }
        else
        {
            _owner.NotifyHotspotExit(_markerId, other);
        }
    }
}
`.replace(/\r\n/g, '\n');
}
