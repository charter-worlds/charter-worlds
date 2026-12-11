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
`.replace(/\r\n/g, '\n');
}
