# Managed sync

Use the resolved CLI and selected library throughout. Check help for each command. Viewer exposure, enrollment, route approval, worker enablement and boot supervision are separate choices. A publication into an existing managed inbox can wake its enabled worker. Inspect `inbox sync status --json` for existing delivery settings and routes. A missing foreground target, paused scheduler or stopped worker alone cannot guarantee local-only storage. Approved inbound pushes may continue during pause.

## Enrollment

Enrollment changes the storage format on Linux or macOS. Verify the approved named home and UUID on each endpoint. Before a consistent private backup, stop and verify shutdown of all writers, viewers, mounted hubs, independent workers and supervision for that home. Viewer shutdown alone leaves a worker running. Stop older readers with their original executable. Resolve any ambiguous ownership or incompatible supervision first.

Only after authorization for this format upgrade, use `inbox sync enroll --inbox research --yes --json` with the approved name. Keep writers and workers compatible with ledger schema 1 and ownership schema 2. There is no in-place downgrade. Offline rollback requires the pre-enrollment backup and separate preservation of later work. Never remove a format barrier, contact a copied endpoint or signal a copied PID. For a moved or restored home, inspect with `inbox sync restore inspect --home /absolute/copied-home --json`. Quarantine and fork each need separate authorization and the verified expected old UUID. Quarantine disables signing and routes and clears runtime state. Fork gives future originals a new identity and retains inherited records as detached imports.

## Pair only approved endpoints

Verify each enrolled inbox UUID, peer, origin key, grant scope, direction, destination and HTTPS endpoint independently. Each immediate peer ID equals that inbox's UUID. Both sides need matching route IDs and revisions. There is no automatic pairing, firewall change or certificate discovery. The operator provisions private canonical files for credentials, keys, trust and certificates. Never print secrets or put them in command arguments. Keep configuration files private (0600). Use the following shapes with verified values, never the example paths or IDs.

```json
{
  "schemaVersion": 1,
  "intendedTarget": {"peerId": "<receiver-inbox-uuid>", "destinationInboxId": "<receiver-inbox-uuid>"},
  "listener": {"host": "127.0.0.1", "port": 43210, "tlsRef": "server"},
  "timings": {"foregroundMs": 30000, "requestMs": 5000, "reconcileMs": 30000, "passMs": 60000},
  "credentials": {"paired": "/canonical/temp/token"},
  "trust": {"private-ca": "/canonical/temp/ca.pem", "system": null},
  "tls": {"server": {"key": "/canonical/temp/key.pem", "cert": "/canonical/temp/cert.pem"}}
}
```

Each credential file must contain a canonical, unpadded base64url token encoding 32 to 96 random bytes. Store the token alone in the private file. The mapping uses only its reference name.

All shown fields are required. Set `listener` and `intendedTarget` to null when unconfigured. Empty reference objects are valid without routes/listening. References are opaque local names. Each configured active route must resolve its credential and trust references. A listener's TLS reference must resolve locally. No input field can enable a worker or set supervision evidence.

Use this mapping shape with the approved origin grants:

```json
{
  "schemaVersion": 1,
  "expectedRevision": 0,
  "route": {
    "id": "<route-uuid>",
    "direction": "outbound",
    "peerId": "<immediate-peer-inbox-uuid>",
    "peerUrl": "https://127.0.0.1:43210",
    "sourceInboxId": "<source-inbox-uuid>",
    "destinationInboxId": "<destination-inbox-uuid>",
    "localInboxName": "research",
    "readerAudience": "unknown",
    "allowedOrigins": [{"inboxId":"<origin-uuid>","historyEpoch":"<origin-epoch>","publicKey":"<Ed25519-public-PEM>","completeHistory":true,"redistribute":false}],
    "credentialRef": "paired",
    "tlsTrustRef": "private-ca"
  }
}
```

An add uses expected revision zero. A reconnect names the existing ID in both file and argv, and the same expected current revision in both places. The store supplies next revision, reconnecting state and null error. Each endpoint gets its own explicit matching configuration with its own local registered name and direction. Remote audience is unknown unless independently established. The immediate local peer ID always equals that inbox's UUID. Mapping output exposes the resulting `route` with its assigned revision/state.

Run only the commands corresponding to the approved changes. Verify the resulting route, revision, destination and worker state. The foreground target is optional.

```sh
inbox sync configure --inbox research --config /absolute/private/runtime.json --json
inbox sync mapping add --inbox research --config /absolute/private/mapping.json --json
inbox sync target set DESTINATION_UUID --peer PEER_UUID --inbox research --json
inbox sync worker enable --inbox research --json
inbox sync status --inbox research --json
```

## Operation and recovery

- Enablement persists even if startup fails. Stop ends the current worker. Disable also prevents automatic restart. Neither detaches mappings. Confirm admitted work has drained. Unknown ownership, unsafe ledger or failed shutdown requires inspection before restart.
- For publication receipts use the main skill's publish gate. Approved background routes can still replicate a locally saved report. Preserve pending obligations. Resume does not clear blocked work. After fixing the cause, an authorized `sync retry --route UUID` clears attempts and blocks for that route.
- Mapping removal revokes local admission. Check both `removed` and `quiesced`. Failed drain exits 3. Retained reports stay detached. Reconnect deliberately with matching fresh revisions on both sides.
- For separately requested boot supervision, inspect help for `sync worker supervisor render` and `status`. Review the rendered definition for the approved UUID, normal account, absolute trusted paths and private working directory before any administrator installation. Verify exact definition, manager registration, enablement and matching owned worker PID. Rendering or detached startup alone provides no boot guarantee.
